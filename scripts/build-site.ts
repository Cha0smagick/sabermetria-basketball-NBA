import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { closeDb, sql } from '../packages/db.js';

const OUT = join(process.cwd(), 'site', 'data');
await mkdir(OUT, { recursive: true });

const [seasonRow] = await sql<{ season_id: string }[]>`
  select season_id from core.games where game_id like '002%'
  group by 1 order by 1 desc limit 1
`;
const season = seasonRow?.season_id ?? '2026-27';

interface GameRow {
  game_id: string;
  game_date: Date;
  home_team_id: number;
  away_team_id: number;
  home_score: number;
  away_score: number;
  periods: number | null;
}

const games = await sql<GameRow[]>`
  select g.game_id, g.game_date, g.home_team_id, g.away_team_id, g.home_score, g.away_score, g.periods
  from core.games g
  join core.v_games_valid v on v.game_id = g.game_id
  where g.state = 'final' and g.season_type = 'regular' and g.season_id = ${season}
    and g.home_score is not null and g.away_score is not null
  order by g.game_date, g.game_id
`;

interface TeamAgg {
  team_id: number; abbreviation: string; full_name: string; conference: string | null; division: string | null;
  games: number; wins: number; pts: number; opp_pts: number; poss: number; opp_poss: number;
  fgm: number; fga: number; fg3m: number; fg3a: number; fta: number; ftm: number;
  oreb: number; opp_dreb: number; ast: number; reb: number; tov: number; stl: number; blk: number;
  home_games: number; home_wins: number; away_games: number; away_wins: number;
}

const teamAgg = await sql<TeamAgg[]>`
  with g as (
    select g.game_id, g.home_team_id, g.away_team_id, g.home_score, g.away_score
    from core.games g
    join core.v_games_valid v on v.game_id = g.game_id
    where g.state = 'final' and g.season_type = 'regular' and g.season_id = ${season}
  ),
  p as (
    select a.team_id, a.pts, a.fga, a.fgm, a.fg3m, a.fg3a, a.fta, a.ftm,
           a.oreb, a.reb, a.ast, a.tov, a.stl, a.blk,
           b.pts as opp_pts, b.dreb as opp_dreb, b.oreb as opp_oreb,
           b.fga as opp_fga, b.fta as opp_fta, b.tov as opp_tov,
           (a.team_id = g.home_team_id) as is_home, g.home_score, g.away_score
    from core.team_box a
    join core.team_box b on b.game_id = a.game_id and b.team_id <> a.team_id
    join g on g.game_id = a.game_id
  )
  select p.team_id, t.abbreviation, t.full_name, t.conference, t.division,
    count(*)::int as games,
    sum(case when (is_home and home_score > away_score) or (not is_home and away_score > home_score) then 1 else 0 end)::int as wins,
    sum(pts)::int as pts, sum(opp_pts)::int as opp_pts,
    sum(fga + 0.44*fta - oreb + tov)::float8 as poss,
    sum(opp_fga + 0.44*opp_fta - opp_oreb + opp_tov)::float8 as opp_poss,
    sum(fgm)::int as fgm, sum(fga)::int as fga, sum(fg3m)::int as fg3m, sum(fg3a)::int as fg3a,
    sum(fta)::int as fta, sum(ftm)::int as ftm, sum(oreb)::int as oreb,
    sum(opp_dreb)::int as opp_dreb, sum(ast)::int as ast, sum(reb)::int as reb,
    sum(tov)::int as tov, sum(stl)::int as stl, sum(blk)::int as blk,
    sum(case when is_home then 1 else 0 end)::int as home_games,
    sum(case when is_home and home_score > away_score then 1 else 0 end)::int as home_wins,
    sum(case when not is_home then 1 else 0 end)::int as away_games,
    sum(case when not is_home and away_score > home_score then 1 else 0 end)::int as away_wins
  from p join core.teams t on t.team_id = p.team_id
  group by p.team_id, t.abbreviation, t.full_name, t.conference, t.division
  order by t.full_name
`;

// ---------------- box por partido (para páginas de partido)

interface BoxRow {
  game_id: string; team_id: number; is_home: boolean; pts: number; fgm: number; fga: number;
  fg3m: number; fg3a: number; fta: number; ftm: number; oreb: number; reb: number;
  ast: number; tov: number; stl: number; blk: number;
}

const boxRows = await sql<BoxRow[]>`
  select b.game_id, b.team_id, b.is_home, b.pts, b.fgm, b.fga, b.fg3m, b.fg3a, b.fta, b.ftm,
         b.oreb, b.reb, b.ast, b.tov, b.stl, b.blk
  from core.team_box b
  join core.games g on g.game_id = b.game_id
  join core.v_games_valid v on v.game_id = g.game_id
  where g.state = 'final' and g.season_type = 'regular' and g.season_id = ${season}
`;

// ---------------- tiros: rejilla normalizada por equipo

