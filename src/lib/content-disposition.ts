/**
 * A Content-Disposition header value that is safe for any file name (RFC 6266 / RFC 5987): an ASCII-only
 * `filename="…"` fallback plus `filename*=UTF-8''…`. Header values must be ByteStrings, so a raw name with
 * characters above U+00FF (an em dash, ’, emoji) would make `new Response()` throw.
 */
export function contentDisposition(kind: "inline" | "attachment", name: string): string {
  const clean = (name || "file").replace(/[\r\n"\\]/g, "").trim() || "file";
  const ascii = clean
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[^\x20-\x7e]/g, "_");
  const encoded = encodeURIComponent(clean).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
