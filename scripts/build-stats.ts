import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { closeDb, sql } from '../packages/db.js';

const [seasonRow] = await sql<{ season_id: string }[]>`
  select season_id from core.games where game_id like '002%' group by 1 order by 1 desc limit 1
`;
const season = seasonRow?.season_id ?? '2026-27';

// ---------------- datos por partido y equipo

const rows = await sql<
  {
    team_id: number; game_id: string; game_date: Date; pts: number; opp_pts: number;
    poss: number; opp_poss: number; is_home: boolean; home_score: number; away_score: number;
  }[]
>`
  with g as (
    select g.game_id, g.game_date, g.home_team_id, g.away_team_id, g.home_score, g.away_score
    from core.games g join core.v_games_valid v on v.game_id = g.game_id
    where g.state = 'final' and g.season_type = 'regular' and g.season_id = ${season}
  ),
  tb as (
    select b.team_id, b.game_id, b.pts, b.fga, b.fta, b.oreb, b.tov, g.game_date,
           g.home_team_id, g.away_team_id, g.home_score, g.away_score
    from core.team_box b join g on g.game_id = b.game_id
  )
  select a.team_id, a.game_id, a.game_date, a.pts, b.pts as opp_pts,
         (a.fga + 0.44*a.fta - coalesce(a.oreb,0) + a.tov)::float8 as poss,
         (b.fga + 0.44*b.fta - coalesce(b.oreb,0) + b.tov)::float8 as opp_poss,
         (a.team_id = a.home_team_id) as is_home, a.home_score, a.away_score
  from tb a join tb b on b.game_id = a.game_id and b.team_id <> a.team_id
  order by a.team_id, a.game_date
`;

const teamsMeta = await sql<{ team_id: number; abbr: string }[]>`
  select team_id, abbreviation as abbr from core.teams
`;
const abbrById = new Map(teamsMeta.map((t) => [t.team_id, t.abbr]));

type GameStat = { net: number; margin: number; poss: number };
const byTeam = new Map<number, GameStat[]>();
const leagueGames: { margin: number; home: boolean }[] = [];
for (const r of rows) {
  const net = (100 * r.pts) / r.poss - (100 * r.opp_pts) / r.opp_poss;
  const margin = r.is_home ? r.home_score - r.away_score : r.away_score - r.home_score;
  const arr = byTeam.get(r.team_id) ?? [];
  arr.push({ net, margin, poss: r.poss });
  byTeam.set(r.team_id, arr);
  if (r.is_home) leagueGames.push({ margin: r.home_score - r.away_score, home: true });
}

// ---------------- utilidades

const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
const sd = (xs: number[]) => {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, xs.length - 1));
};
const skew = (xs: number[]) => {
  const m = mean(xs);
  const s = sd(xs);
  const n = xs.length;
  return (n / ((n - 1) * (n - 2))) * xs.reduce((acc, x) => acc + ((x - m) / s) ** 3, 0);
};
const kurtosis = (xs: number[]) => {
  const m = mean(xs);
  const s = sd(xs);
  const n = xs.length;
  const sum4 = xs.reduce((acc, x) => acc + (x - m) ** 4, 0);
  return (n * (n + 1) * sum4) / ((n - 1) * (n - 2) * (n - 3) * s ** 4) - (3 * (n - 1) ** 2) / ((n - 2) * (n - 3));
};

// normal estándar inversa (Acklam)
function invNorm(p: number): number {
  const A: [number, number, number, number, number, number] = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const B: [number, number, number, number, number] = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const C: [number, number, number, number, number, number] = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const D: [number, number, number, number] = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  if (p < pl) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((C[0] * q + C[1]) * q + C[2]) * q + C[3]) * q + C[4]) * q + C[5]) / ((((D[0] * q + D[1]) * q + D[2]) * q + D[3]) * q + 1);
  }
  if (p > 1 - pl) return -invNorm(1 - p);
  const q = p - 0.5;
  const r = q * q;
  return (((((A[0] * r + A[1]) * r + A[2]) * r + A[3]) * r + A[4]) * r + A[5]) * q / (((((B[0] * r + B[1]) * r + B[2]) * r + B[3]) * r + B[4]) * r + 1);
}
const normalCdf = (z: number) => 0.5 * (1 + erf(z / Math.SQRT2));
function erf(x: number): number {
  const s = Math.sign(x);
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return s * y;
}

