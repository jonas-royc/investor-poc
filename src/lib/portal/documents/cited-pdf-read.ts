import "server-only";
import { streamText, tool, type ModelMessage } from "ai";
import type { z } from "zod";
import { anthropicOptions, getModel } from "../../model";
import type { LoadedDocument } from "./files";
import { countTextItems, type PageTextItems, textItemListing } from "./pdf-text-layer";

/**
 * Port of ROYC document-citations/cited-pdf-read.ts on AI SDK 7: the PDF as a file part plus its text-item listing →
 * structured JSON with citations, streamed so the job can report which fields the model has reached. A text document
 * is read the same way from its lines (no file part). Null for a PDF with no text layer (a scan): the caller then
 * falls back to `readScannedPdf`, which reads without citations.
 */
export interface CitedReadRequest<S extends z.ZodType> {
  schema: S;
  instructions: string;
  userPrompt: (textItems: string) => string;
  maxOutputTokens?: number;
  abortSignal?: AbortSignal;
  onTextLayer?: (layer: { pages: number; items: number }) => void;
  /** Every JSON snapshot of the streamed answer (each extends the one before). */
  onJsonText?: (snapshot: string) => void;
}

export interface CitedRead<T> {
  output: T;
  pages: PageTextItems[];
}

/** Model effort for document reads: the cited read is a careful transcription, not open reasoning. */
const READ_EFFORT = "low" as const;

/**
 * Structured answers go through a `json` tool rather than native structured output (ROYC ai-sdk.service: the
 * native format refuses schemas with more than 16 nullable parameters, and Sonnet 5.5 refuses a forced tool_choice).
 * The call declares the tool, leaves the choice on `auto`, and the instructions ask for exactly one call.
 */
export const JSON_TOOL_NAME = "json";
export const JSON_TOOL_INSTRUCTION = `Give your answer by calling the \`${JSON_TOOL_NAME}\` tool exactly once, with the complete answer as its input. Do not answer in text.`;

type UserContent = Exclude<ModelMessage, { role: "system" | "assistant" | "tool" }>["content"];

