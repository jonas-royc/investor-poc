import "server-only";
import { tool } from "ai";
import { z } from "zod";
import { errorMessage } from "./mcp";
import { DATASET_NAMES, buildDatasets, datasetCatalog } from "./portal/datasets";
import type { Scope } from "./portal/util";
import { isImage, type SandboxExecResult, type SandboxSession } from "./sandbox";

const MAX_IMAGES_TO_MODEL = 4;
const MAX_IMAGE_BYTES = 3_000_000;

export const PYTHON_TOOL_NAME = "run_python";

export const CODE_EXECUTION_INSTRUCTIONS = () => `
<code_execution>
You have a sandboxed Python 3.12 environment via the ${PYTHON_TOOL_NAME} tool (numpy, pandas, matplotlib, seaborn, scipy, tabulate, openpyxl, numpy-financial). It has NO network access and cannot call the portal tools.
- Load portal data with the \`datasets\` parameter: each dataset is written to /work/data/<name>[_<investorId>][_<opportunityId>].csv straight from the system, without passing through you. Prefer this over copying tool output into \`files\`. Available datasets:
${datasetCatalog()}
- You can also pass your own text files with \`files\` (CSV/JSON you assembled).
- /work persists between calls within this run (files only). Every call is a NEW Python process: variables, imports and DataFrames from an earlier call do not exist — each script must import its libraries and re-read the CSVs it uses (or save intermediate results to /work and re-load them).
- For cross-currency totals or weights use the holdings dataset's fx_to_eur / nav_eur / unfunded_eur columns (the portal's indicative FX) and asset_class — never invent FX rates or asset-class mappings.
- Save charts and output files to /work/output/ (e.g. plt.savefig("/work/output/nav.png"); df.to_excel("/work/output/analysis.xlsx")). Clear titles, axis labels and currency units; one chart per figure.
- The sandbox runs pandas 3.x, where most options are keyword-only. Write \`df.to_excel(writer, sheet_name="Calls", index=False)\`, never \`df.to_excel(writer, "Calls")\`; the same goes for to_csv, read_csv, groupby/agg and plotting options. When you write several Excel sheets, build all the DataFrames first, then write them inside one \`with pd.ExcelWriter("/work/output/x.xlsx") as w:\` block. If one write fails there, the empty workbook also fails to save, so fix the first error.
- You see the images you produce: check them and fix problems before finishing.
- Embed charts in your final answer (and in reports you save) with Markdown: ![Short description](sandbox:output/nav.png)
- Numbers you report must reconcile to the portal tools; use the sandbox for analysis, modelling and charts, not as a source of truth. Print concise results, not whole datasets.
</code_execution>`;

export interface PythonToolOutput extends SandboxExecResult {
  error?: string;
  /** Datasets written to /work/data before the run. */
  datasets?: { path: string; rows: number; columns: string[] }[];
}

/** `allow`: the agent's MCP tool allow-list (null = all), which also gates the datasets it may load; `scope`: the run's access scope. */
export function createPythonTool(session: SandboxSession, allow: string[] | null, scope: Scope = { kind: "admin" }) {
  return tool({
    description:
      "Run Python 3.12 code in an isolated sandbox (no network). Libraries: numpy, pandas, matplotlib, seaborn, scipy, tabulate, openpyxl, numpy-financial. " +
      "Load portal data (investors, accounts, holdings, transactions, subscriptions, NAV) as CSV with `datasets` (written to /work/data/), or write your own text files with `files`. /work persists across calls in this run, but each call is a fresh process (no variables carry over — re-import and re-load every time). Save charts to /work/output/*.png. " +
      "Returns stdout, stderr, exit code and the files created; images are shown to you.",
    inputSchema: z.object({
      code: z.string().describe("Complete Python script to execute."),
      files: z
        .array(z.object({ path: z.string().describe("Relative path under /work, e.g. data/prices.csv"), content: z.string() }))
        .optional()
        .describe("Text files to write into /work before running (CSV, JSON, ...)."),
      datasets: z
        .array(
          z.object({
            name: z.enum(DATASET_NAMES),
            investorId: z.string().optional().describe("Only this investor's rows"),
            opportunityId: z.string().optional().describe("Only this opportunity's rows"),
            period: z.string().optional().describe("Optional label added to the file name"),
          }),
        )
        .optional()
        .describe("Portal datasets to export into /work/data/*.csv before running."),
    }),
    execute: async ({ code, files, datasets }): Promise<PythonToolOutput> => {
      try {
        let loaded: PythonToolOutput["datasets"];
        if (datasets?.length) {
          const built = await buildDatasets(datasets, allow, scope);
          await session.writeFiles(built.files);
          loaded = built.summary;
        }
        if (files?.length) await session.writeFiles(files);
        return { ...(await session.runPython(code)), datasets: loaded };
      } catch (err) {
        return { exitCode: -1, timedOut: false, stdout: "", stderr: "", files: [], error: errorMessage(err) };
      }
    },
    // Send produced images back to the model so it can verify its own charts.
    toModelOutput: async ({ output }) => {
      const out = output as PythonToolOutput;
      const summary = {
        exitCode: out.exitCode,
        timedOut: out.timedOut || undefined,
        error: out.error,
        datasets: out.datasets,
        stdout: out.stdout || undefined,
        stderr: out.stderr || undefined,
        files: out.files.map((f) => ({ path: f.path, bytes: f.size })),
        note: out.files.some((f) => isImage(f.mediaType))
          ? "Images are attached below. Embed them in your final answer with ![description](sandbox:<path>)."
          : undefined,
      };
      const parts: (
        | { type: "text"; text: string }
        | { type: "file"; data: { type: "data"; data: string }; mediaType: string; filename?: string }
      )[] = [{ type: "text", text: JSON.stringify(summary, null, 2) }];
      for (const f of out.files.filter((f) => /image\/(png|jpeg|gif|webp)/.test(f.mediaType)).slice(0, MAX_IMAGES_TO_MODEL)) {
        if (f.size > MAX_IMAGE_BYTES) continue;
        try {
          const data = await session.readFile(f.path);
          parts.push({ type: "file", data: { type: "data", data: data.toString("base64") }, mediaType: f.mediaType, filename: f.path });
        } catch {
          /* file vanished; skip */
        }
      }
      return { type: "content", value: parts };
    },
  });
}
