// Normaliza el play-by-play histórico de shufinskiy/nba_data a partidos con
// resultado y local/visitante. El CSV no trae columna de localía: se deduce del
// primer evento que anota (su `tid` dice si el punto fue a `hs` o a `vs`).
// Uso: node scripts/normalize-history.mjs [archivo.csv] [salida.json]
import { createReadStream, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const input = process.argv[2] ?? join(root, 'storage', 'history', 'datanba_2024.csv');
const output = process.argv[3] ?? join(root, 'storage', 'history', 'games-2024.json');

const abbrById = new Map();
for (const t of JSON.parse(await (await import('node:fs/promises')).readFile(join(root, 'site', 'data', 'teams.json'), 'utf8'))) {
  abbrById.set(t.id, t.abbr);
}

const rl = createInterface({ input: createReadStream(input), crlfDelay: Infinity });
let header = null;
const games = new Map();
let lines = 0;

for await (const line of rl) {
  if (!header) {
    header = line.split(',');
    continue;
  }
  lines++;
  const f = line.split(',');
  const col = (name) => f[header.indexOf(name)];
  const gid = col('GAME_ID');
  const hs = Number(col('hs'));
  const vs = Number(col('vs'));
  const tid = Number(col('tid'));
  const clock = col('wallclk');

  const g = games.get(gid) ?? { id: gid, date: clock, firstScore: null, last: { hs: 0, vs: 0 }, teams: new Set() };
  if (clock < g.date) g.date = clock;
  if (tid) g.teams.add(tid);
  if (!g.firstScore && hs + vs > 0) g.firstScore = { hs, vs, tid };
  g.last = { hs, vs };
  games.set(gid, g);
}

const out = [];
const problems = [];
for (const g of games.values()) {
  if (!g.firstScore) {
    problems.push(`${g.id}: sin primer anotador`);
    continue;
  }
  if (g.teams.size !== 2) {
    problems.push(`${g.id}: ${g.teams.size} equipos`);
    continue;
  }
  const [a, b] = [...g.teams];
  // el equipo cuyo punto fue a `hs` juega en casa
  const homeId = g.firstScore.hs > 0 ? g.firstScore.tid : a === g.firstScore.tid ? b : a;
  const awayId = homeId === a ? b : a;
  if (g.last.hs === g.last.vs) {
    problems.push(`${g.id}: empate ${g.last.hs}-${g.last.vs}`);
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
const unknown = out.filter((g) => g.home.abbr === '?' || g.away.abbr === '?').length;
console.log(`Líneas leídas: ${lines.toLocaleString('es')}`);
console.log(`Partidos escritos: ${out.length} de ${games.size} · descartados: ${problems.length}`);
if (problems.length) console.log(`  ${problems.slice(0, 5).join(' · ')}${problems.length > 5 ? ' …' : ''}`);
console.log(`Rango: ${out[0]?.date.slice(0, 10)} → ${out.at(-1)?.date.slice(0, 10)}`);
console.log(`Victoria local: ${((homeWins / out.length) * 100).toFixed(1)}%`);
console.log(`Equipos sin abreviatura: ${unknown}`);
console.log(`Salida: ${output}`);
