import { closeDb, sql } from '../packages/db.js';
import { randomUUID } from 'node:crypto';

interface Check {
  name: string;
  passed: boolean;
  detail: Record<string, unknown>;
}

const runId = randomUUID();

const games = await sql<{ game_id: string; periods: number | null; home_score: number; away_score: number }[]>`
  select game_id, periods, home_score, away_score
  from core.games where state = 'final'
  order by game_id
`;

let total = 0;
let failed = 0;

for (const game of games) {
  const checks: Check[] = [];

  const [last] = await sql<{ home_score: number | null; away_score: number | null; seq: number }[]>`
    select home_score, away_score, seq from core.pbp_events
    where game_id = ${game.game_id} order by seq desc limit 1
  `;
  checks.push({
    name: 'score_from_pbp',
    passed: !!last && last.home_score === game.home_score && last.away_score === game.away_score,
    detail: { pbp: last ?? null, box: { home: game.home_score, away: game.away_score } },
  });

  const teams = await sql<
    { team_id: number; pts: number; fgm: number; fg3m: number; ftm: number; minutes: number; players_minutes: number }[]
  >`
    select b.team_id, b.pts, b.fgm, b.fg3m, b.ftm, b.minutes::float8 as minutes,
           coalesce((select sum(p.minutes) from core.player_box p
                     where p.game_id = b.game_id and p.team_id = b.team_id), 0)::float8 as players_minutes
    from core.team_box b where b.game_id = ${game.game_id}
  `;

  checks.push({
    name: 'team_box_rows',
    passed: teams.length === 2,
    detail: { rows: teams.length },
  });

  const expectedMinutes = 240 + 25 * Math.max(0, (game.periods ?? 4) - 4);
  checks.push({
    name: 'minutes_sum',
    // 240 min = 5 puestos × 48. Los minutos vienen en segundos redondeados por jugador,
    // así que la suma puede desviarse unas décimas; 0.5 min es el margen real del redondeo.
    passed: teams.every((t) => Math.abs(Number(t.players_minutes) - expectedMinutes) <= 0.5),
    detail: {
      expected: expectedMinutes,
      by_team: teams.map((t) => ({ team: t.team_id, sum: Number(t.players_minutes) })),
    },
  });

  checks.push({
    name: 'box_points',
    passed: teams.every((t) => 2 * t.fgm + t.fg3m + t.ftm === t.pts),
    detail: {
      by_team: teams.map((t) => ({ team: t.team_id, computed: 2 * t.fgm + t.fg3m + t.ftm, pts: t.pts })),
    },
  });

  const [seq] = await sql<{ n: string; max_seq: string; min_seq: string }[]>`
    select count(*)::text as n, max(seq)::text as max_seq, min(seq)::text as min_seq
    from core.pbp_events where game_id = ${game.game_id}
  `;
  checks.push({
    name: 'pbp_seq_contiguous',
    passed: !!seq && seq.min_seq === '1' && seq.n === seq.max_seq,
    detail: seq ?? {},
  });

  const made = await sql<{ team_id: number | null; made: string }[]>`
    select team_id, count(*)::text as made from core.pbp_events
    where game_id = ${game.game_id}
      and shot_result = 'Made'
      and event_type in ('2pt','3pt')
    group by team_id
  `;
  const madeByTeam = new Map(made.map((m) => [m.team_id, Number(m.made)]));
  checks.push({
    name: 'pbp_fgm_vs_box',
    passed: teams.every((t) => (madeByTeam.get(t.team_id) ?? -1) === t.fgm),
    detail: {
      pbp: Object.fromEntries(madeByTeam),
      box: Object.fromEntries(teams.map((t) => [t.team_id, t.fgm])),
    },
  });

  for (const check of checks) {
    total++;
    if (!check.passed) failed++;
    await sql`
      insert into ops.data_quality (game_id, check_name, passed, detail, run_id)
      values (${game.game_id}, ${check.name}, ${check.passed}, ${sql.json(check.detail as never)}, ${runId})
    `;
    console.log(`${check.passed ? 'PASS' : 'FAIL'} ${game.game_id} ${check.name}`);
  }
}

const [summary] = await sql<{ games: number; failed_checks: number; total_checks: number }[]>`
  select count(distinct game_id)::int as games,
         (count(*) filter (where not passed))::int as failed_checks,
         count(*)::int as total_checks
  from ops.data_quality where run_id = ${runId}
`;
console.log(
  `\n${total - failed}/${total} checks OK en esta pasada · histórico: ` +
    `${summary?.total_checks} checks, ${summary?.failed_checks} fallos, ${summary?.games} partidos`,
);

await closeDb();
process.exit(failed ? 1 : 0);