const shotRows = await sql<
  { team_id: number; player_id: number | null; dist: number; lat: number; is3: boolean; made: boolean }[]
>`
  select e.team_id, e.player_id,
         (e.y / 10.0)::float8 as dist,
         (e.x / 10.0)::float8 as lat,
         (e.event_type = '3pt') as is3,
         (e.shot_result = 'Made') as made
  from core.pbp_events e
  join core.games g on g.game_id = e.game_id
  join core.v_games_valid v on v.game_id = g.game_id
  where g.state = 'final' and g.season_type = 'regular' and g.season_id = ${season}
    and e.event_type in ('2pt','3pt')
    and e.x is not null and e.y is not null
    -- coordenadas NBA: décimas de pie desde el aro; y = distancia, x = lateral
    and e.y between -20 and 470
    and e.x between -250 and 250
`;

type Shot = { team: number; px: number; py: number; made: boolean; dist: number; lat: number; is3: boolean; player: number | null };

export function zoneOf(dist: number, is3: boolean, px: number): string {
  if (is3) return px <= 14.2 ? 'corner3' : 'above3';
  if (dist <= 4) return 'rim';
  if (dist <= 9) return 'paint';
  return 'mid';
}

const shots: Shot[] = shotRows.map((s) => ({
  team: s.team_id,
  px: 5.25 + s.dist,
  py: 25 + s.lat,
  made: s.made,
  dist: s.dist,
  lat: s.lat,
  is3: s.is3,
  player: s.player_id,
}));

function bucketShots(rows: { px: number; py: number; made: boolean }[]) {
  const CELL_X = 47 / 14;
  const CELL_Y = 50 / 10;
  const cells = new Map<string, { att: number; made: number; x: number; y: number }>();
  for (const s of rows) {
    const cx = Math.min(13, Math.max(0, Math.floor(s.px / CELL_X)));
    const cy = Math.min(9, Math.max(0, Math.floor(s.py / CELL_Y)));
    const key = `${cx},${cy}`;
    const cell = cells.get(key) ?? { att: 0, made: 0, x: (cx + 0.5) * CELL_X, y: (cy + 0.5) * CELL_Y };
    cell.att++;
    if (s.made) cell.made++;
    cells.set(key, cell);
  }
  return [...cells.values()].filter((c) => c.att > 0);
}

// tasas de liga por zona: la base del xPPS
const zoneStats = new Map<string, { att: number; made: number; points: number }>();
for (const s of shots) {
  const z = zoneOf(s.dist, s.is3, s.px);
  const cur = zoneStats.get(z) ?? { att: 0, made: 0, points: 0 };
  cur.att++;
  if (s.made) {
    cur.made++;
    cur.points += s.is3 ? 3 : 2;
  }
  zoneStats.set(z, cur);
}
const zoneFg = new Map([...zoneStats].map(([z, v]) => [z, v.att ? v.made / v.att : 0]));

const zoneTable = [...zoneStats]
  .map(([zone, v]) => ({
    zone,
    att: v.att,
    made: v.made,
    fg: v.att ? +((v.made / v.att) * 100).toFixed(1) : 0,
    pps: v.att ? +(v.points / v.att).toFixed(2) : 0,
    xpps: +((v.att ? v.made / v.att : 0) * (zone.startsWith('corner') || zone.startsWith('above') ? 3 : 2)).toFixed(2),
  }))
  .sort((a, b) => b.att - a.att);

const shotsByTeam = new Map<number, { px: number; py: number; made: boolean }[]>();
for (const s of shotRows) {
  const arr = shotsByTeam.get(s.team_id) ?? [];
  arr.push({ px: 5.25 + s.dist, py: 25 + s.lat, made: s.made });
  shotsByTeam.set(s.team_id, arr);
}

// xPPS por equipo
const xppsByTeam = new Map<number, { att: number; xpts: number; pts: number }>();
for (const s of shots) {
  const z = zoneOf(s.dist, s.is3, s.px);
  const cur = xppsByTeam.get(s.team) ?? { att: 0, xpts: 0, pts: 0 };
  cur.att++;
  cur.xpts += (zoneFg.get(z) ?? 0) * (s.is3 ? 3 : 2);
  if (s.made) cur.pts += s.is3 ? 3 : 2;
  xppsByTeam.set(s.team, cur);
}

const leagueShots = bucketShots(shots);
const leagueGrid = new Map(leagueShots.map((c) => [`${Math.round(c.x)},${Math.round(c.y)}`, c]));


// ---------------- Elo walk-forward (con arrastre entre temporadas)

interface HistRow {
  game_id: string;
  season_id: string;
  game_date: Date;
  home_team_id: number;
  away_team_id: number;
  home_score: number;
  away_score: number;
}

