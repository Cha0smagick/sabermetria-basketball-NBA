// Backtest walk-forward del baseline (Elo + eficiencia) sobre los partidos jugados.
// Sin fuga: cada partido se predice con ratings de los partidos ANTERIORES, y los
// coeficientes a,b se reajustan solo con lo ya jugado.
// Uso: node scripts/backtest.mjs [partidos.json]
//   sin argumento: temporada actual (site/data/games.json), con eficiencia
//   con argumento: otra temporada (p. ej. storage/history/games-2024.json), solo Elo
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const load = async (f) => JSON.parse(await readFile(join(here, '..', 'site', 'data', f), 'utf8'));

const sourceArg = process.argv[2];
const all = sourceArg ? JSON.parse(await readFile(sourceArg, 'utf8')) : await load('games.json');
const model = await load('model.json');
const current = (await load('games.json'))
  .filter((g) => String(g.id).startsWith('002') && g.box?.length === 2)
  .sort((a, b) => a.date.localeCompare(b.date));
const games = sourceArg
  ? all
      .filter((g) => g.home?.score != null && g.away?.score != null)
      .sort((a, b) => a.date.localeCompare(b.date))
  : current;

const HOME = 100;
const K = 20;
const DEFAULTS = { a: model.elo.a, b: model.elo.b }; // ajustados sobre la temporada entera: referencia con fuga
const SIGMA = 12.2;

const sigmoid = (m, sigma) => 1 / (1 + Math.exp((-1.7 * m) / sigma));
const expected = (diff) => 1 / (1 + 10 ** (-diff / 400));

function fitOls(samples) {
  const n = samples.length;
  if (n < 80) return DEFAULTS;
  const mx = samples.reduce((s, e) => s + e.x, 0) / n;
  const my = samples.reduce((s, e) => s + e.y, 0) / n;
  let cov = 0;
  let vax = 0;
  for (const e of samples) {
    cov += (e.x - mx) * (e.y - my);
    vax += (e.x - mx) ** 2;
  }
  const b = vax ? cov / vax : DEFAULTS.b;
  return { a: my - b * mx, b };
}

