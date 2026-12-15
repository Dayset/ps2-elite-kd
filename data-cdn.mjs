/**
 * Player data on Cloudflare R2, served by the cache Worker (cloudflare migration, 2026-12-15).
 * data/ and data-ps/ files are read from here first; the repo copy stays the fallback.
 */
export const DATA_CDN = "https://ps2-elite-kd-cache.dayset.workers.dev/";

/** fetch() for a data/ or data-ps/ file: Cloudflare first, then the repo copy (any failure falls back). */
export async function dataFetch(path, init) {
  const key = String(path).replace(/^(\.\.?\/)+/, "");
  if (/^data(-ps)?\//.test(key)) {
    try {
      const r = await fetch(DATA_CDN + key, init);
      if (r.ok) return r;
    } catch (e) {
      if (e && e.name === "AbortError") throw e;
    }
  }
  return fetch(path, init);
}
