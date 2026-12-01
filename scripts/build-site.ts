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

const shotRows = await sql<{ team_id: number; px: number; py: number; made: boolean }[]>`
  select e.team_id,
         (5.25 + e.y / 10.0)::float8 as px,
         (25 + e.x / 10.0)::float8 as py,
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

const shotsByTeam = new Map<number, { px: number; py: number; made: boolean }[]>();
for (const s of shotRows) {
  const arr = shotsByTeam.get(s.team_id) ?? [];
  arr.push(s);
  shotsByTeam.set(s.team_id, arr);
}
const leagueShots = bucketShots(shotRows);
const leagueGrid = new Map(leagueShots.map((c) => [`${Math.round(c.x)},${Math.round(c.y)}`, c]));

// ---------------- Elo walk-forward

const R = new Map<number, number>();
for (const t of teamAgg) R.set(t.team_id, 1500);
const HOME = 100;
const K = 20;
const r = (id: number) => R.get(id) ?? 1500;
const expected = (diff: number) => 1 / (1 + 10 ** (-diff / 400));
const samples: { margin: number; eloDiff: number; p: number }[] = [];

for (const g of games) {
  const diff = r(g.home_team_id) + HOME - r(g.away_team_id);
  const margin = g.home_score - g.away_score;
  const elo = expected(diff);
  samples.push({ margin, eloDiff: diff, p: elo });
  const mov = ((Math.abs(margin) + 3) ** 0.8) / (7.5 + 0.006 * diff);
  const s = margin > 0 ? 1 : 0;
  R.set(g.home_team_id, r(g.home_team_id) + K * mov * (s - elo));
  R.set(g.away_team_id, r(g.away_team_id) - K * mov * (s - elo));
}

const n = samples.length;
const mx = samples.reduce((s, e) => s + e.eloDiff, 0) / n;
const my = samples.reduce((s, e) => s + e.margin, 0) / n;
const cov = samples.reduce((s, e) => s + (e.eloDiff - mx) * (e.margin - my), 0);
const vax = samples.reduce((s, e) => s + (e.eloDiff - mx) ** 2, 0);
const eloB = vax ? cov / vax : 0.035;
const eloA = my - eloB * mx;

let brier = 0;
let correct = 0;
for (const e of samples) {
  const p = 1 / (1 + Math.exp((-1.7 * (eloA + eloB * e.eloDiff)) / 12.2));
  brier += (p - (e.margin > 0 ? 1 : 0)) ** 2;
  if ((p > 0.5 ? 1 : 0) === (e.margin > 0 ? 1 : 0)) correct++;
}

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
  return {
  ...t,
  last10: recent,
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

const sigma = 12.2;
const upcoming = (schedule[0]?.body.leagueSchedule.gameDates ?? [])
  .flatMap((d) => d.games)
  .filter((g) => g.gameStatus === 1 && g.gameDateTimeUTC < new Date(Date.now() + 9 * 864e5).toISOString())
  .sort((a, b) => a.gameDateTimeUTC.localeCompare(b.gameDateTimeUTC));

const predictions = upcoming
  .map((g) => {
    const home = byId.get(g.homeTeam.teamId);
    const away = byId.get(g.awayTeam.teamId);
    if (!home || !away || !home.gp || !away.gp) return null;
    const eloDiff = home.elo + HOME - away.elo;
    const eloMargin = eloA + eloB * eloDiff;
    const pace = (home.pace + away.pace) / 2;
    const effMargin = ((home.net - away.net) * pace) / 100;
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
  })
  .filter((x): x is NonNullable<typeof x> => Boolean(x));

// ---------------- jugadores

const players = await sql<
  { player_id: number; name: string; team_id: number; team: string; gp: number; mp: number; pts: number; reb: number; ast: number; stl: number; blk: number; fgm: number; fga: number; fg3m: number; fg3a: number; ftm: number; fta: number }[]
>`
  select p.player_id, pl.full_name as name, p.team_id, t.abbreviation as team,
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
  group by p.player_id, pl.full_name, p.team_id, t.abbreviation
  having sum(p.minutes) > 50
  order by sum(p.pts) desc
`;

const playerRows = players.map((p) => ({
  id: p.player_id,
  name: p.name,
  teamId: p.team_id,
  team: p.team,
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
  name: 'Baseline v0 — Elo + eficiencia',
  version: '0.2.0',
  sample: n,
  elo: { k: K, home: HOME, a: +eloA.toFixed(3), b: +eloB.toFixed(4) },
  elo_walk_forward: {
    brier: +(brier / n).toFixed(4),
    accuracy: +(correct / n).toFixed(4),
    note: 'Cada partido se predice antes de actualizar el Elo.',
  },
  blend: { weight_elo: 0.5, weight_efficiency: 0.5, formula: 'margen = 0.5·Elo + 0.5·(Net·pace/100)' },
  sigma_margin: sigma,
  limitations: [
    'Sin lesiones, alineaciones ni descanso.',
    'Sin backtest propio del blend: solo el Elo está validado walk-forward.',
    'σ fijo (12,2) hasta calibrar por modelo.',
    'Sin H2H ni ajuste por rival más allá de Net.',
  ],
};

// ---------------- escritura

const write = (name: string, value: unknown) =>
  writeFile(join(OUT, name), `${JSON.stringify(value)}\n`, 'utf8');

await Promise.all([
  write('teams.json', teams.sort((a, b) => b.net - a.net)),
  write('games.json', gameRows),
  write('predictions.json', predictions),
  write('players.json', playerRows.slice(0, 250)),
  write('model.json', model),
  write('meta.json', meta),
  write('sources.json', sources),
  write('shots-league.json', leagueGrid.size ? leagueShots : []),
]);

await Promise.all(
  teams.map((t) => {
    const rows = shotRows.filter((s) => s.team_id === t.id);
    return write(`team-${t.id}.json`, {
      ...t,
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
console.log(`Elo walk-forward: Brier ${(brier / n).toFixed(4)} · acierto ${(100 * correct / n).toFixed(1)}% · n=${n}`);
await closeDb();
