/**
 * Streams a Request body up to `maxBytes` and aborts before buffering unbounded memory on DoS payloads.
 * Returns `{ ok: true, bytes }` or `{ ok: false }` when Content-Length or streamed bytes exceed `maxBytes`.
 */
export async function readBytesWithLimit(request: Request, maxBytes: number): Promise<{ ok: true; bytes: Buffer } | { ok: false }> {
  const lenHeader = Number(request.headers.get("content-length"));
  if (Number.isFinite(lenHeader) && lenHeader > maxBytes) {
    await request.body?.cancel().catch(() => {});
    return { ok: false };
  }
  if (!request.body) return { ok: true, bytes: Buffer.alloc(0) };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: true, bytes: Buffer.concat(chunks) };
  }
  return { ok: true, bytes: Buffer.concat(chunks) };
}

export async function readTextWithLimit(request: Request, maxBytes: number): Promise<string | null> {
  const res = await readBytesWithLimit(request, maxBytes);
  return res.ok ? res.bytes.toString("utf8") : null;
}
