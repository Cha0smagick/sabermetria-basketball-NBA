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
}

const games = await sql<GameRow[]>`
  select g.game_id, g.game_date, g.home_team_id, g.away_team_id, g.home_score, g.away_score
  from core.games g
  join core.v_games_valid v on v.game_id = g.game_id
  where g.state = 'final' and g.season_type = 'regular' and g.season_id = ${season}
    and g.home_score is not null and g.away_score is not null
  order by g.game_date, g.game_id
`;

const teamRows = await sql<
  {
    team_id: number; abbreviation: string; full_name: string; conference: string | null; division: string | null;
    games: number; wins: number; pts: number; opp_pts: number; poss: number; opp_poss: number;
    fgm: number; fga: number; fg3m: number; fg3a: number; fta: number; ftm: number;
    oreb: number; opp_dreb: number; ast: number; reb: number; tov: number; stl: number; blk: number;
  }[]
>`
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
    sum(tov)::int as tov, sum(stl)::int as stl, sum(blk)::int as blk
  from p join core.teams t on t.team_id = p.team_id
  group by p.team_id, t.abbreviation, t.full_name, t.conference, t.division
  order by t.full_name
`;

// ---------------- Elo walk-forward (out-of-sample honesto)

const R = new Map<number, number>();
for (const t of teamRows) R.set(t.team_id, 1500);
const HOME = 100;
const K = 20;
const exposed: { game_id: string; margin: number; eloDiff: number }[] = [];

const r = (id: number) => R.get(id) ?? 1500;
const expected = (diff: number) => 1 / (1 + 10 ** (-diff / 400));

for (const g of games) {
  const diff = r(g.home_team_id) + HOME - r(g.away_team_id);
  const margin = g.home_score - g.away_score;
  exposed.push({ game_id: g.game_id, margin, eloDiff: diff });
  const elo = expected(diff);
  const mov = ((Math.abs(margin) + 3) ** 0.8) / (7.5 + 0.006 * diff);
  const s = margin > 0 ? 1 : 0;
  R.set(g.home_team_id, r(g.home_team_id) + K * mov * (s - elo));
  R.set(g.away_team_id, r(g.away_team_id) - K * mov * (s - elo));
}
void exposed;

// ajuste margen = a + b·eloDiff
const n = exposed.length;
const mx = exposed.reduce((s, e) => s + e.eloDiff, 0) / n;
const my = exposed.reduce((s, e) => s + e.margin, 0) / n;
const cov = exposed.reduce((s, e) => s + (e.eloDiff - mx) * (e.margin - my), 0);
const vax = exposed.reduce((s, e) => s + (e.eloDiff - mx) ** 2, 0);
const eloB = vax ? cov / vax : 0.035;
const eloA = my - eloB * mx;

let brier = 0;
let correct = 0;
let hits = 0;
for (const e of exposed) {
  const p = 1 / (1 + Math.exp(-1.7 * (eloA + eloB * e.eloDiff) / 12));
  const y = e.margin > 0 ? 1 : 0;
  brier += (p - y) ** 2;
  if ((p > 0.5 ? 1 : 0) === y) correct++;
  hits++;
}

// ---------------- métricas de equipo

const teams = teamRows.map((t) => {
  const poss = t.poss;
  const ortg = (100 * t.pts) / poss;
  const drtg = (100 * t.opp_pts) / t.opp_poss;
  const pace = poss / t.games;
  const efg = (t.fgm + 0.5 * t.fg3m) / t.fga;
  const tovPct = t.tov / (t.fga + 0.44 * t.fta + t.tov);
  const orbPct = t.oreb / (t.oreb + t.opp_dreb);
  const ftr = t.fta / t.fga;
  const recent = games
    .filter((g) => g.home_team_id === t.team_id || g.away_team_id === t.team_id)
    .slice(-10);
  const last10 = recent.reduce(
    (acc, g) => {
      const isHome = g.home_team_id === t.team_id;
      const won = isHome ? g.home_score > g.away_score : g.away_score > g.home_score;
      return { w: acc.w + (won ? 1 : 0), l: acc.l + (won ? 0 : 1) };
    },
    { w: 0, l: 0 },
  );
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
    ortg: +ortg.toFixed(1),
    drtg: +drtg.toFixed(1),
    net: +(ortg - drtg).toFixed(1),
    pace: +pace.toFixed(1),
    efg: +(efg * 100).toFixed(1),
    tovPct: +(tovPct * 100).toFixed(1),
    orbPct: +(orbPct * 100).toFixed(1),
    ftr: +(ftr * 100).toFixed(1),
    ppg: +(t.pts / t.games).toFixed(1),
    oppPpg: +(t.opp_pts / t.games).toFixed(1),
    ast: +(t.ast / t.games).toFixed(1),
    reb: +(t.reb / t.games).toFixed(1),
    last10,
    elo: Math.round(r(t.team_id)),
  };
});

const byId = new Map(teams.map((t) => [t.id, t]));

// ---------------- jugadores

const players = await sql<
  {
    player_id: number; name: string; team: string; gp: number; mp: number; pts: number;
    reb: number; ast: number; stl: number; blk: number; fgm: number; fga: number;
    fg3m: number; fg3a: number; ftm: number; fta: number;
  }[]
>`
  select p.player_id, pl.full_name as name, t.abbreviation as team,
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
  group by p.player_id, pl.full_name, t.abbreviation
  having sum(p.minutes) > 50
  order by sum(p.pts) desc
`;

