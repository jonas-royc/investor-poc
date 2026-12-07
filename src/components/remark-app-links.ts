import type { Link, Parent, Root, RootContent, Text } from "mdast";
import { ENTITY_ID_PREFIXES } from "@/lib/entity-ids";

/**
 * Agents often write in-app paths as plain text ("Link: /accounting/capital-calls/cc_…") or inline code instead of
 * Markdown links, and refer to records by bare ID (`sl_copper_2`). This remark plugin turns both into links: paths
 * link to themselves, IDs to `/open/<id>`, which redirects to the record's page. Only paths that start with one of
 * the app's top-level pages and IDs with a known prefix are linked, so "EUR/USD" or "/tmp/x" stay text.
 */
const APP_ROUTES = [
  // investor portal
  "portfolio",
  "opportunities",
  "documents",
  "messages",
  "notifications",
  "settings",
  "accounts",
  "confirmations",
  "assistant",
  // admin portal
  "admin",
];

const PATH = `/(?:${APP_ROUTES.join("|")})(?![\\w-])(?:/[\\w\\-.~%]+)*/?(?:\\?[\\w\\-.~%=&]*)?(?:#[\\w\\-]*)?`;
const ID = `(?:${ENTITY_ID_PREFIXES.join("|")})_[A-Za-z0-9]+(?:_[A-Za-z0-9]+)*(?![\\w-])`;
const IN_TEXT = new RegExp(`(?<![\\w./:-])(?:${PATH}|${ID})`, "g");
const WHOLE = new RegExp(`^(?:${PATH}|${ID})$`);
const href = (match: string) => (match.startsWith("/") ? match : `/open/${match}`);
/** Sentence punctuation that follows a path is not part of it. */
const TRAILING = /[.,;:!?]+$/;

function linkify(value: string): RootContent[] | null {
  const out: RootContent[] = [];
  let last = 0;
  for (const m of value.matchAll(IN_TEXT)) {
    const url = m[0].replace(TRAILING, "");
    if (!url) continue;
    const start = m.index;
    if (start > last) out.push({ type: "text", value: value.slice(last, start) } satisfies Text);
    out.push({ type: "link", url: href(url), children: [{ type: "text", value: url }] } satisfies Link);
    last = start + url.length;
  }
  if (last === 0) return null;
  if (last < value.length) out.push({ type: "text", value: value.slice(last) });
  return out;
}

function walk(node: Parent) {
  if (node.type === "link" || node.type === "linkReference") return;
  let changed = false;
  const children: RootContent[] = [];
  for (const child of node.children as RootContent[]) {
    if (child.type === "text") {
      const parts = linkify(child.value);
      if (parts) {
        children.push(...parts);
        changed = true;
        continue;
      }
    } else if (child.type === "inlineCode" && WHOLE.test(child.value)) {
      children.push({ type: "link", url: href(child.value), children: [child] } satisfies Link);
      changed = true;
      continue;
    } else if ("children" in child) {
      walk(child);
    }
    children.push(child);
  }
  if (changed) (node as { children: RootContent[] }).children = children;
}

export function remarkAppLinks() {
  return (tree: Root) => walk(tree);
}
