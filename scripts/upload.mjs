import { readFile } from 'node:fs/promises';
const uploads = JSON.parse(await readFile('.deploy/uploads.json', 'utf8'));
for (const upload of uploads) {
  const response = await fetch(upload.url, { method: 'PUT', body: await readFile(upload.path),
    headers: upload.headers || {}, signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw new Error(`Upload failed for ${upload.key}: HTTP ${response.status}`);
  console.log(`Uploaded ${upload.key}`);
}