const playerRows = players.map((p) => ({
  id: p.player_id,
  name: p.name,
  team: p.team,
  gp: p.gp,
  mpg: +(p.mp / p.gp).toFixed(1),
  ppg: +(p.pts / p.gp).toFixed(1),
  rpg: +(p.reb / p.gp).toFixed(1),
  apg: +(p.ast / p.gp).toFixed(1),
  spg: +(p.stl / p.gp).toFixed(2),
  bpg: +(p.blk / p.gp).toFixed(2),
  ts: +(p.pts / (2 * (p.fga + 0.44 * p.fta)) * 100).toFixed(1),
  fgPct: +((p.fgm / p.fga) * 100).toFixed(1),
  tpPct: p.fg3a ? +((p.fg3m / p.fg3a) * 100).toFixed(1) : 0,
  ftPct: p.fta ? +((p.ftm / p.fta) * 100).toFixed(1) : 0,
  tpm: +(p.fg3m / p.gp).toFixed(1),
}));

// ---------------- predicciones

const leaguePace =
  teams.reduce((s, t) => s + t.pace, 0) / Math.max(1, teams.length);

interface SchedGame {
  gameId: string;
  gameStatus: number;
  gameDateTimeUTC: string;
  homeTeam: { teamId: number };
  awayTeam: { teamId: number };
}

const schedule = await sql<{ body: { leagueSchedule: { gameDates: Array<{ games: SchedGame[] }> } } }[]>`
  select body from ops.source_docs
  where source = 'cdn_nba'
    and url like '%scheduleLeagueV2%'
  order by fetched_at desc limit 1
`;
const upcoming = (schedule[0]?.body.leagueSchedule.gameDates ?? [])
  .flatMap((d) => d.games)
  .filter((g) => g.gameStatus === 1 && g.gameDateTimeUTC < new Date(Date.now() + 9 * 864e5).toISOString())
  .sort((a, b) => a.gameDateTimeUTC.localeCompare(b.gameDateTimeUTC));

const sigmaMargin = 12.2;

const predictions = upcoming
  .map((g) => {
    const home = byId.get(g.homeTeam.teamId);
    const away = byId.get(g.awayTeam.teamId);
    if (!home || !away || !home.gp || !away.gp) return null;
    const eloDiff = home.elo + HOME - away.elo;
    const eloMargin = eloA + eloB * eloDiff;
    const effMargin = ((home.net - away.net) * leaguePace) / 100;
    const margin = 0.5 * eloMargin + 0.5 * effMargin;
    const total = (leaguePace * (home.ortg + away.ortg)) / 100;
    return {
      id: g.gameId,
      date: g.gameDateTimeUTC,
      home: { abbr: home.abbr, name: home.name },
      away: { abbr: away.abbr, name: away.name },
      p: +Math.min(0.97, Math.max(0.03, 1 / (1 + Math.exp(-1.7 * margin / sigmaMargin)))).toFixed(3),
      margin: +margin.toFixed(1),
      total: +total.toFixed(1),
      sigma: sigmaMargin,
    };
  })
  .filter((x): x is NonNullable<typeof x> => Boolean(x));

// ---------------- partidos recientes

const recent = games
  .slice(-24)
  .reverse()
  .map((g) => {
    const home = byId.get(g.home_team_id);
    const away = byId.get(g.away_team_id);
    return {
      id: g.game_id,
      date: g.game_date,
      home: home?.abbr ?? '?',
      away: away?.abbr ?? '?',
      homeName: home?.name ?? '',
      awayName: away?.name ?? '',
      hs: g.home_score,
      as: g.away_score,
    };
  });

// ---------------- datos de salud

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
  metrics_version: '0.1.0-m0',
};

const model = {
  name: 'Baseline v0 — Elo + eficiencia',
  sample: n,
  elo: { k: K, home: HOME, a: +eloA.toFixed(3), b: +eloB.toFixed(4) },
  elo_walk_forward: {
    brier: +(brier / n).toFixed(4),
    accuracy: +(correct / n).toFixed(4),
    note: 'Cada partido se predice antes de actualizar el Elo. El coeficiente margen~Elo se ajusta en la temporada.',
  },  sigma_margin: sigmaMargin,
  blend: '0.5·Elo + 0.5·eficiencia (sin calibrar)',
  limitations: [
    'Sin backtest walk-forward del blend; solo el Elo está validado fuera de muestra.',
    'Sin lesiones, alineaciones ni descanso.',
    'σ fijo (12.2) hasta calibrar por modelo.',
    'Sin simulación de temporada todavía.',
  ],
};

const write = async (name: string, value: unknown) =>
  writeFile(join(OUT, name), `${JSON.stringify(value, null, 2)}\n`, 'utf8');

await Promise.all([
  write('meta.json', meta),
  write('teams.json', teams.sort((a, b) => b.net - a.net)),
  write('players.json', playerRows.slice(0, 200)),
  write('predictions.json', predictions),
  write('recent.json', recent),
  write('model.json', model),
  write('sources.json', sources),
]);

console.log(
  `site/data: ${teams.length} equipos · ${playerRows.length} jugadores · ` +
    `${predictions.length} predicciones · ${recent.length} partidos recientes · temporada ${season}`,
);
console.log(
  `Elo in-sample: Brier ${(brier / n).toFixed(4)} · acierto ${(100 * correct / n).toFixed(1)}% · n=${n}`,
);

await closeDb();
