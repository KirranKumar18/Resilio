import { createServer } from 'node:http';
import { handler } from './index.mjs';

createServer(async (req, res) => {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 32768) { res.writeHead(413); res.end(); return; }
    chunks.push(chunk);
  }
  const result = await handler({ requestContext: { http: { method: req.method } },
    rawPath: new URL(req.url, 'http://localhost').pathname, headers: req.headers,
    body: Buffer.concat(chunks).toString() });
  res.writeHead(result.statusCode, result.headers);
  res.end(result.isBase64Encoded ? Buffer.from(result.body, 'base64') : result.body);
}).listen(Number(process.env.PORT || 3001), process.env.HOST || '127.0.0.1', () => console.log(`Resilio listening on port ${process.env.PORT || 3001}`));
