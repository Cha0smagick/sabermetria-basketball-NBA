import { readFile } from 'node:fs/promises';
import { buildApp } from '../apps/api/src/app.js';
import { closeDb } from '../packages/db.js';

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a.localeCompare(b),
    );
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

const app = await buildApp();
await app.ready();
const generated = stable(app.swagger());
await app.close();
await closeDb();

let committed: string;
try {
  committed = stable(JSON.parse(await readFile('openapi.json', 'utf8')));
} catch {
  console.error('openapi.json no existe. Ejecuta: npm run openapi');
  process.exit(1);
}

if (generated !== committed) {
  console.error('El contrato difiere del código. Ejecuta: npm run openapi y revisa el diff.');
  process.exit(1);
}
console.log('openapi.json coincide con el código.');
