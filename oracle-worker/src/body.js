/** Read a JSON request body with a hard byte cap (security 2026-12-17).
 * Returns { body } on success, { tooLarge: true } over the cap, or
 * { body: null } for missing/invalid JSON. The cap is enforced while
 * reading, so an oversized body is never fully buffered or parsed. */
export async function readJsonCapped(request, maxBytes) {
  const len = Number(request.headers.get("Content-Length") || 0);
  if (len > maxBytes) return { tooLarge: true };
  if (!request.body) return { body: null };
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) { try { await reader.cancel(); } catch {} return { tooLarge: true }; }
    chunks.push(value);
  }
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { buf.set(c, off); off += c.byteLength; }
  try { return { body: JSON.parse(new TextDecoder().decode(buf)) }; }
  catch { return { body: null }; }
}

/** Constant-time string compare for shared keys. */
export function safeEqual(a, b) {
  const x = new TextEncoder().encode(String(a || ""));
  const y = new TextEncoder().encode(String(b || ""));
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0 && x.length > 0;
}
