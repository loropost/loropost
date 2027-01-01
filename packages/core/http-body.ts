// Short API payloads only. Files and videos use dedicated streaming paths.
export class BodyLimit extends Error {}

export async function discardBody(input: Request | Response) {
  await input.body?.cancel().catch(() => {});
}

// Cap bytes as they arrive, even with no Content-Length, transparent
// decompression or one-byte chunks. Never hold a reference per chunk.
export async function readBytes(input: Request | Response, maximum: number) {
  const size = input.headers.get("content-length");
  if (size !== null && (!/^\d+$/.test(size) || Number(size) > maximum)) {
    await discardBody(input);
    throw new BodyLimit();
  }
  const reader = input.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  let length = 0;
  let bytes = Buffer.alloc(0);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return bytes.subarray(0, length);
      const next = length + value.byteLength;
      if (next > maximum) {
        await reader.cancel().catch(() => {});
        throw new BodyLimit();
      }
      if (next > bytes.length) {
        const copy = Buffer.alloc(Math.min(maximum, Math.max(next, bytes.length * 2, 1024)));
        bytes.copy(copy, 0, 0, length);
        bytes = copy;
      }
      bytes.set(value, length);
      length = next;
    }
  } finally {
    reader.releaseLock();
  }
}
