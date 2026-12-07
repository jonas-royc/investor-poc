import { ready } from "@/lib/portal/db";
import { ACCEPTED_EXTENSIONS, fileMeta, MAX_FILE_BYTES, storeFile } from "@/lib/portal/documents/files";
import { currentUser, unauthorized } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * Upload files (multipart/form-data, field `files`, one or more): PDF, .txt, .md or .csv, up to 32 MB each.
 * Stores the bytes and the text (text layer of a PDF) and returns the file ids. Uploading creates nothing else:
 * pass the ids to a tool (upload_document, attach_kyc_documents, start_prefill …) to create documents / start jobs.
 */
export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return unauthorized();
  await ready();
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return Response.json({ error: "Send multipart/form-data with one or more `files`" }, { status: 400 });
  }
  const purpose = typeof form.get("purpose") === "string" ? String(form.get("purpose")) : undefined;
  const files = form.getAll("files").filter((f): f is File => typeof f === "object" && f !== null && "arrayBuffer" in f);
  if (!files.length) return Response.json({ error: "No files in the upload" }, { status: 400 });
  const out = [];
  const errors: { name: string; error: string }[] = [];
  for (const f of files) {
    if (f.size > MAX_FILE_BYTES) {
      errors.push({ name: f.name, error: `${f.name} is larger than 32 MB` });
      continue;
    }
    try {
      const stored = await storeFile({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()), mediaType: f.type, uploadedBy: user, purpose });
      out.push(fileMeta(stored.id));
    } catch (err) {
      errors.push({ name: f.name, error: err instanceof Error ? err.message : String(err) });
    }
  }
  if (!out.length) return Response.json({ error: errors.map((e) => e.error).join("; "), errors, accepted: ACCEPTED_EXTENSIONS }, { status: 400 });
  return Response.json({ files: out, errors });
}
