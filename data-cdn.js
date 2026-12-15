// The player database (data/, data-ps/) lives on Cloudflare R2 behind the cache Worker (migration 2026-12-15).
// Loaded first on every page: any fetch of a data/ or data-ps/ file of this site goes there first, and the
// site's own copy stays the fallback.
(() => {
  const CDN = "https://ps2-elite-kd-cache.dayset.workers.dev/";
  const site = new URL(".", document.currentScript.src).href;
  const own = fetch.bind(globalThis);
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" || input instanceof URL ? new URL(String(input), document.baseURI).href : "";
    const key = url.startsWith(site) ? url.slice(site.length) : "";
    if (/^data(-ps)?\//.test(key)) {
      try {
        const r = await own(CDN + key, init);
        if (r.ok) return r;
      } catch (e) {
        if (e && e.name === "AbortError") throw e;
      }
    }
    return own(input, init);
  };
})();
