// Security (2026-12-17): the API base is never taken from the address bar on a
// public page. A ?api= link used to send the sign-in token to any origin.
// Only the production Worker, plus a loopback override when the page itself
// is served from loopback (local tests), is accepted.
const PROD = "https://ps2-oracle.dayset.workers.dev";
const isLoopback = (h) => h === "127.0.0.1" || h === "localhost" || h === "[::1]";

export function resolveApiBase(search, hostname) {
  try {
    const raw = new URLSearchParams(search || "").get("api");
    if (!raw) return PROD;
    const u = new URL(raw);
    if (u.origin === PROD && (u.pathname === "/" || u.pathname === "")) return PROD;
    if (isLoopback(hostname) && isLoopback(u.hostname) && (u.protocol === "http:" || u.protocol === "https:"))
      return u.origin + u.pathname.replace(/\/+$/, "");
  } catch {}
  return PROD;
}

// Remove a refused ?api= from the visible address bar too, so the poisoned
// link is not copied onward. An accepted loopback test override stays, since
// local browser tests reload the page and still need it.
export function stripApiParam(loc = globalThis.location, hist = globalThis.history) {
  if (!loc || !hist || typeof hist.replaceState !== "function") return false;
  const q = new URLSearchParams(loc.search || "");
  if (!q.has("api")) return false;
  if (resolveApiBase(loc.search, loc.hostname) !== PROD) return false;
  q.delete("api");
  const qs = q.toString();
  hist.replaceState(null, "", loc.pathname + (qs ? "?" + qs : "") + (loc.hash || ""));
  return true;
}