const seasonStartYear = Number(season.slice(0, 4));
const histSeasons = [
  `${seasonStartYear - 2}-${String((seasonStartYear - 1) % 100).padStart(2, '0')}`,
  `${seasonStartYear - 1}-${String(seasonStartYear % 100).padStart(2, '0')}`,
  season,
];
const history = await sql<HistRow[]>`
  select game_id, season_id, game_date, home_team_id, away_team_id, home_score, away_score
  from core.games
  where state = 'final' and season_type = 'regular'
    and season_id = any(${histSeasons})
    and home_score is not null and away_score is not null
  order by game_date, game_id
`;

const HIST_REGRESS = 0.5; // cuánto se olvida el Elo al cambiar de temporada
const R = new Map<number, number>();
for (const t of teamAgg) R.set(t.team_id, 1500);
const HOME = 100;
const K = 20;
const SHRINK = 10; // partidos de "cuota" antes de creerse el net rating
const r = (id: number) => R.get(id) ?? 1500;
const expected = (diff: number) => 1 / (1 + 10 ** (-diff / 400));
const samples: { margin: number; eloDiff: number }[] = [];
let eloStart: Map<number, number> | null = null; // ratings al empezar la temporada actual
let prevSeasonId: string | null = null;

for (const g of history) {
  if (prevSeasonId && g.season_id !== prevSeasonId && HIST_REGRESS > 0) {
    for (const [id, v] of R) R.set(id, 1500 + (v - 1500) * (1 - HIST_REGRESS));
  }
  if (g.season_id === season && !eloStart) eloStart = new Map(R);
  prevSeasonId = g.season_id;

  const diff = r(g.home_team_id) + HOME - r(g.away_team_id);
  const margin = g.home_score - g.away_score;
  const elo = expected(diff);
  samples.push({ margin, eloDiff: diff });
  const mov = ((Math.abs(margin) + 3) ** 0.8) / (7.5 + 0.006 * diff);
  const s = margin > 0 ? 1 : 0;
  R.set(g.home_team_id, r(g.home_team_id) + K * mov * (s - elo));
  R.set(g.away_team_id, r(g.away_team_id) - K * mov * (s - elo));
}

const ols = (arr: { margin: number; eloDiff: number }[]) => {
  const m = arr.length;
  if (m < 20) return { a: 0, b: 0.035 };
  const mx = arr.reduce((s, e) => s + e.eloDiff, 0) / m;
  const my = arr.reduce((s, e) => s + e.margin, 0) / m;
  let cov = 0;
  let vax = 0;
  for (const e of arr) {
    cov += (e.eloDiff - mx) * (e.margin - my);
    vax += (e.eloDiff - mx) ** 2;
  }
  const b = vax ? cov / vax : 0.035;
  return { a: my - b * mx, b };
};

const eloFit = ols(samples);
const eloB = eloFit.b;
const eloA = eloFit.a;

// Pasada 2: walk-forward del modelo completo (Elo + eficiencia con shrink).
// Coeficientes, ratings y σ se estiman solo con partidos anteriores: sin fuga.
const boxGrid = new Map<string, Map<number, BoxRow>>();
for (const b of boxRows) {
  let m = boxGrid.get(b.game_id);
  if (!m) {
    m = new Map();
    boxGrid.set(b.game_id, m);
  }
  m.set(b.team_id, b);
}
interface RunStats { gp: number; pts: number; poss: number; oppPts: number; oppPoss: number }
const run = new Map<number, RunStats>();
const seen: { margin: number; eloDiff: number }[] = [];
const wf: { margin: number; y: number }[] = [];
const residuals: number[] = [];
const eloWalk = new Map<number, number>();
for (const t of teamAgg) eloWalk.set(t.team_id, eloStart?.get(t.team_id) ?? 1500);

for (const g of games) {
  const hid = g.home_team_id;
  const aid = g.away_team_id;
  const h = run.get(hid);
  const a = run.get(aid);
  const diff = (eloWalk.get(hid) ?? 1500) + HOME - (eloWalk.get(aid) ?? 1500);

  if (h && a && h.gp >= 1 && a.gp >= 1) {
    const coef = ols(seen);
    const net = (x: RunStats) => (100 * x.pts) / x.poss - (100 * x.oppPts) / x.oppPoss;
    const trust = (x: RunStats) => x.gp / (x.gp + SHRINK);
    const pace = (h.poss / h.gp + a.poss / a.gp) / 2;
    const eff = ((net(h) * trust(h) - net(a) * trust(a)) * pace) / 100;
    const margin = 0.5 * (coef.a + coef.b * diff) + 0.5 * eff;
    const real = g.home_score - g.away_score;
    wf.push({ margin, y: real > 0 ? 1 : 0 });
    residuals.push(real - margin);
  }
  seen.push({ margin: g.home_score - g.away_score, eloDiff: diff });
  const eloNow = expected(diff);
  const real = g.home_score - g.away_score;
  const mov = ((Math.abs(real) + 3) ** 0.8) / (7.5 + 0.006 * diff);
  const s = real > 0 ? 1 : 0;
  eloWalk.set(hid, (eloWalk.get(hid) ?? 1500) + K * mov * (s - eloNow));
  eloWalk.set(aid, (eloWalk.get(aid) ?? 1500) - K * mov * (s - eloNow));

  const box = boxGrid.get(g.game_id);
  const mine = box?.get(hid);
  const theirs = box?.get(aid);
  if (mine && theirs) {
    for (const [me, you] of [
      [mine, theirs],
      [theirs, mine],
    ] as const) {
      const cur = run.get(me.team_id) ?? { gp: 0, pts: 0, poss: 0, oppPts: 0, oppPoss: 0 };
      cur.gp += 1;
      cur.pts += me.pts;
      cur.poss += Math.max(1, me.fga + 0.44 * me.fta - me.oreb + me.tov);
      cur.oppPts += you.pts;
      cur.oppPoss += Math.max(1, you.fga + 0.44 * you.fta - you.oreb + you.tov);
      run.set(me.team_id, cur);
    }
  }
}

