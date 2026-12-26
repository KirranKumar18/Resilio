import { mkdir, writeFile, access, chmod } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
await mkdir('.secrets', { recursive: true, mode: 0o700 });
await chmod('.secrets', 0o700);
for (const file of ['db_owner', 'db_app', 'dashboard']) {
  const path = `.secrets/${file}`;
  try { await access(path); }
  catch { await writeFile(path, randomBytes(24).toString('hex'), { flag: 'wx', mode: 0o644 }); }
}
console.log('Setup ready. Keep .secrets private. Your dashboard password is in .secrets/dashboard.');
console.log('Run: docker compose up -d --build');