// PRNG determinista (mulberry32) para que el build sea reproducible
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function bootstrapMean(xs: number[], B = 2000, seed = 42) {
  const rand = rng(seed);
  const means: number[] = [];
  const n = xs.length;
  for (let b = 0; b < B; b++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += xs[(rand() * n) | 0]!;
    means.push(s / n);
  }
  means.sort((x, y) => x - y);
  return {
    lo: means[Math.floor(0.025 * B)]!,
    hi: means[Math.floor(0.975 * B)]!,
    se: sd(means),
  };
}

// ---------------- equipos: media, CI bootstrap, shrinkage empírico

const leagueMeanNet = mean([...byTeam.values()].flatMap((g) => g.map((x) => x.net)));
const teamStats = [...byTeam].map(([id, games]) => {
  const nets = games.map((g) => g.net);
  const m = mean(nets);
  const ci = bootstrapMean(nets, 1500, id);
  return { id, abbr: abbrById.get(id) ?? '?', n: nets.length, net: +m.toFixed(2), se: +ci.se.toFixed(3), lo: +ci.lo.toFixed(2), hi: +ci.hi.toFixed(2), shrunk: 0 };
});

// k de shrinkage: varianza intra-equipo media / varianza entre equipos
const withinVar = mean(teamStats.map((t) => (t.se * Math.sqrt(t.n)) ** 2));
const betweenVar = Math.max(0.01, sd(teamStats.map((t) => t.net)) ** 2 - mean(teamStats.map((t) => (t.se ** 2) / 1)));
const kShrink = withinVar / Math.max(0.01, betweenVar);
for (const t of teamStats) {
  t.shrunk = +((t.n * t.net + kShrink * leagueMeanNet) / (t.n + kShrink)).toFixed(2);
}

// ---------------- normalidad de los márgenes

const margins = leagueGames.map((g) => g.margin);
const nMarg = margins.length;
const mMean = mean(margins);
const mSd = sd(margins);
const mSkew = skew(margins);
const mKurt = kurtosis(margins);
const jb = (nMarg / 6) * (mSkew ** 2 + ((mKurt - 3) ** 2) / 4);
const jbP = Math.exp(-jb / 2); // chi2 con 2 gl
const sorted = [...margins].sort((a, b) => a - b);
const qq = sorted.map((v, i) => ({
  t: +invNorm((i + 0.5) / nMarg).toFixed(3),
  s: +v.toFixed(1),
})).filter((_, i) => i % Math.max(1, Math.floor(nMarg / 60)) === 0);

// ---------------- ventaja de cancha: t-test y test de signos

const homeMargins = margins;
const tStat = mMean / (mSd / Math.sqrt(nMarg));
const tP = 2 * (1 - normalCdf(Math.abs(tStat)));
const positives = homeMargins.filter((x) => x > 0).length;
const signP = (() => {
  const n = homeMargins.length;
  const k = Math.max(positives, n - positives);
  let sum = 0;
  for (let i = k; i <= n; i++) sum += comb(n, i) * 0.5 ** n;
  return Math.min(1, 2 * sum);
})();
function comb(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}
const homeCi = bootstrapMean(homeMargins, 2000, 7);

// ---------------- regresión win% ~ net

const winPct = new Map<number, number>();
for (const [id, games] of byTeam) winPct.set(id, games.filter((g) => g.margin > 0).length / games.length);
const xs = teamStats.map((t) => t.net);
const ys = teamStats.map((t) => winPct.get(t.id) ?? 0);
const xm = mean(xs);
const ym = mean(ys);
const cov = xs.reduce((s, x, i) => s + (x - xm) * (ys[i]! - ym), 0);
const vax = xs.reduce((s, x) => s + (x - xm) ** 2, 0);
const slope = cov / vax;
const intercept = ym - slope * xm;
const ssRes = xs.reduce((s, x, i) => s + (ys[i]! - (intercept + slope * x)) ** 2, 0);
const ssTot = ys.reduce((s, y) => s + (y - ym) ** 2, 0);
const r2 = 1 - ssRes / ssTot;
const slopeCi = (() => {
  const rand = rng(99);
  const out: number[] = [];
  for (let b = 0; b < 1500; b++) {
    const idx = xs.map(() => (rand() * xs.length) | 0);
    const bx = idx.map((i) => xs[i]!);
    const by = idx.map((i) => ys[i]!);
    const mx = mean(bx);
    const my = mean(by);
    const c = bx.reduce((s, x, i) => s + (x - mx) * (by[i]! - my), 0);
    const v = bx.reduce((s, x) => s + (x - mx) ** 2, 0);
    out.push(c / v);
  }
  out.sort((a, b) => a - b);
  return [out[Math.floor(0.025 * out.length)]!, out[Math.floor(0.975 * out.length)]!];
})();