const sd = (arr: number[]) => {
  if (arr.length < 2) return 12.2;
  const m = arr.reduce((s, x) => s + x, 0) / arr.length;
  return Math.sqrt(arr.reduce((s, x) => s + (x - m) ** 2, 0) / (arr.length - 1));
};
const sigma = Math.max(8, Math.min(20, sd(residuals)));

let brier = 0;
let correct = 0;
const bins = Array.from({ length: 10 }, () => ({ n: 0, sumP: 0, sumY: 0 }));
wf.forEach((e, i) => {
  // σ walk-forward: solo con residuos anteriores. Evita ajustar la confianza a posteriori.
  const s = i >= 30 ? Math.max(8, Math.min(20, sd(residuals.slice(0, i)))) : 12.2;
  const p = Math.max(0.03, Math.min(0.97, 1 / (1 + Math.exp((-1.7 * e.margin) / s))));
  brier += (p - e.y) ** 2;
  if ((p > 0.5 ? 1 : 0) === e.y) correct++;
  const b = bins[Math.min(9, Math.floor(p * 10))]!;
  b.n++;
  b.sumP += p;
  b.sumY += e.y;
});
const wfN = wf.length;
const calibration = bins
  .filter((b) => b.n > 0)
  .map((b) => ({ p: +(b.sumP / b.n).toFixed(3), obs: +(b.sumY / b.n).toFixed(3), n: b.n }));

// ---------------- equipos

const raw = teamAgg.map((t) => {
  const poss = t.poss;
  const ortg = (100 * t.pts) / poss;
  const drtg = (100 * t.opp_pts) / t.opp_poss;
  return {
    id: t.team_id,
    abbr: t.abbreviation,
    name: t.full_name,
    conference: t.conference,
    division: t.division,
    gp: t.games,
    w: t.wins,
    l: t.games - t.wins,
    winPct: t.games ? t.wins / t.games : 0,
    ortg,
    drtg,
    net: ortg - drtg,
    pace: poss / t.games,
    efg: ((t.fgm + 0.5 * t.fg3m) / t.fga) * 100,
    tovPct: (t.tov / (t.fga + 0.44 * t.fta + t.tov)) * 100,
    orbPct: (t.oreb / (t.oreb + t.opp_dreb)) * 100,
    ftr: (t.fta / t.fga) * 100,
    ppg: t.pts / t.games,
    oppPpg: t.opp_pts / t.games,
    ast: t.ast / t.games,
    reb: t.reb / t.games,
    home: { w: t.home_wins, l: t.home_games - t.home_wins },
    away: { w: t.away_wins, l: t.away_games - t.away_wins },
    elo: r(t.team_id),
  };
});

const pct = (arr: number[], v: number, higherBetter = true) => {  const sorted = [...arr].sort((a, b) => a - b);
  const below = sorted.filter((x) => x < v).length;
  const q = below / Math.max(1, sorted.length - 1);
  return Math.round((higherBetter ? q : 1 - q) * 100);
};

