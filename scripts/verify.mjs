// Genera site/data/verification.json: lo que el tablero publica para que cualquiera
// pueda comprobar el modelo sin ejecutar nada. Corre en el workflow antes del sitio.
// Uso: node scripts/verify.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fail = async (e) => {
  const msg = String(e?.stack ?? e);
  await writeFile(
    join(root, 'site', 'data', 'verification.json'),
    `${JSON.stringify({ generated_at: new Date().toISOString(), error: msg }, null, 1)}\n`,
  );
  console.error('verificación falló:', msg);
};

let walkForward;
let metrics;
try {
  ({ walkForward, metrics } = await import('./backtest.mjs'));
} catch (e) {
  await fail(e);
  process.exit(0); // el error queda publicado; no se bloquea el despliegue
}
const load = async (p) => JSON.parse(await readFile(join(root, p), 'utf8'));
const tryLoad = async (p) => {
  try {
    return await load(p);
  } catch {
    return null;
  }
};
const byDate = (a, b) => a.date.localeCompare(b.date);
const round = (v, d = 4) => (Number.isFinite(v) ? +v.toFixed(d) : null);

try {
const site = await load('site/data/games.json');
const current = site
  .filter((g) => String(g.id).startsWith('002') && g.box?.length === 2)
  .sort(byDate);

const summarize = (list, opts) => {
  const preds = walkForward(opts, list);
  const m = metrics(preds);
  return {
    games: m.n,
    logloss: round(m.logloss),
    brier: round(m.brier),
    accuracy: round(m.acc),
    sigma: round(preds.at(-1)?.sigma ?? null, 2),
    b60: { n: m.c60.n, hit: round(m.c60.hit, 3) },
    b70: { n: m.c70.n, hit: round(m.c70.hit, 3) },
    b80: { n: m.c80.n, hit: round(m.c80.hit, 3) },
    calibration: m.bins.map((b) => ({ p: round(b.sp / b.n, 3), obs: round(b.sy / b.n, 3), n: b.n })),
  };
};

const seasons = [];
const hist = {};
for (const [label, file] of [
  ['2024-25', 'storage/history/games-2024.json'],
  ['2025-26', 'storage/history/games-2025.json'],
]) {
  const list = await tryLoad(file);
  if (!list?.length) continue;
  hist[label] = list.sort(byDate);
  seasons.push({ season: label, ...summarize(hist[label], { wEl: 1, sigmaMode: 'walk' }) });
}

const model = await tryLoad('site/data/model.json');
seasons.push({
  season: model?.elo_carryover?.seasons?.at(-1) ?? '2026-27',
  ...summarize(current, { wEl: 0.5, sigmaMode: 'walk', shrink: 10, warmup: 0 }),
});

let carryover = [];
if (hist['2024-25'] && hist['2025-26']) {
  const chain = [...hist['2024-25'], ...hist['2025-26'], ...current].sort(byDate);
  const isCurrent = (p) => String(p.id).startsWith('002');
  carryover = [0, 1 / 3, 0.5, 1].map((reg) => {
    const m = metrics(walkForward({ wEl: 1, sigmaMode: 'walk', seasonRegress: reg }, chain).filter(isCurrent));
    return { regression: reg, logloss: round(m.logloss), brier: round(m.brier), accuracy: round(m.acc), games: m.n };
  });
}

const clvDoc = await tryLoad('docs/closing-lines.json');
let clv = null;
if (clvDoc?.clv?.length) {
  const measured = clvDoc.clv.filter((c) => c.hoursBetToStart > c.hoursBeforeStart);
  const vals = measured.map((c) => c.clvPP).sort((a, b) => a - b);
  clv = {
    snapshots: clvDoc.captured_snapshots,
    games: clvDoc.games,
    picks: vals.length,
    median: round(vals[Math.floor(vals.length / 2)], 2),
    mean: round(vals.reduce((s, v) => s + v, 0) / vals.length, 2),
    better: vals.filter((v) => v > 0).length,
  };
}

const out = {
  generated_at: new Date().toISOString(),
  seasons,
  carryover,
  clv,
};
await writeFile(join(root, 'site', 'data', 'verification.json'), `${JSON.stringify(out, null, 1)}\n`);
console.log(`verification.json: ${seasons.length} temporadas · ${carryover.length} variantes de arrastre · CLV ${clv ? `${clv.picks} picks` : 'sin datos'}`);
for (const s of seasons) console.log(`  ${s.season}: Brier ${s.brier} · acierto ${(s.accuracy * 100).toFixed(1)}% · σ ${s.sigma} · n=${s.games}`);
} catch (e) {
  await fail(e);
}