/** One streamed call answered through the json tool; `onJsonText` gets every snapshot of the tool input. */
async function streamJsonAnswer<S extends z.ZodType>(opts: { schema: S; instructions: string; content: UserContent; maxOutputTokens: number; abortSignal?: AbortSignal; onJsonText?: (snapshot: string) => void }): Promise<z.output<S>> {
  let lastError: unknown;
  // One repair attempt: a model that answered in text, or off the schema, is asked again.
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = streamText({
      model: getModel(),
      instructions: `${opts.instructions}\n\n${JSON_TOOL_INSTRUCTION}`,
      messages: [{ role: "user", content: opts.content }],
      tools: { [JSON_TOOL_NAME]: tool({ description: "Respond with a JSON object.", inputSchema: opts.schema as z.ZodType<Record<string, unknown>> }) },
      toolChoice: "auto",
      maxOutputTokens: opts.maxOutputTokens,
      abortSignal: opts.abortSignal,
      providerOptions: anthropicOptions(READ_EFFORT),
      onError: () => {},
    });
    let callId: string | undefined;
    let snapshot = "";
    let answer: unknown;
    let streamError: unknown;
    let finishReason: string | undefined;
    for await (const part of result.fullStream) {
      if (part.type === "tool-input-start" && part.toolName === JSON_TOOL_NAME) callId ??= part.id;
      else if (part.type === "tool-input-delta" && part.id === callId) {
        snapshot += part.delta;
        opts.onJsonText?.(snapshot);
      } else if (part.type === "tool-call" && part.toolName === JSON_TOOL_NAME) {
        answer = part.input;
        if ((part as { invalid?: boolean }).invalid) {
          answer = undefined;
          streamError = (part as { error?: unknown }).error ?? new Error("The answer did not match the schema");
        }
      } else if (part.type === "error") streamError = part.error;
      else if (part.type === "finish") finishReason = part.finishReason;
    }
    if (answer !== undefined) {
      const parsed = opts.schema.safeParse(answer);
      if (parsed.success) return parsed.data;
      lastError = parsed.error;
      continue;
    }
    if (finishReason === "length") throw new Error("The answer was cut off at the token limit");
    lastError = streamError ?? new Error(`The model did not call the ${JSON_TOOL_NAME} tool`);
    const status = (streamError as { statusCode?: number } | undefined)?.statusCode;
    if (status && status >= 400 && status < 500 && status !== 429) break;
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export async function readCitedDocument<S extends z.ZodType>(doc: LoadedDocument, req: CitedReadRequest<S>): Promise<CitedRead<z.output<S>> | null> {
  const itemCount = countTextItems(doc.pages);
  if (itemCount === 0) return null;
  req.onTextLayer?.({ pages: doc.pages.length, items: itemCount });
  const content: UserContent = doc.pdf
    ? [
        { type: "file", data: doc.pdf, mediaType: "application/pdf", filename: doc.file.name },
        { type: "text", text: req.userPrompt(textItemListing(doc.pages)) },
      ]
    : [{ type: "text", text: req.userPrompt(textItemListing(doc.pages)) }];
  const output = await streamJsonAnswer({ schema: req.schema, instructions: req.instructions, content, maxOutputTokens: req.maxOutputTokens ?? 16_000, abortSignal: req.abortSignal, onJsonText: req.onJsonText });
  return { output, pages: doc.pages };
}

/** ROYC's `extract()` fallback for scans: the PDF as a file part, structured output, no citations. */
export async function readScannedPdf<S extends z.ZodType>(doc: LoadedDocument, req: { schema: S; instructions: string; userPrompt: string; maxOutputTokens?: number; abortSignal?: AbortSignal }): Promise<z.output<S>> {
  if (!doc.pdf) throw new Error("readScannedPdf needs a PDF");
  return streamJsonAnswer({
    schema: req.schema,
    instructions: req.instructions,
    content: [
      { type: "file", data: doc.pdf, mediaType: "application/pdf", filename: doc.file.name },
      { type: "text", text: req.userPrompt },
    ],
    maxOutputTokens: req.maxOutputTokens ?? 16_000,
    abortSignal: req.abortSignal,
  });
}

/** The instruction every scan read adds so the file gets a text an agent can read. */
export const TRANSCRIPT_INSTRUCTION =
  "transcript: a plain-text transcription of the whole document, page by page, line by line as printed (tables as aligned rows). It becomes the document's text for search and for other agents.";

/**
 * Announces each top-level key as the streamed answer reaches it, and each line (an object holding `lineKey`).
 * Every snapshot extends the one before, so each call scans only the new tail (ROYC trackStreamedAnswer).
 */
export function trackStreamedAnswer(keys: readonly string[], lineKey: string, emit: (e: { type: "extracting" } | { type: "field"; key: string } | { type: "line"; index: number }) => void) {
  const pattern = (key: string) => new RegExp(`(?<!\\\\)"${key}"\\s*:`, "g");
  const keyPatterns = keys.map((key) => ({ key, pattern: pattern(key) }));
  const linePattern = pattern(lineKey);
  const longest = Math.max(...[...keys, lineKey].map((k) => k.length));
  const announced = new Set<string>();
  let extracting = false;
  let lines = 0;
  let scanned = 0;
  return (snapshot: string) => {
    if (!extracting) {
      extracting = true;
      emit({ type: "extracting" });
    }
    let from = scanned;
    while (from > 0 && /\s/.test(snapshot[from - 1])) from--;
    from = Math.max(0, from - longest - 2);
    for (const { key, pattern: p } of keyPatterns) {
      if (announced.has(key)) continue;
      p.lastIndex = from;
      if (p.test(snapshot)) {
        announced.add(key);
        emit({ type: "field", key });
      }
    }
    linePattern.lastIndex = from;
    for (const m of snapshot.matchAll(linePattern)) if (m.index + m[0].length > scanned) emit({ type: "line", index: lines++ });
    scanned = snapshot.length;
  };
}