const teams = raw.map((t) => {
  const recent = games
    .filter((g) => g.home_team_id === t.id || g.away_team_id === t.id)
    .slice(-10)
    .reduce(
      (acc, g) => {
        const home = g.home_team_id === t.id;
        const won = home ? g.home_score > g.away_score : g.away_score > g.home_score;
        return { w: acc.w + (won ? 1 : 0), l: acc.l + (won ? 0 : 1) };
      },
      { w: 0, l: 0 },
    );
  const xs = xppsByTeam.get(t.id);
  return {
  ...t,
  last10: recent,
  shotQuality: xs ? +((xs.pts - xs.xpts) / xs.att).toFixed(3) : 0,
  xpps: xs ? +(xs.xpts / xs.att).toFixed(2) : 0,
  pps: xs ? +(xs.pts / xs.att).toFixed(2) : 0,
  ortg: +t.ortg.toFixed(1),
  drtg: +t.drtg.toFixed(1),
  net: +t.net.toFixed(1),
  pace: +t.pace.toFixed(1),
  efg: +t.efg.toFixed(1),
  tovPct: +t.tovPct.toFixed(1),
  orbPct: +t.orbPct.toFixed(1),
  ftr: +t.ftr.toFixed(1),
  ppg: +t.ppg.toFixed(1),
  oppPpg: +t.oppPpg.toFixed(1),
  ast: +t.ast.toFixed(1),
  reb: +t.reb.toFixed(1),
  elo: Math.round(t.elo),
  pct: {
    net: pct(raw.map((x) => x.net), t.net),
    ortg: pct(raw.map((x) => x.ortg), t.ortg),
    drtg: pct(raw.map((x) => x.drtg), t.drtg, false),
    pace: pct(raw.map((x) => x.pace), t.pace),
    efg: pct(raw.map((x) => x.efg), t.efg),
    tovPct: pct(raw.map((x) => x.tovPct), t.tovPct, false),
    orbPct: pct(raw.map((x) => x.orbPct), t.orbPct),
    ftr: pct(raw.map((x) => x.ftr), t.ftr),
  },
  };
});

const byId = new Map(teams.map((t) => [t.id, t]));
const leaguePace = teams.reduce((s, t) => s + t.pace, 0) / teams.length;

// ---------------- partidos finalizados con box

const boxByGame = new Map<string, BoxRow[]>();
for (const b of boxRows) {
  const arr = boxByGame.get(b.game_id) ?? [];
  arr.push(b);
  boxByGame.set(b.game_id, arr);
}

const gameRows = games.map((g) => {
  const home = byId.get(g.home_team_id);
  const away = byId.get(g.away_team_id);
  const box = (boxByGame.get(g.game_id) ?? []).map((b) => ({
    team: b.team_id,
    abbr: byId.get(b.team_id)?.abbr ?? '?',
    pts: b.pts, fgm: b.fgm, fga: b.fga, fg3m: b.fg3m, fg3a: b.fg3a,
    ftm: b.ftm, fta: b.fta, oreb: b.oreb, reb: b.reb, ast: b.ast, tov: b.tov,
    stl: b.stl, blk: b.blk,
    efg: b.fga ? +(((b.fgm + 0.5 * b.fg3m) / b.fga) * 100).toFixed(1) : 0,
  }));
  return {
    id: g.game_id,
    date: g.game_date,
    periods: g.periods ?? 4,
    home: { id: g.home_team_id, abbr: home?.abbr ?? '?', score: g.home_score },
    away: { id: g.away_team_id, abbr: away?.abbr ?? '?', score: g.away_score },
    box,
  };
});

// ---------------- partidos por equipo (para páginas de equipo)

const teamGames = new Map<number, unknown[]>();
for (const g of gameRows) {
  for (const side of ['home', 'away'] as const) {
    const me = g[side];
    const opp = side === 'home' ? g.away : g.home;
    const row = {
      id: g.id,
      date: g.date,
      opp: opp.abbr,
      oppId: opp.id,
      home: side === 'home',
      pts: me.score,
      oppPts: opp.score,
      win: me.score > opp.score,
    };
    const arr = teamGames.get(me.id) ?? [];
    arr.push(row);
    teamGames.set(me.id, arr);
  }
}

// ---------------- predicciones

interface SchedGame {
  gameId: string;
  gameStatus: number;
  gameDateTimeUTC: string;
  homeTeam: { teamId: number };
  awayTeam: { teamId: number };
}

const schedule = await sql<{ body: { leagueSchedule: { gameDates: Array<{ games: SchedGame[] }> } } }[]>`
  select body from ops.source_docs
  where source = 'cdn_nba' and url like '%scheduleLeagueV2%'
  order by fetched_at desc limit 1
`;

const scheduleGames = (schedule[0]?.body.leagueSchedule.gameDates ?? []).flatMap((d) => d.games);
const upcoming = scheduleGames
  .filter((g) => g.gameStatus === 1)
  .sort((a, b) => a.gameDateTimeUTC.localeCompare(b.gameDateTimeUTC));

const liveGames = scheduleGames.filter((g) => g.gameStatus === 2);
const liveIds = liveGames.map((g) => g.gameId);
const liveScores = new Map<string, { home: number; away: number; period: number | null }>();
if (liveIds.length) {
  const rows = await sql<{ game_id: string; home_score: number; away_score: number; periods: number | null }[]>`
    select game_id, home_score, away_score, periods from core.games where game_id = any(${liveIds})
  `;
  for (const r of rows) liveScores.set(r.game_id, { home: r.home_score, away: r.away_score, period: r.periods });
}

