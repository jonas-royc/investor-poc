import { contentDisposition } from "@/lib/content-disposition";
import { canSeeDocument, scopeFor } from "@/lib/portal/access";
import { userActor } from "@/lib/portal/audit";
import { db, ready } from "@/lib/portal/db";
import { files, readFileBytes } from "@/lib/portal/documents/files";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * An uploaded file, inline for the document viewer (PDF/text); `?download=1` saves it. Signed-in people only.
 * Investors may open a file when they uploaded it themselves or when it belongs to a document they can see.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) return new Response("Bad id", { status: 400 });
  const user = await currentUser();
  if (!user) return new Response("Not signed in", { status: 401 });
  await ready();
  const f = files().find((x) => x.id === id);
  if (!f) return new Response("Not found", { status: 404 });
  const scope = scopeFor(userActor(user));
  if (scope.kind !== "admin" && f.uploadedBy !== user && !db().documents.some((d) => d.fileId === f.id && canSeeDocument({ scope }, d))) return new Response("Not found", { status: 404 });
  let bytes: Buffer;
  try {
    bytes = readFileBytes(f);
  } catch {
    return new Response("File missing from storage", { status: 404 });
  }
  const download = new URL(req.url).searchParams.has("download");
  const type = f.mediaType === "application/pdf" ? "application/pdf" : `${f.mediaType}; charset=utf-8`;
  return new Response(new Uint8Array(bytes), {
    headers: {
      "content-type": type,
      "content-length": String(bytes.byteLength),
      "content-disposition": contentDisposition(download ? "attachment" : "inline", f.name),
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; object-src 'self'",
      "cache-control": "private, max-age=3600",
    },
  });
}
