/**
 * ID prefixes of entities that have a page (client-safe). Agent output links bare IDs with these prefixes to
 * `/open/<id>`, which redirects to the entity's page for the viewer's portal (see src/app/open/[id]/route.ts).
 */
export const ENTITY_ID_PREFIXES = [
  "inv", "acc", "opp", "sub", "hld", "txn", "doc", "ivt", "prp", "thr", "com", "red", "apr", "run", "note",
] as const;
