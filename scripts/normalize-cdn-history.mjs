// Normaliza el PBP del CDN (shufinskiy `cdnnba_YYYY.csv`) a partidos con resultado
// y local/visitante, en el mismo formato que consume el backtest.
// El CSV trae scoreHome/scoreAway acumulados: el primer equipo que anota dice la localía.
// Uso: node scripts/normalize-cdn-history.mjs [entrada.csv] [salida.json]
import { createReadStream, readFileSync, writeFileSync } from 'node:fs';
import { parse } from 'csv-parse';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const input = process.argv[2] ?? join(root, 'storage', 'history', 'cdnnba_2025.csv');
const output = process.argv[3] ?? join(root, 'storage', 'history', 'games-2025.json');
const regularOnly = !process.argv.includes('--all');

const abbrById = new Map();
for (const t of JSON.parse(readFileSync(join(root, 'site', 'data', 'teams.json'), 'utf8'))) {
  abbrById.set(t.id, t.abbr);
}

const parser = createReadStream(input).pipe(parse({ columns: true, skip_empty_lines: true, relax_quotes: true, relax_column_count: true }));
const games = new Map();
let lines = 0;

for await (const row of parser) {
  lines++;
  const gid = row.gameId;
  if (!gid) continue;
  const hs = Number(row.scoreHome);
  const vs = Number(row.scoreAway);
  const tid = Number(row.teamId);
  const t = row.timeActual;

  const g = games.get(gid) ?? { id: gid, date: t, prevH: 0, prevV: 0, homeId: null, awayId: null, last: { hs: 0, vs: 0 } };
  if (t && (!g.date || t < g.date)) g.date = t;
  // cada lado se identifica con el primer punto que anota
  if (tid && hs > g.prevH) g.homeId = tid;
  if (tid && vs > g.prevV) g.awayId = tid;
  g.prevH = hs;
  g.prevV = vs;
  if (hs >= g.last.hs && vs >= g.last.vs) g.last = { hs, vs };
  games.set(gid, g);
}

const out = [];
const problems = [];
const prefixes = new Map();
for (const g of games.values()) {
  const p = g.id.slice(0, 3);
  prefixes.set(p, (prefixes.get(p) ?? 0) + 1);
  if (regularOnly && !(g.id.length === 8 && g.id.startsWith('2'))) continue;
  if (!g.homeId || !g.awayId) {
    problems.push(`${g.id}: falta un equipo`);
    continue;
  }
  const homeId = g.homeId;
  const awayId = g.awayId;
  if (g.last.hs === 0 || g.last.vs === 0 || g.last.hs === g.last.vs) {
    problems.push(`${g.id}: marcador inválido ${g.last.hs}-${g.last.vs}`);
    continue;
  }
  out.push({
    id: g.id,
    date: g.date,
    home: { id: homeId, abbr: abbrById.get(homeId) ?? '?', score: g.last.hs },
    away: { id: awayId, abbr: abbrById.get(awayId) ?? '?', score: g.last.vs },
    box: [],
  });
}

out.sort((x, y) => x.date.localeCompare(y.date));
writeFileSync(output, `${JSON.stringify(out)}\n`);

const homeWins = out.filter((g) => g.home.score > g.away.score).length;
console.log(`Líneas leídas: ${lines.toLocaleString('es')}`);
console.log(`IDs por prefijo: ${[...prefixes.entries()].sort().map(([k, v]) => `${k}:${v}`).join(' ')}`);
console.log(`Partidos escritos: ${out.length} de ${games.size} · descartados: ${problems.length}${problems.length ? ` (${problems.slice(0, 3).join(' · ')})` : ''}`);
console.log(`Rango: ${out[0]?.date.slice(0, 10)} → ${out.at(-1)?.date.slice(0, 10)}`);
console.log(`Victoria local: ${((homeWins / out.length) * 100).toFixed(1)}%`);
console.log(`Equipos sin abreviatura: ${out.filter((g) => g.home.abbr === '?' || g.away.abbr === '?').length}`);
console.log(`Salida: ${output}`);