// una pasada completa del campeonato; devuelve predicciones fuera de muestra
function walkForward(opts, list = games) {
  const { wEl, sigma = SIGMA, shrink = 0, restK = 0, warmup = 5, coefMode = 'walk', kMode = 'fixed', sigmaMode = 'fixed', coefOverride = null, seasonRegress = 0 } = opts;
  const R = new Map();
  const st = new Map();
  const last = new Map();
  const samples = [];
  const log = []; // {m: margen del modelo, y}
  const res = []; // residuo: margen real - margen del modelo
  const out = [];
  let lastSigma = sigma;
  let prevSeason = null;
  const KGRID = [];
  for (let k = 0.04; k <= 0.2401; k += 0.005) KGRID.push(k);

  const fittedK = () => {
    if (kMode === 'fixed') return 1.7 / sigma;
    if (log.length < 80) return 1.7 / sigma;
    let bestK = 1.7 / sigma;
    let bestLL = Infinity;
    for (const k of KGRID) {
      let ll = 0;
      for (const e of log) {
        const pk = 1 / (1 + Math.exp(-k * e.m));
        ll += -(e.y ? Math.log(pk) : Math.log(1 - pk));
      }
      if (ll < bestLL) {
        bestLL = ll;
        bestK = k;
      }
    }
    return bestK;
  };

  for (const g of list) {
    const season = String(g.id).slice(0, 3);
    if (season !== prevSeason) {
      if (prevSeason && seasonRegress) {
        for (const [id, v] of R) R.set(id, 1500 + (v - 1500) * (1 - seasonRegress));
      }
      prevSeason = season;
    }
    const hid = g.home.id;
    const aid = g.away.id;
    const h = st.get(hid);
    const a = st.get(aid);
    const days = (x) => (last.has(x) ? (new Date(g.date) - new Date(last.get(x))) / 86400e3 : 7);

    const suitable = h && a && h.gp >= warmup && a.gp >= warmup;
    const eloDiff = (R.get(hid) ?? 1500) + HOME - (R.get(aid) ?? 1500);
    const coef = coefOverride ?? (coefMode === 'walk' ? fitOls(samples) : DEFAULTS);
    const eloMargin = coef.a + coef.b * eloDiff;
    const net = (x) => (100 * x.pts) / x.poss - (100 * x.oppPts) / x.oppPoss;
    const pace = suitable ? (h.poss / h.gp + a.poss / a.gp) / 2 : 100;
    const shrinkF = (x) => x.gp / (x.gp + shrink);
    const eff = suitable ? ((net(h) * shrinkF(h) - net(a) * shrinkF(a)) * pace) / 100 : 0;
    const rest = suitable && restK ? restK * Math.max(-5, Math.min(5, days(hid) - days(aid))) : 0;
    const w = suitable ? wEl : 1; // sin muestra previa, solo Elo
    const margin = w * eloMargin + (1 - w) * eff + rest;
    const sigmaUsed = (() => {
      if (sigmaMode !== 'walk' || res.length < 30) return sigma;
      const mean = res.reduce((s, x) => s + x, 0) / res.length;
      const varr = res.reduce((s, x) => s + (x - mean) ** 2, 0) / (res.length - 1);
      return Math.max(8, Math.min(20, Math.sqrt(varr)));
    })();
    lastSigma = sigmaUsed;
    const p = Math.max(0.03, Math.min(0.97, 1 / (1 + Math.exp((-1.702 * margin) / sigmaUsed))));
    out.push({ p, y: g.home.score > g.away.score ? 1 : 0, margin, sigma: sigmaUsed, id: g.id, date: g.date, h: g.home.abbr, a: g.away.abbr, hs: g.home.score, as: g.away.score });
    log.push({ m: margin, y: g.home.score > g.away.score ? 1 : 0 });
    res.push(g.home.score - g.away.score - margin);

    // actualizaciones después de predecir
    const real = g.home.score - g.away.score;
    const elo = expected(eloDiff);
    const mov = ((Math.abs(real) + 3) ** 0.8) / (7.5 + 0.006 * eloDiff);
    const s = real > 0 ? 1 : 0;
    R.set(hid, (R.get(hid) ?? 1500) + K * mov * (s - elo));
    R.set(aid, (R.get(aid) ?? 1500) - K * mov * (s - elo));
    samples.push({ x: eloDiff, y: real });

    if (g.box?.length === 2) {
      for (const [me, you] of [
        [g.home, g.away],
        [g.away, g.home],
      ]) {
        const cur = st.get(me.id) ?? { gp: 0, pts: 0, poss: 0, oppPts: 0, oppPoss: 0 };
        const B = g.box.find((b) => b.team === me.id);
        const O = g.box.find((b) => b.team === you.id);
        if (!B || !O) continue;
        const poss = B.fga + 0.44 * B.fta - B.oreb + B.tov;
        const oppPoss = O.fga + 0.44 * O.fta - O.oreb + O.tov;
        cur.gp += 1;
        cur.pts += B.pts;
        cur.poss += Math.max(1, poss);
        cur.oppPts += O.pts;
        cur.oppPoss += Math.max(1, oppPoss);
        st.set(me.id, cur);
      }
    }
    last.set(hid, g.date);
    last.set(aid, g.date);
  }
  return out;
}

const metrics = (rows) => {
  const n = rows.length;
  let brier = 0;
  let ll = 0;
  let acc = 0;
  for (const r of rows) {
    brier += (r.p - r.y) ** 2;
    ll += -(r.y ? Math.log(r.p) : Math.log(1 - r.p));
    if ((r.p > 0.5 ? 1 : 0) === r.y) acc++;
  }
  const bins = Array.from({ length: 5 }, () => ({ n: 0, sp: 0, sy: 0 }));
  for (const r of rows) {
    const k = Math.min(4, Math.floor(r.p / 0.2));
    const b = bins[k];
    b.n++;
    b.sp += r.p;
    b.sy += r.y;
  }
  const conf = (t) => {
    const sel = rows.filter((r) => Math.max(r.p, 1 - r.p) >= t);
    return { n: sel.length, hit: sel.length ? sel.filter((r) => (r.p > 0.5 ? 1 : 0) === r.y).length / sel.length : null };
  };
  return {
    n,
    brier: brier / n,
    logloss: ll / n,
    acc: acc / n,
    bins: bins.filter((b) => b.n),
    c60: conf(0.6),
    c70: conf(0.7),
    c80: conf(0.8),
  };
};

