import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeDb, sql } from '../packages/db.js';

const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(here, '..', 'db', 'migrations');
const seedsDir = join(here, '..', 'db', 'seeds');

await sql`create schema if not exists ops`;
await sql`
  create table if not exists ops.migrations (
    name       text primary key,
    applied_at timestamptz not null default now()
  )
`;

const applied = new Set((await sql<{ name: string }[]>`select name from ops.migrations`).map((r) => r.name));
const files = (await readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();

let ran = 0;
for (const file of files) {
  if (applied.has(file)) {
    console.log(`= ${file} (ya aplicada)`);
    continue;
  }
  const body = await readFile(join(migrationsDir, file), 'utf8');
  await sql.begin(async (tx) => {
    await tx.unsafe(body);
    await tx`insert into ops.migrations (name) values (${file})`;
  });
  console.log(`+ ${file}`);
  ran++;
}

const seeds = (await readdir(seedsDir)).filter((f) => f.endsWith('.sql')).sort();
for (const file of seeds) {
  const body = await readFile(join(seedsDir, file), 'utf8');
  await sql.unsafe(body);
  console.log(`~ seed ${file}`);
}

const [counts] = await sql<{ teams: number; seasons: number; sources: number }[]>`
  select
    (select count(*) from core.teams)::int   as teams,
    (select count(*) from core.seasons)::int as seasons,
    (select count(*) from ops.sources)::int  as sources
`;
console.log(
  `listo: ${ran} migración(es) nueva(s) · ${counts?.teams} equipos · ${counts?.seasons} temporadas · ${counts?.sources} fuentes`,
);

await closeDb();
