// Reconstruye la línea de cierre por partido desde el historial de git
// (site/data/odds.json se commitea cada 30 min con cada cuota nueva) y mide si
// los picks se jugaron a mejor precio que el cierre. Uso: node scripts/closing-lines.mjs
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { writeFileSync } from 'node:fs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const git = (args) => execFileSync('git', args, { cwd: root, maxBuffer: 64e6 }).toString();
const tryGit = (args) => {
  try {
    return git(args);
  } catch {
    return null;
  }
};

const shas = git(['log', '--format=%H', '--', 'site/data/odds.json']).trim().split('\n').filter(Boolean).reverse();
if (!shas.length) {
  console.log('Sin historial de cuotas todavía.');
  process.exit(0);
}

const snaps = new Map(); // gameId -> [{t, mlHome, mlAway, impliedHome, start, home, away}]
let snapshots = 0;
for (const sha of shas) {
  const raw = tryGit(['show', `${sha}:site/data/odds.json`]);
  if (!raw) continue;
  let doc;
  try {
    doc = JSON.parse(raw);
  } catch {
    continue;
  }
  snapshots++;
  for (const g of doc.games ?? []) {
    if (!g.gameId || !g.mlHome || !g.mlAway) continue;
    const arr = snaps.get(g.gameId) ?? [];
    arr.push({
      t: new Date(doc.captured_at ?? doc.generated_at).getTime(),
      start: new Date(g.start).getTime(),
      home: g.homeAbbr,
      away: g.awayAbbr,
      mlHome: g.mlHome,
      mlAway: g.mlAway,
      impliedHome: g.impliedHome,
    });
    snaps.set(g.gameId, arr);
  }
}

const games = [];
for (const [id, arr] of snaps) {
  arr.sort((a, b) => a.t - b.t);
  const first = arr[0];
  const before = arr.filter((s) => s.t < s.start);
  if (!before.length) continue;
  const close = before[before.length - 1];
  games.push({
    gameId: id,
    matchup: `${close.away} @ ${close.home}`,
    home: close.home,
    away: close.away,
    start: new Date(close.start).toISOString(),
    snapshots: arr.length,
    hoursBeforeStart: +((close.start - close.t) / 3600e3).toFixed(1),
    openHome: first.impliedHome,
    closeHome: close.impliedHome,
    openMlHome: first.mlHome,
    openMlAway: first.mlAway,
    closeMlHome: close.mlHome,
    closeMlAway: close.mlAway,
    movePP: +((close.impliedHome - first.impliedHome) * 100).toFixed(1),
  });
}
games.sort((a, b) => a.start.localeCompare(b.start));

// picks registrados: el último antes del inicio es la apuesta que se jugó
const pickRows = [];
for (const sha of shas) {
  const raw = tryGit(['show', `${sha}:site/data/picks.json`]);
  if (!raw) continue;
  let doc;
  try {
    doc = JSON.parse(raw);
  } catch {
    continue;
  }
  for (const p of doc.picks ?? []) {
    if (!p.gameId || p.decision !== 'apostar') continue;
    pickRows.push({
      gameId: p.gameId,
      side: p.sideAbbr,
      odds: p.odds,
      t: new Date(doc.generated_at).getTime(),
      start: new Date(p.start).getTime(),
    });
  }
}

const firstPick = new Map();
for (const p of pickRows.sort((a, b) => a.t - b.t)) {
  const key = `${p.gameId}|${p.side}`;
  if (p.t < p.start && !firstPick.has(key)) firstPick.set(key, p);
}

const clv = [];
for (const g of games) {
  for (const side of ['home', 'away']) {
    const p = firstPick.get(`${g.gameId}|${g[side === 'home' ? 'home' : 'away']}`);
    if (!p) continue;
    const closeOdds = side === 'home' ? g.closeMlHome : g.closeMlAway;
    if (!p.odds || !closeOdds) continue;
    // CLV en pp de probabilidad implícita: positivo = el tablero avisó antes de que el mercado se moviera
    const pp = (1 / p.odds - 1 / closeOdds) * 100;
    clv.push({
      gameId: g.gameId,
      matchup: g.matchup,
      side: p.side,
      oddsAtBet: p.odds,
      oddsAtClose: closeOdds,
      hoursBetToStart: +((p.start - p.t) / 3600e3).toFixed(1),
      hoursBeforeStart: g.hoursBeforeStart,
      clvPP: +pp.toFixed(2),
    });
  }
}

const out = { captured_snapshots: snapshots, commits: shas.length, games: games.length, picks_measured: clv.length, closing: games, clv };
writeFileSync(join(root, 'docs', 'closing-lines.json'), `${JSON.stringify(out, null, 1)}\n`);

const fmt = (v, d = 2) => (v == null || Number.isNaN(v) ? '—' : v.toFixed(d));
console.log(`Snapshots leídos: ${snapshots} · commits con cuotas: ${shas.length}`);
console.log(`Partidos con cuota previa al inicio: ${games.length}`);
const gaps = games.map((g) => g.hoursBeforeStart).sort((a, b) => a - b);
if (gaps.length) {
  console.log(`Separación mediana entre última cuota y salto: ${fmt(gaps[Math.floor(gaps.length / 2)], 1)} h`);
  console.log(`Partidos con cuota a menos de 6 h del salto: ${games.filter((g) => g.hoursBeforeStart <= 6).length}`);
}
const moves = games.map((g) => g.movePP);
console.log(`Movimiento medio de la línea: ${fmt(moves.reduce((s, x) => s + x, 0) / Math.max(1, moves.length), 1)} pp · mediana ${fmt(moves.slice().sort((a, b) => a - b)[Math.floor(moves.length / 2)], 1)} pp`);
console.log(`Picks "apostar" medidos contra el cierre: ${clv.length}`);
if (clv.length) {
  const vals = clv.map((c) => c.clvPP).sort((a, b) => a - b);
  const med = vals[Math.floor(vals.length / 2)];
  const pos = vals.filter((v) => v > 0).length;
  const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
  const near = clv.filter((c) => c.hoursBeforeStart <= 6);
  const nearPos = near.filter((c) => c.clvPP > 0).length;
  console.log(`CLV medio: ${fmt(mean)} pp · mediana ${fmt(med)} pp · mejor precio: ${pos}/${clv.length}`);
  console.log(`  a <=6 h del salto: ${near.length} picks · mejor precio: ${nearPos}/${near.length} · mediana ${fmt(near.length ? near.map((c) => c.clvPP).sort((a, b) => a - b)[Math.floor(near.length / 2)] : null)} pp`);
  console.log(`  rango: ${fmt(vals[0])} a ${fmt(vals[vals.length - 1])} pp`);
}
