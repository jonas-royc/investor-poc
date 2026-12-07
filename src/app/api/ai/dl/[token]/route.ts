import { contentDisposition } from "@/lib/content-disposition";
import { resolveDownloadToken } from "@/lib/ai-links";
import { ready } from "@/lib/portal/db";
import { files, readFileBytes } from "@/lib/portal/documents/files";

export const dynamic = "force-dynamic";

/** A document download via a short-lived token from get_document_link (public: the token is the authorisation). */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return new Response("Bad link", { status: 400 });
  const t = resolveDownloadToken(token);
  if (!t) return new Response("This link has expired. Ask for a new one.", { status: 410 });
  await ready();
  const f = files().find((x) => x.id === t.fileId);
  if (!f) return new Response("Not found", { status: 404 });
  let bytes: Buffer;
  try {
    bytes = readFileBytes(f);
  } catch {
    return new Response("File missing from storage", { status: 404 });
  }
  return new Response(new Uint8Array(bytes), {
    headers: {
      "content-type": f.mediaType === "application/pdf" ? "application/pdf" : `${f.mediaType}; charset=utf-8`,
      "content-disposition": contentDisposition("attachment", f.name),
      "x-content-type-options": "nosniff",
      "cache-control": "no-store",
    },
  });
}
