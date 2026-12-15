// Player data on Cloudflare R2 (bucket ps2-elite-kd-data, binding DATA).
// Same paths as the repo: /data/… and /data-ps/… .
//   GET/HEAD  public, CORS *, ETag revalidation (the site's player files)
//   PUT/DELETE X-Proxy-Key only (scripts/r2-sync.mjs mirrors the repo here)
const PATH_RE = /^\/(data|data-ps)\/[A-Za-z0-9._\-\/]+$/;

export const isDataPath = (pathname) => PATH_RE.test(pathname) && !pathname.includes("..") && !pathname.includes("//");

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
  const type = key.endsWith(".json") ? "application/json; charset=utf-8" : request.headers.get("Content-Type") || "application/octet-stream";
  const obj = await env.DATA.put(key, request.body, { httpMetadata: { contentType: type } });
  return new Response(JSON.stringify({ etag: obj && obj.etag }), { status: 200, headers: { "Content-Type": "application/json" } });
}