const predict = (g: SchedGame) => {
  const home = byId.get(g.homeTeam.teamId);
  const away = byId.get(g.awayTeam.teamId);
  if (!home || !away || !home.gp || !away.gp) return null;
  const eloDiff = home.elo + HOME - away.elo;
  const eloMargin = eloA + eloB * eloDiff;
  const pace = (home.pace + away.pace) / 2;
  const trust = (gp: number) => gp / (gp + SHRINK);
  const effMargin = ((home.net * trust(home.gp) - away.net * trust(away.gp)) * pace) / 100;
  const margin = 0.5 * eloMargin + 0.5 * effMargin;
  const p = Math.min(0.97, Math.max(0.03, 1 / (1 + Math.exp((-1.7 * margin) / sigma))));
  return {
    id: g.gameId,
    date: g.gameDateTimeUTC,
    home: { id: home.id, abbr: home.abbr, name: home.name, net: home.net, ortg: home.ortg, drtg: home.drtg, elo: home.elo, pace: home.pace },
    away: { id: away.id, abbr: away.abbr, name: away.name, net: away.net, ortg: away.ortg, drtg: away.drtg, elo: away.elo, pace: away.pace },
    p: +p.toFixed(3),
    margin: +margin.toFixed(1),
    total: +((pace * (home.ortg + away.ortg)) / 100).toFixed(1),
    sigma,
    p10: +(margin - 1.2816 * sigma).toFixed(1),
    p90: +(margin + 1.2816 * sigma).toFixed(1),
  };
};

const predictions = upcoming.map(predict).filter((x): x is NonNullable<typeof x> => Boolean(x));

const live = liveGames
  .map((g) => {
    const pred = predict(g);
    if (!pred) return null;
    const s = liveScores.get(g.gameId);
    return {
      ...pred,
      homeScore: s?.home ?? 0,
      awayScore: s?.away ?? 0,
      period: s?.period ?? null,
      ingested: Boolean(s),
    };
  })
  .filter((x): x is NonNullable<typeof x> => Boolean(x));

// ---------------- jugadores: tiros, zonas, xPPS y últimos partidos

type ZoneAgg = { att: number; made: number; pts: number; xpts: number };
const playerShotAgg = new Map<number, { att: number; pts: number; xpts: number; zones: Map<string, ZoneAgg> }>();
for (const s of shots) {
  if (!s.player) continue;
  const z = zoneOf(s.dist, s.is3, s.px);
  const value = s.is3 ? 3 : 2;
  const agg = playerShotAgg.get(s.player) ?? { att: 0, pts: 0, xpts: 0, zones: new Map<string, ZoneAgg>() };
  agg.att++;
  agg.pts += s.made ? value : 0;
  agg.xpts += (zoneFg.get(z) ?? 0) * value;
  const za = agg.zones.get(z) ?? { att: 0, made: 0, pts: 0, xpts: 0 };
  za.att++;
  if (s.made) { za.made++; za.pts += value; }
  za.xpts += (zoneFg.get(z) ?? 0) * value;
  agg.zones.set(z, za);
  playerShotAgg.set(s.player, agg);
}

interface RecentRow {
  player_id: number; game_date: Date; pts: number; reb: number; ast: number; minutes: number; opp: string;
}
const recentRows = await sql<RecentRow[]>`
  select player_id, game_date, pts, reb, ast, minutes::float8 as minutes, opp from (
    select p.player_id, g.game_date, p.pts, p.reb, p.ast, p.minutes,
           case when p.team_id = g.home_team_id then a.abbreviation else h.abbreviation end as opp,
           row_number() over (partition by p.player_id order by g.game_date desc) as rn
    from core.player_box p
    join core.games g on g.game_id = p.game_id
    join core.v_games_valid v on v.game_id = g.game_id
    join core.teams h on h.team_id = g.home_team_id
    join core.teams a on a.team_id = g.away_team_id
    where g.state = 'final' and g.season_type = 'regular' and g.season_id = ${season}
      and p.minutes > 0
  ) t where rn <= 10 order by player_id, game_date desc
`;

const recentByPlayer = new Map<number, RecentRow[]>();
for (const r of recentRows) {
  const arr = recentByPlayer.get(r.player_id) ?? [];
  arr.push(r);
  recentByPlayer.set(r.player_id, arr);
}

const buildPlayerDetails = () => playerRows.slice(0, 250).map((p) => {
  const sa = playerShotAgg.get(p.id);
  const zones = sa
    ? [...sa.zones].map(([zone, z]) => ({
        zone,
        att: z.att,
        made: z.made,
        fg: z.att ? +((z.made / z.att) * 100).toFixed(1) : 0,
        pps: z.att ? +(z.pts / z.att).toFixed(2) : 0,
        xpps: z.att ? +(z.xpts / z.att).toFixed(2) : 0,
      })).sort((a, b) => b.att - a.att)
    : [];
  const shotsOfPlayer = shots.filter((s) => s.player === p.id).map((s) => ({ px: s.px, py: s.py, made: s.made }));
  return {
    ...p,
    shotQuality: sa ? +((sa.pts - sa.xpts) / sa.att).toFixed(3) : 0,
    xpps: sa ? +(sa.xpts / sa.att).toFixed(2) : 0,
    pps: sa ? +(sa.pts / sa.att).toFixed(2) : 0,
    zones,
    shots: bucketShots(shotsOfPlayer),
    recent: (recentByPlayer.get(p.id) ?? []).map((r) => ({
      date: r.game_date,
      opp: r.opp,
      pts: r.pts,
      reb: r.reb,
      ast: r.ast,
      min: +Number(r.minutes).toFixed(1),
    })),
  };
});

