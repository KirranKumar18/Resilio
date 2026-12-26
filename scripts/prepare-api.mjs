import { build } from 'esbuild';
import { writeFile } from 'node:fs/promises';
const compiled = await build({ entryPoints: ['src/data/products.ts'], bundle: true, write: false, format: 'esm' });
const { PRODUCTS } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`);
await writeFile('server/products.json', JSON.stringify(PRODUCTS, null, 2));
console.log(`Prepared ${PRODUCTS.length} products for PostgreSQL.`);
