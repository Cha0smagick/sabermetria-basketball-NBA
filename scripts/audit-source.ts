import { closeDb, sql } from '../packages/db.js';

const [teams] = await sql<{ n: number }[]>`select count(*)::int as n from core.teams`;
const [seasons] = await sql<{ n: number }[]>`select count(*)::int as n from core.seasons`;
const [games] = await sql<{ n: number }[]>`select count(*)::int as n from core.games`;
const [docs] = await sql<{ n: number }[]>`select count(*)::int as n from ops.source_docs`;
const [players] = await sql<{ n: number }[]>`select count(*)::int as n from core.players`;
const [events] = await sql<{ n: number }[]>`select count(*)::int as n from core.pbp_events`;

console.log('== corpus ==');
console.log(`equipos:      ${teams?.n} (esperado 30)`);
console.log(`temporadas:   ${seasons?.n} (esperado 81: 1946-47 .. 2026-27)`);
console.log(`partidos:     ${games?.n}`);
console.log(`jugadores:    ${players?.n}`);
console.log(`eventos pbp:  ${events?.n}`);
console.log(`source_docs:  ${docs?.n}`);

const bySeason = await sql`
  select season_id, count(*)::int as games,
         count(distinct home_team_id)::int as home_teams,
         sum(case when state = 'final' then 1 else 0 end)::int as finals
  from core.games group by 1 order by 1
`;
if (bySeason.length) {
  console.log('\n== partidos por temporada ==');
  console.table(bySeason);
}

const coverage = await sql`
  select
    count(*)::int as games,
    sum(case when exists (select 1 from core.team_box b where b.game_id = g.game_id) then 1 else 0 end)::int as with_box,
    sum(case when exists (select 1 from core.pbp_events e where e.game_id = g.game_id) then 1 else 0 end)::int as with_pbp
  from core.games g
`;
console.log('\n== cobertura ==');
console.table(coverage);

const checks = await sql`
  select check_name,
         count(*)::int as total,
         (count(*) filter (where not passed))::int as failed
  from ops.data_quality group by 1 order by 1
`;
console.log('\n== validaciones (por partido) ==');
console.table(checks.length ? checks : [{ check_name: '(ninguna ejecutada aún)', total: 0, failed: 0 }]);

const sources = await sql`select id, status, license from ops.sources order by status, id`;
console.log('\n== fuentes ==');
console.table(sources);

await closeDb();