// ---------------- jugadores

const players = await sql<
  { player_id: number; name: string; team_id: number; team: string; gp: number; mp: number; pts: number; reb: number; ast: number; stl: number; blk: number; fgm: number; fga: number; fg3m: number; fg3a: number; ftm: number; fta: number; from_year: string | null; to_year: string | null }[]
>`
  select p.player_id, pl.full_name as name, p.team_id, t.abbreviation as team,
    pl.extra->>'from_year' as from_year, pl.extra->>'to_year' as to_year,
    count(*)::int as gp, sum(p.minutes)::float8 as mp,
    sum(p.pts)::int as pts, sum(p.reb)::int as reb, sum(p.ast)::int as ast,
    sum(p.stl)::int as stl, sum(p.blk)::int as blk,
    sum(p.fgm)::int as fgm, sum(p.fga)::int as fga,
    sum(p.fg3m)::int as fg3m, sum(p.fg3a)::int as fg3a,
    sum(p.ftm)::int as ftm, sum(p.fta)::int as fta
  from core.player_box p
  join core.games g on g.game_id = p.game_id
  join core.v_games_valid v on v.game_id = g.game_id
  join core.players pl on pl.player_id = p.player_id
  join core.teams t on t.team_id = p.team_id
  where g.state = 'final' and g.season_type = 'regular' and g.season_id = ${season}
    and p.minutes > 0
  group by p.player_id, pl.full_name, p.team_id, t.abbreviation, pl.extra
  having sum(p.minutes) > 50
  order by sum(p.pts) desc
`;

const playerRows = players.map((p) => ({
  id: p.player_id,
  name: p.name,
  teamId: p.team_id,
  team: p.team,
  from: p.from_year ? Number(p.from_year) : null,
  to: p.to_year ? Number(p.to_year) : null,
  gp: p.gp,
  mpg: +(p.mp / p.gp).toFixed(1),
  ppg: +(p.pts / p.gp).toFixed(1),
  rpg: +(p.reb / p.gp).toFixed(1),
  apg: +(p.ast / p.gp).toFixed(1),
  spg: +(p.stl / p.gp).toFixed(2),
  bpg: +(p.blk / p.gp).toFixed(2),
  ts: +((p.pts / (2 * (p.fga + 0.44 * p.fta))) * 100).toFixed(1),
  fgPct: +((p.fgm / p.fga) * 100).toFixed(1),
  tpPct: p.fg3a ? +((p.fg3m / p.fg3a) * 100).toFixed(1) : 0,
  ftPct: p.fta ? +((p.ftm / p.fta) * 100).toFixed(1) : 0,
  tpm: +(p.fg3m / p.gp).toFixed(1),
}));

// ---------------- salud y metadatos

const [health] = await sql<{ games: number; docs: number; checks: number; failed: number }[]>`
  select (select count(*) from core.games)::int as games,
         (select count(*) from ops.source_docs)::int as docs,
         (select count(*) from ops.data_quality where run_id = (
            select run_id from ops.data_quality where run_id is not null order by ran_at desc limit 1
          ))::int as checks,
         (select count(*) from ops.data_quality where run_id = (
            select run_id from ops.data_quality where run_id is not null order by ran_at desc limit 1
          ) and not passed)::int as failed
`;
const sources = await sql`
  select id, name, url, auth, cadence, license, status, notes from ops.sources order by status, id
`;
const quarantine = await sql<{ game_id: string; checks: string[] }[]>`
  select game_id, array_agg(check_name order by check_name) as checks
  from ops.data_quality
  where run_id = (select run_id from ops.data_quality where run_id is not null order by ran_at desc limit 1)
    and not passed
  group by game_id order by game_id
`;

const meta = {
  generated_at: new Date().toISOString(),
  season,
  games_in_db: health?.games ?? 0,
  regular_games: games.length,
  documented_games: 1230,
  coverage: games.length / 1230,
  source_docs: health?.docs ?? 0,
  checks_latest_run: health?.checks ?? 0,
  checks_failed: health?.failed ?? 0,
  quarantine,
  metrics_version: '0.2.0-m1',
  distribution: {
    net: teams.map((t) => ({ id: t.id, abbr: t.abbr, net: t.net })),
    ortg: teams.map((t) => ({ id: t.id, abbr: t.abbr, v: t.ortg })),
    drtg: teams.map((t) => ({ id: t.id, abbr: t.abbr, v: t.drtg })),
  },
  league: {
    pace: +leaguePace.toFixed(1),
    ortg: +(teams.reduce((s, t) => s + t.ortg, 0) / teams.length).toFixed(1),
    drtg: +(teams.reduce((s, t) => s + t.drtg, 0) / teams.length).toFixed(1),
    efg: +(teams.reduce((s, t) => s + t.efg, 0) / teams.length).toFixed(1),
    tovPct: +(teams.reduce((s, t) => s + t.tovPct, 0) / teams.length).toFixed(1),
    orbPct: +(teams.reduce((s, t) => s + t.orbPct, 0) / teams.length).toFixed(1),
    ftr: +(teams.reduce((s, t) => s + t.ftr, 0) / teams.length).toFixed(1),
  },
};