// ---------------- modelo: Brier con bootstrap de bloques y permutación

const allGames = await sql<
  { game_id: string; game_date: Date; home_team_id: number; away_team_id: number; home_score: number; away_score: number }[]
>`
  select g.game_id, g.game_date, g.home_team_id, g.away_team_id, g.home_score, g.away_score
  from core.games g join core.v_games_valid v on v.game_id = g.game_id
  where g.state = 'final' and g.season_type = 'regular' and g.season_id = ${season}
  order by g.game_date
`;

const R = new Map<number, number>();
for (const t of teamsMeta) R.set(t.team_id, 1500);
const HOME = 100;
const K = 20;
const r = (id: number) => R.get(id) ?? 1500;
const expWin = (d: number) => 1 / (1 + 10 ** (-d / 400));
const samples: { p: number; y: number; week: number; margin: number; eloDiff: number }[] = [];
for (const g of allGames) {
  const diff = r(g.home_team_id) + HOME - r(g.away_team_id);
  const margin = g.home_score - g.away_score;
  samples.push({ p: 0, y: margin > 0 ? 1 : 0, week: Math.floor(g.game_date.getTime() / (7 * 864e5)), margin, eloDiff: diff });
  const elo = expWin(diff);
  const mov = ((Math.abs(margin) + 3) ** 0.8) / (7.5 + 0.006 * diff);
  const s = margin > 0 ? 1 : 0;
  R.set(g.home_team_id, r(g.home_team_id) + K * mov * (s - elo));
  R.set(g.away_team_id, r(g.away_team_id) - K * mov * (s - elo));
}

// misma conversión Elo→probabilidad que usa el dashboard (regresión margen ~ eloDiff)
const mxE = mean(samples.map((s) => s.eloDiff));
const myE = mean(samples.map((s) => s.margin));
const covE = samples.reduce((s, e) => s + (e.eloDiff - mxE) * (e.margin - myE), 0);
const vaxE = samples.reduce((s, e) => s + (e.eloDiff - mxE) ** 2, 0);
const eloB = covE / vaxE;
const eloA = myE - eloB * mxE;
for (const s of samples) {
  s.p = 1 / (1 + Math.exp(-1.7 * (eloA + eloB * s.eloDiff) / 12.2));
}

const brier = (arr: { p: number; y: number }[]) => mean(arr.map((s) => (s.p - s.y) ** 2));
const observed = brier(samples);
const weeks = [...new Set(samples.map((s) => s.week))];
const blockBoot = (() => {
  const rand = rng(2024);
  const out: number[] = [];
  for (let b = 0; b < 800; b++) {
    const pick: { p: number; y: number }[] = [];
    while (pick.length < samples.length) {
      const w = weeks[(rand() * weeks.length) | 0]!;
      pick.push(...samples.filter((s) => s.week === w));
    }
    out.push(brier(pick.slice(0, samples.length)));
  }
  out.sort((a, b) => a - b);
  return [out[Math.floor(0.025 * out.length)]!, out[Math.floor(0.975 * out.length)]!];
})();
const permP = (() => {
  const rand = rng(7);
  let better = 0;
  for (let b = 0; b < 1000; b++) {
    const shuffled = samples.map((s) => ({ p: s.p, y: rand() < 0.5 ? 1 : 0 }));
    if (brier(shuffled) <= observed) better++;
  }
  return better / 1000;
})();

// ---------------- pares: diferencia de net con error estándar

