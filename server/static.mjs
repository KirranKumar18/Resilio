import { readFile } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('./site/', import.meta.url));
const types = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml' };

export async function serveStatic(path, method) {
  if (!['GET', 'HEAD'].includes(method)) return { statusCode: 405, body: 'Method not allowed' };
  let file;
  try { file = resolve(root, '.' + decodeURIComponent(['/', '/monitor', '/monitor/', '/monitor/database-recovery', '/monitor/database-recovery/', '/monitor/fault-lab', '/monitor/fault-lab/', '/monitor/cloudtrail', '/monitor/cloudtrail/'].includes(path) ? '/index.html' : path)); }
  catch { return { statusCode: 400, body: 'Invalid path' }; }
  if (!file.startsWith(resolve(root) + sep)) return { statusCode: 404, body: 'Not found' };
  try {
    const data = await readFile(file);
    return { statusCode: 200, headers: { 'content-type': types[extname(file)] || 'application/octet-stream',
      'cache-control': file.endsWith('.html') ? 'no-cache' : 'public,max-age=86400',
      'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY',
      'referrer-policy': 'strict-origin-when-cross-origin',
      'strict-transport-security': 'max-age=31536000' },
      isBase64Encoded: true, body: method === 'HEAD' ? '' : data.toString('base64') };
  } catch (error) {
    if (['ENOENT', 'EISDIR', 'ENOTDIR'].includes(error.code)) return { statusCode: 404, body: 'Not found' };
    throw error;
  }
}
