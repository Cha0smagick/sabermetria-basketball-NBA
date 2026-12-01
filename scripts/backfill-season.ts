import { closeDb, sql } from '../packages/db.js';
import { fetchJson } from '../packages/ingest/http.js';
import { ingestGame } from '../packages/ingest/game.js';

const args = process.argv.slice(2);
const limitArg = args.find((a) => a.startsWith('--limit='));
const limit = limitArg ? Number(limitArg.split('=')[1]) : Infinity;
const onlyRegular = args.includes('--regular');

interface ScheduleGame {
  gameId: string;
  gameStatus: number;
  gameDateTimeUTC: string;
  gameLabel?: string;
  homeTeam: { teamId: number };
  awayTeam: { teamId: number };
}

const schedule = await fetchJson(
  'https://cdn.nba.com/static/json/staticData/scheduleLeagueV2_1.json',
  'cdn_nba',
);

const body = schedule.body as {
  leagueSchedule: { gameDates: Array<{ games: ScheduleGame[] }> };
};
const games = body.leagueSchedule.gameDates.flatMap((d) => d.games);

const finals = games
  .filter((g) => g.gameStatus >= 2 && /^\d{10}$/.test(g.gameId))
  .filter((g) => !onlyRegular || g.gameId.startsWith('002'))
  .sort((a, b) => a.gameDateTimeUTC.localeCompare(b.gameDateTimeUTC));

const existing = new Set(
  (await sql<{ game_id: string }[]>`select game_id from core.games where state = 'final'`).map((r) => r.game_id),
);
const knownTeams = new Set(
  (await sql<{ team_id: number }[]>`select team_id from core.teams`).map((r) => r.team_id),
);
const todo = finals
  .filter((g) => g.gameStatus === 2 || !existing.has(g.gameId))
  .filter((g) => knownTeams.has(g.homeTeam.teamId) && knownTeams.has(g.awayTeam.teamId))
  .slice(0, limit);

const skippedForeign = finals.filter(
  (g) => !knownTeams.has(g.homeTeam.teamId) || !knownTeams.has(g.awayTeam.teamId),
).length;

console.log(
  `calendario: ${games.length} partidos · ${finals.length} finalizados · ` +
    `${skippedForeign} con equipos no NBA (se omiten) · ${todo.length} por ingerir`,
);

const [run] = await sql<{ run_id: number }[]>`
  insert into ops.ingest_runs (task, target, source, status)
  values ('season_backfill', ${`final=${finals.length}`}, 'cdn_nba', 'running')
  returning run_id
`;

let done = 0;
let failed = 0;
const started = Date.now();

for (const g of todo) {
  try {
    const r = await ingestGame(g.gameId);
    done++;
    if (done % 20 === 0 || done === todo.length) {
      const mins = ((Date.now() - started) / 60000).toFixed(1);
      console.log(`${done}/${todo.length} · ${r.gameId} ${r.state} · ${r.events} eventos · ${mins} min`);
    }
  } catch (err) {
    failed++;
    console.error(`FALLO ${g.gameId}: ${(err as Error).message}`);
    if (failed > 10) {
      console.error('demasiados fallos seguidos; paro');
      break;
    }
  }
  await new Promise((r) => setTimeout(r, 200));
}

if (run) {
  await sql`
    update ops.ingest_runs
    set status = ${failed === 0 ? 'ok' : 'failed'}, finished_at = now(), rows = ${done},
        error = ${failed ? `${failed} partidos fallidos` : null}
    where run_id = ${run.run_id}
  `;
}

const [counts] = await sql<{ games: number; events: number }[]>`
  select (select count(*) from core.games)::int as games,
         (select count(*) from core.pbp_events)::int as events
`;
console.log(`total: ${counts?.games} partidos · ${counts?.events} eventos · ${failed} fallos`);

await closeDb();
if (failed) process.exit(1);
