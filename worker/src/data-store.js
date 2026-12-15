// Player data on Cloudflare R2 (bucket ps2-elite-kd-data, binding DATA).
// Same paths as the repo: /data/… and /data-ps/… .
//   GET/HEAD  public, CORS *, ETag revalidation (the site's player files)
//   PUT/DELETE X-Proxy-Key only (scripts/r2-sync.mjs mirrors the repo here)
const PATH_RE = /^\/(data|data-ps)\/[A-Za-z0-9._\-\/]+$/;

export const isDataPath = (pathname) => PATH_RE.test(pathname) && !pathname.includes("..") && !pathname.includes("//");

const TYPES = { json: "application/json; charset=utf-8", mjs: "text/javascript; charset=utf-8", js: "text/javascript; charset=utf-8", txt: "text/plain; charset=utf-8", md: "text/markdown; charset=utf-8" };

// The Worker's own reads of site data (schedule, index, opt-out, skill maps) go to R2 first, Pages as fallback.
const SITE_RE = /^https:\/\/dayset\.github\.io\/ps2-elite-kd\/(data(?:-ps)?\/[A-Za-z0-9._\-\/]+)/;
let bucket = null;
export const bindData = (env) => { if (env && env.DATA) bucket = env.DATA; };
export async function siteFetch(url, init, fallback = (u, o) => fetch(u, o)) {
  const m = bucket && SITE_RE.exec(String(url));
  if (m) {
    try {
      const obj = await bucket.get(m[1]);
      if (obj) return new Response(obj.body, { headers: { "Content-Type": (obj.httpMetadata && obj.httpMetadata.contentType) || "application/json" } });
    } catch {}
  }
  return fallback(url, init);
}

// Bot guard for public reads (R2 reads and Worker requests are billed): the site's own fetches are
// cross-origin, so browsers always send its Origin. Jobs send the key; the oracle's service binding
// carries no CF-Connecting-IP. Everyone else: no crawlers, and at most DATA_LIMIT reads a minute per IP.
const BAD_UA = /^$|bot\b|crawl|spider|slurp|scrapy|python-|curl\/|wget|go-http|java\/|httpclient|okhttp|headless|ahrefs|semrush|bytespider|petalbot|gptbot|ccbot|claudebot|amazonbot/i;
export async function dataGuard(request, env, allowed, safeEqual) {
  const key = typeof env.CENSUS_PROXY_KEY === "string" ? env.CENSUS_PROXY_KEY : "";
  const ip = request.headers.get("CF-Connecting-IP");
  if (!ip || (key && safeEqual(request.headers.get("X-Proxy-Key") || "", key))) return null;
  const no = (status, extra) => new Response(null, { status, headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store", ...extra } });
  if (!allowed(request.headers.get("Origin")) || BAD_UA.test(request.headers.get("User-Agent") || "")) return no(403);
  if (env.DATA_LIMIT && !(await env.DATA_LIMIT.limit({ key: ip })).success) return no(429, { "Retry-After": "60" });
  return null;
}

export async function dataRoute(request, env, safeEqual) {
  const key = new URL(request.url).pathname.slice(1);
  const pub = { "Access-Control-Allow-Origin": "*", "Access-Control-Expose-Headers": "ETag" };
  if (!env.DATA) return new Response(null, { status: 503, headers: pub });
  const m = request.method;
  if (m === "OPTIONS") return new Response(null, { status: 204, headers: { ...pub, "Access-Control-Allow-Methods": "GET, HEAD", "Access-Control-Max-Age": "86400" } });
  if (m === "GET" || m === "HEAD") {
    const obj = await env.DATA.get(key, { onlyIf: request.headers });
    if (!obj) return new Response(null, { status: 404, headers: { ...pub, "Cache-Control": "no-store" } });
    const h = new Headers(pub);
    obj.writeHttpMetadata(h);
    h.set("ETag", obj.httpEtag);
    h.set("Cache-Control", "no-cache");
    if (!("body" in obj)) return new Response(null, { status: 304, headers: h });
    return new Response(m === "HEAD" ? null : obj.body, { status: 200, headers: h });
  }
  if (m !== "PUT" && m !== "DELETE") return new Response(null, { status: 405, headers: { Allow: "GET, HEAD, PUT, DELETE" } });
  const secret = typeof env.CENSUS_PROXY_KEY === "string" ? env.CENSUS_PROXY_KEY : "";
  if (!secret || !safeEqual(request.headers.get("X-Proxy-Key") || "", secret)) return new Response(null, { status: 401 });
  if (m === "DELETE") { await env.DATA.delete(key); return new Response(null, { status: 204 }); }
  const type = TYPES[key.slice(key.lastIndexOf(".") + 1)] || request.headers.get("Content-Type") || "application/octet-stream";
  // If-Match / If-None-Match make the write conditional (the sync manifest is updated this way, so two jobs never overwrite each other's entries).
  const cond = request.headers.has("If-Match") || request.headers.has("If-None-Match");
  const obj = await env.DATA.put(key, request.body, { httpMetadata: { contentType: type }, ...(cond ? { onlyIf: request.headers } : {}) });
  if (!obj) return new Response(null, { status: 412 });
  return new Response(JSON.stringify({ etag: obj.etag }), { status: 200, headers: { "Content-Type": "application/json", ETag: obj.httpEtag } });
}