const fmt = (v, d = 4) => (v == null ? '—' : v.toFixed(d));

export { walkForward, metrics, fitOls, expected, HOME, K };

// El informe solo corre cuando se ejecuta este archivo, no cuando lo importa verify.mjs.
const isMain = Boolean(process.argv[1]) && fileURLToPath(import.meta.url) === process.argv[1];
if (!isMain) {
  // nada: módulo importado
} else {
const rows = [];

const variants = sourceArg
  ? [
      { name: 'solo Elo, a,b con fuga', opts: { wEl: 1, coefMode: 'site' } },
      { name: 'solo Elo, a,b walk-forward', opts: { wEl: 1 } },
      { name: 'solo Elo + sigma por residuos', opts: { wEl: 1, sigmaMode: 'walk' } },
    ]
  : [
      { name: 'sitio actual (a,b con fuga)', opts: { wEl: 0.5, coefMode: 'site' } },
      { name: 'blend 50/50 walk', opts: { wEl: 0.5 } },
      { name: 'blend 50/50 + k ajustado', opts: { wEl: 0.5, kMode: 'walk' } },
      { name: 'blend 50/50 + k ajustado + shrink 10', opts: { wEl: 0.5, kMode: 'walk', shrink: 10 } },
      { name: 'blend 70/30 + k ajustado', opts: { wEl: 0.7, kMode: 'walk' } },
      { name: 'solo Elo + k ajustado', opts: { wEl: 1, kMode: 'walk' } },
      { name: 'solo eficiencia + k ajustado', opts: { wEl: 0, kMode: 'walk' } },
      { name: 'blend 50/50 + k ajustado + descanso', opts: { wEl: 0.5, kMode: 'walk', restK: 0.4 } },
      { name: 'sitio actual, sin warmup (310)', opts: { wEl: 0.5, coefMode: 'site', warmup: 0 } },
      { name: 'blend 50/50 + k, sin warmup (310)', opts: { wEl: 0.5, kMode: 'walk', warmup: 0 } },
      { name: 'blend 50/50 + sigma por residuos', opts: { wEl: 0.5, sigmaMode: 'walk' } },
      { name: 'blend 50/50 + sigma residuos + shrink', opts: { wEl: 0.5, sigmaMode: 'walk', shrink: 10 } },
      { name: 'nuevo, sin warmup (310)', opts: { wEl: 0.5, sigmaMode: 'walk', shrink: 10, warmup: 0 } },
      { name: 'solo Elo + sigma por residuos', opts: { wEl: 1, sigmaMode: 'walk' } },
    ];

let best = null;
let baseRows = null;
for (const v of variants) {
  const preds = walkForward(v.opts);
  const m = metrics(preds);
  if (!baseRows) baseRows = preds;
  rows.push({ v: v.name, ...m });
  if (!best || m.logloss < best.m.logloss) best = { v: v.name, m, preds };
}

const homeRate = baseRows.filter((r) => r.y === 1).length / baseRows.length;
console.log(`Fuente: ${sourceArg ?? 'site/data/games.json'} · ${games.length} partidos`);
console.log(`Partidos predichos fuera de muestra: ${baseRows.length}`);
console.log(`Victoria local en la muestra: ${fmt(homeRate, 3)}\n`);
console.log('| variante | log loss | Brier | acierto | >=60%: n/acierto | >=70%: n/acierto | >=80%: n/acierto |');
console.log('|---|---|---|---|---|---|---|');
for (const r of rows) {
  console.log(
    `| ${r.v} | ${fmt(r.logloss)} | ${fmt(r.brier)} | ${fmt(r.acc)} | ${r.c60.n}/${fmt(r.c60.hit, 3)} | ${r.c70.n}/${fmt(r.c70.hit, 3)} | ${r.c80.n}/${fmt(r.c80.hit, 3)} |`,
  );
}
console.log('\nMejor por log loss:', best.v);
console.log(`Calibración del mejor modelo (previsto → real):`);
for (const b of best.m.bins) console.log(`  ${fmt(b.sp / b.n, 3)} → ${fmt(b.sy / b.n, 3)} (n=${b.n})`);
console.log(
  `\nReferencias: Brier de "siempre 50%" = 0.2500 · Brier de "siempre local" = ${fmt(homeRate * (1 - homeRate), 4)} · acierto de "siempre local" = ${fmt(homeRate, 4)}`,
);
console.log(`Intervalo aproximado del acierto con n=${baseRows.length}: ±${fmt((1.96 * Math.sqrt(0.25 / baseRows.length)) * 100, 1)} pp`);
console.log(`σ final estimado por el modelo nuevo: ${fmt(best.preds.at(-1)?.sigma ?? null, 2)} puntos de margen`);

// --- Transferencia entre temporadas: ajustar en una, predecir otra sin reajustar
if (sourceArg) {
  const R2 = new Map();
  const smp = [];
  for (const g of games) {
    const diff = (R2.get(g.home.id) ?? 1500) + HOME - (R2.get(g.away.id) ?? 1500);
    const real = g.home.score - g.away.score;
    const elo = expected(diff);
    const mov = ((Math.abs(real) + 3) ** 0.8) / (7.5 + 0.006 * diff);
    const s = real > 0 ? 1 : 0;
    R2.set(g.home.id, (R2.get(g.home.id) ?? 1500) + K * mov * (s - elo));
    R2.set(g.away.id, (R2.get(g.away.id) ?? 1500) - K * mov * (s - elo));
    smp.push({ x: diff, y: real });
  }
  const coef = fitOls(smp);
  const cross = metrics(walkForward({ wEl: 1, sigmaMode: 'walk', coefOverride: coef }, current));
  const inSeason = metrics(walkForward({ wEl: 1, sigmaMode: 'walk' }, current));
  console.log('\n--- Transferencia entre temporadas (Elo solo) ---');
  console.log(`Coeficientes ajustados en esta temporada: a=${coef.a.toFixed(3)} · b=${coef.b.toFixed(4)}`);
  console.log(`2026-27 con esos coeficientes: log loss ${fmt(cross.logloss)} · Brier ${fmt(cross.brier)} · acierto ${fmt(cross.acc)} (n=${cross.n})`);
  console.log(`2026-27 reajustando dentro:    log loss ${fmt(inSeason.logloss)} · Brier ${fmt(inSeason.brier)} · acierto ${fmt(inSeason.acc)} (n=${inSeason.n})`);

  // --- ¿Sirve arrastrar el Elo de temporadas anteriores?
  const tryLoad = async (p) => {
    try {
      return JSON.parse(await readFile(join(here, '..', p), 'utf8'));
    } catch {
      return null;
    }
  };
  const h24 = await tryLoad('storage/history/games-2024.json');
  const h25 = await tryLoad('storage/history/games-2025.json');
  if (h24 && h25) {
    const chain = [...h24, ...h25, ...current].sort((a, b) => a.date.localeCompare(b.date));
    const isCurrent = (p) => String(p.id).startsWith('002');
    console.log('\n--- Cadena 2024-25 → 2025-26 → 2026-27 (Elo solo, se evalúa solo 2026-27) ---');
    for (const reg of [0, 1 / 3, 0.5, 1]) {
      const all = walkForward({ wEl: 1, sigmaMode: 'walk', seasonRegress: reg }, chain).filter(isCurrent);
      const m = metrics(all);
      console.log(`regresión entre temporadas ${reg.toFixed(2)}: log loss ${fmt(m.logloss)} · Brier ${fmt(m.brier)} · acierto ${fmt(m.acc)}`);
    }
  }
}
}
