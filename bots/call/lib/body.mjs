// Request bodies for the loopback servers. Chunks are joined as bytes: decoding each one apart breaks a character that
// falls on the border of two. The limit is in bytes too.
export class BodyTooLarge extends Error {
  constructor(limit) { super(`request body over ${limit} bytes`); this.status = 413; }
}

/** The whole body as text. Rejects with BodyTooLarge; what is left of the request is then read and dropped, so the 413 can reach the sender. */
export function readBody(req, limit) {
  return new Promise((ok, fail) => {
    const chunks = [];
    let bytes = 0, over = false;
    req.on('data', (chunk) => {
      const part = Buffer.from(chunk);
      bytes += part.length;
      if (over) { if (bytes > limit * 20) req.destroy(); return; }
      if (bytes > limit) { over = true; chunks.length = 0; fail(new BodyTooLarge(limit)); return; }
      chunks.push(part);
    });
    req.on('end', () => { if (!over) ok(Buffer.concat(chunks).toString('utf8')); });
    req.on('error', fail);
  });
}
