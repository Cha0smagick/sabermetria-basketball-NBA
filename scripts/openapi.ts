import { writeFile } from 'node:fs/promises';
import { buildApp } from '../apps/api/src/app.js';
import { closeDb } from '../packages/db.js';

const app = await buildApp();
await app.ready();
const spec = app.swagger();
await writeFile('openapi.json', `${JSON.stringify(spec, null, 2)}\n`, 'utf8');
const paths = Object.keys((spec as { paths?: Record<string, unknown> }).paths ?? {});
console.log(`openapi.json escrito: ${paths.length} rutas`);
console.log(paths.join('\n'));
await app.close();
await closeDb();
