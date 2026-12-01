import { closeDb, sql } from '../packages/db.js';

const [row] = await sql<
  {
    teams: number;
    seasons: number;
    players: number;
    games: number;
    events: number;
    shots: number;
    docs: number;
    db_size: string;
  }[]
>`
  select
    (select count(*) from core.teams)::int    as teams,
    (select count(*) from core.seasons)::int  as seasons,
    (select count(*) from core.players)::int  as players,
    (select count(*) from core.games)::int    as games,
    (select count(*) from core.pbp_events)::int as events,
    (select count(*) from core.shots)::int    as shots,
    (select count(*) from ops.source_docs)::int as docs,
    pg_size_pretty(pg_database_size(current_database())) as db_size
`;

console.table(row);

const bySeason = await sql`
  select season_id, season_type, count(*)::int as games,
         min(game_date)::date as first, max(game_date)::date as last
  from core.games group by 1,2 order by 1 desc, 2
  limit 20
`;
if (bySeason.length) console.table(bySeason);

const docs = await sql`
  select source, count(*)::int as docs, max(fetched_at)::timestamp(0) as last_fetch
  from ops.source_docs group by 1 order by 1
`;
if (docs.length) console.table(docs);

await closeDb();