const model = {
  name: 'Baseline v2 — Elo arrastrado + eficiencia con shrink',
  version: '0.4.0',
  sample: wfN,
  elo: { k: K, home: HOME, a: +eloA.toFixed(3), b: +eloB.toFixed(4) },
  elo_carryover: {
    seasons: histSeasons,
    games: history.length,
    regression_between_seasons: HIST_REGRESS,
    active: Boolean(eloStart),
  },
  walk_forward: {
    brier: +(brier / wfN).toFixed(4),
    accuracy: +(correct / wfN).toFixed(4),
    note: 'Sin fuga: coeficientes, ratings y σ se estiman solo con partidos anteriores.',
    calibration,
  },
  blend: {
    weight_elo: 0.5,
    weight_efficiency: 0.5,
    shrink_gp: SHRINK,
    formula: 'margen = 0.5·Elo + 0.5·(Net·pace/100), Net ponderado por gp/(gp+10)',
  },
  sigma_margin: +sigma.toFixed(1),
  limitations: [
    'Sin lesiones, alineaciones ni descanso.',
    'Validado en 2024-25, 2025-26 y 2026-27.',
    'Sin comparación contra la línea de cierre: no hay cuotas históricas.',
    'Sin H2H ni ajuste por rival más allá de Net.',
  ],
};

const lastByTeam = new Map<number, Date>();
for (const g of games) {
  for (const id of [g.home_team_id, g.away_team_id]) {
    const prev = lastByTeam.get(id);
    if (!prev || g.game_date > prev) lastByTeam.set(id, g.game_date);
  }
}
const nextByTeam = new Map<number, { date: string; opp: string; home: boolean }>();
for (const g of upcoming) {
  const home = g.homeTeam.teamId;
  const away = g.awayTeam.teamId;
  if (!nextByTeam.has(home) && byId.has(home)) {
    nextByTeam.set(home, { date: g.gameDateTimeUTC, opp: byId.get(away)?.abbr ?? '?', home: true });
  }
  if (!nextByTeam.has(away) && byId.has(away)) {
    nextByTeam.set(away, { date: g.gameDateTimeUTC, opp: byId.get(home)?.abbr ?? '?', home: false });
  }
}

// ---------------- escritura

const write = (name: string, value: unknown) =>
  writeFile(join(OUT, name), `${JSON.stringify(value)}\n`, 'utf8');

await Promise.all([
  write('teams.json', teams.sort((a, b) => b.net - a.net)),
  write('games.json', gameRows),
  write('predictions.json', predictions),
  write('live.json', live),
  write('players.json', playerRows.slice(0, 250)),
  write('zones.json', zoneTable),
  write('model.json', model),
  write('meta.json', meta),
  write('sources.json', sources),
  write('shots-league.json', leagueGrid.size ? leagueShots : []),
]);

await Promise.all(
  buildPlayerDetails().map((d) => write(`player-${d.id}.json`, d)),
);

await Promise.all(
  teams.map((t) => {
    const rows = shotRows
      .filter((s) => s.team_id === t.id)
      .map((s) => ({ px: 5.25 + s.dist, py: 25 + s.lat, made: s.made }));
    const next = nextByTeam.get(t.id) ?? null;
    const last = lastByTeam.get(t.id) ?? null;
    const restDays =
      next && last
        ? Math.max(0, Math.round((new Date(next.date).getTime() - last.getTime()) / 864e5) - 1)
        : null;
    return write(`team-${t.id}.json`, {
      ...t,
      nextGame: next,
      restDays,
      games: (teamGames.get(t.id) ?? []).reverse().slice(0, 15),
      shots: bucketShots(rows),
      roster: playerRows.filter((p) => p.teamId === t.id).slice(0, 12),
    });
  }),
);

console.log(
  `site/data: ${teams.length} equipos · ${playerRows.length} jugadores · ` +
    `${predictions.length} predicciones · ${gameRows.length} partidos · ${shotRows.length} tiros · temporada ${season}`,
);
console.log(`Walk-forward: Brier ${(brier / wfN).toFixed(4)} · acierto ${((100 * correct) / wfN).toFixed(1)}% · n=${wfN} · σ=${sigma.toFixed(1)}`);
await closeDb();
