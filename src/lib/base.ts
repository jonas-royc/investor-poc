// Client- and server-safe. The app can be served under a sub-path (e.g. /apps/fund-operations): set BASE_PATH at
// build time. Next.js adds it to <Link> and router navigation automatically; raw fetch/EventSource URLs use BASE.
export const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
