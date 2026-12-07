import { contentDisposition } from "@/lib/content-disposition";
import { copilotSandboxId } from "@/lib/copilot";
import { readSessionFile } from "@/lib/sandbox";
import { adminGuard } from "@/lib/session";

export const dynamic = "force-dynamic";

const INLINE = /^(image\/(png|jpeg|gif|webp)|text\/(plain|csv|markdown)|application\/json)$/;

/** Files the Advisor Copilot produced in its Python sandbox (charts, CSV, Excel) — only for the advisor's own chat. */
export async function GET(_req: Request, { params }: { params: Promise<{ chatId: string; path: string[] }> }) {
  const { chatId, path } = await params;
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(chatId)) return new Response("Bad id", { status: 400 });
  const g = await adminGuard();
  if (g instanceof Response) return g;
  const file = await readSessionFile(copilotSandboxId(g.user, chatId), path.map(decodeURIComponent).join("/"));
  if (!file) return new Response("Not found", { status: 404 });
  const name = path[path.length - 1];
  return new Response(new Uint8Array(file.data), {
    headers: {
      "content-type": file.mediaType,
      "content-disposition": contentDisposition(INLINE.test(file.mediaType) ? "inline" : "attachment", name),
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
      "cache-control": "private, max-age=3600",
    },
  });
}
