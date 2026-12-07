import { contentDisposition } from "@/lib/content-disposition";
import { getRun } from "@/lib/runner";
import { readSessionFile } from "@/lib/sandbox";
import { adminGuard } from "@/lib/session";

export const dynamic = "force-dynamic";

const INLINE = /^(image\/(png|jpeg|gif|webp)|text\/(plain|csv|markdown)|application\/json)$/;

/** Files an agent produced in its Python sandbox (charts, CSV, Excel). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; path: string[] }> }) {
  const { id, path } = await params;
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) return new Response("Bad id", { status: 400 });
  const g = await adminGuard();
  if (g instanceof Response) return g;
  if (!(await getRun(id))) return new Response("Not found", { status: 404 });
  const file = await readSessionFile(id, path.map(decodeURIComponent).join("/"));
  if (!file) return new Response("Not found", { status: 404 });
  const name = path[path.length - 1];
  return new Response(new Uint8Array(file.data), {
    headers: {
      "content-type": file.mediaType,
      // Anything that isn't a safe inline type is downloaded, never rendered (e.g. agent-written HTML/SVG).
      "content-disposition": contentDisposition(INLINE.test(file.mediaType) ? "inline" : "attachment", name),
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
      "cache-control": "private, max-age=3600",
    },
  });
}