const pairs: Record<string, { d: number; se: number; p: number; q?: number }> = {};
for (const a of teamStats) {
  for (const b of teamStats) {
    if (a.id >= b.id) continue;
    const d = a.net - b.net;
    const se = Math.sqrt(a.se ** 2 + b.se ** 2);
    const p = 2 * (1 - normalCdf(Math.abs(d / se)));
    pairs[`${a.id}|${b.id}`] = { d: +d.toFixed(2), se: +se.toFixed(3), p: +p.toFixed(4) };
  }
}

// Benjamini-Hochberg sobre los 435 contrastes por pares: con 435 tests al 5 %
// se esperan ~22 falsos positivos. Sin corregir, "significativo" no significa nada.
const ordered = Object.entries(pairs).sort((a, b) => a[1].p - b[1].p);
const mTests = ordered.length;
let prevQ = 1;
for (let i = mTests - 1; i >= 0; i--) {
  const [, pair] = ordered[i]!;
  const q = Math.min(prevQ, (pair.p * mTests) / (i + 1));
  pair.q = +q.toFixed(4);
  prevQ = q;
}

const out = {
  generated_at: new Date().toISOString(),
  season,
  n_games: allGames.length,
  methods: {
    unit: 'net rating por partido (100·PTS/Poss − 100·PTS_op/Poss_op)',
    ci: 'bootstrap percentil, 1.500–2.000 réplicas, semilla fija',
    normality: 'Jarque-Bera (skew + kurtosis), chi² con 2 gl',
    home: 't de una muestra sobre el margen local + test de signos (bilateral exacto)',
    regression: 'MCO win% ~ net, pendiente con IC bootstrap',
    model: 'Brier walk-forward, IC por bootstrap de bloques semanales, p por permutación de resultados',
    shrinkage: 'empírico: (n·net + k·media_liga)/(n+k)',
    k_shrink: +kShrink.toFixed(2),
  },
  league: {
    n: nMarg,
    mean_margin: +mMean.toFixed(2),
    sd_margin: +mSd.toFixed(2),
    skew: +mSkew.toFixed(3),
    kurtosis: +mKurt.toFixed(3),
    jb: +jb.toFixed(2),
    jb_p: +jbP.toFixed(4),
    qq,
    histogram: (() => {
      const lo = Math.floor((Math.min(...margins) - 1) / 5) * 5;
      const hi = Math.ceil((Math.max(...margins) + 1) / 5) * 5;
      const bins: { from: number; n: number }[] = [];
      for (let b = lo; b < hi; b += 5) bins.push({ from: b, n: margins.filter((m) => m >= b && m < b + 5).length });
      return bins;
    })(),
  },
  home_advantage: {
    mean: +mMean.toFixed(2),
    lo: +homeCi.lo.toFixed(2),
    hi: +homeCi.hi.toFixed(2),
    t: +tStat.toFixed(2),
    p: +tP.toFixed(4),
    sign_p: +signP.toFixed(4),
    n: nMarg,
  },
  regression: {
    slope: +slope.toFixed(4),
    intercept: +intercept.toFixed(4),
    r2: +r2.toFixed(3),
    slope_lo: +slopeCi[0]!.toFixed(4),
    slope_hi: +slopeCi[1]!.toFixed(4),
    points: teamStats.map((t, i) => ({ abbr: t.abbr, x: t.net, y: +(ys[i]! * 100).toFixed(1) })),
  },
  model: {
    brier: +observed.toFixed(4),
    lo: +blockBoot[0]!.toFixed(4),
    hi: +blockBoot[1]!.toFixed(4),
    perm_p: +permP.toFixed(3),
    n: samples.length,
  },
  teams: teamStats.sort((a, b) => b.net - a.net),
  pairs,
};

await writeFile(join(process.cwd(), 'site', 'data', 'stats.json'), `${JSON.stringify(out)}\n`, 'utf8');
console.log(
  `stats.json: ${teamStats.length} equipos · JB p=${jbP.toFixed(3)} · ventaja local ${mMean.toFixed(2)} [${homeCi.lo.toFixed(1)}, ${homeCi.hi.toFixed(1)}] · Brier ${observed.toFixed(3)} [${blockBoot[0]!.toFixed(3)}, ${blockBoot[1]!.toFixed(3)}] · perm p=${permP}`,
);
await closeDb();
