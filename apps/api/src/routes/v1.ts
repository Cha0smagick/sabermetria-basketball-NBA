import type { FastifyInstance } from 'fastify';
import { sql } from '../db/client.js';
import { decodeCursor, encodeCursor, ok } from '../lib/envelope.js';
import { config } from '../config.js';

const idParam = {
  type: 'object',
  required: ['game_id'],
  properties: { game_id: { type: 'string', pattern: '^[0-9]{10}$' } },
} as const;

const listQuery = {
  type: 'object',
  properties: {
    date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    team_id: { type: 'integer' },
    season: { type: 'string' },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 25 },
    cursor: { type: 'string' },
  },
} as const;

export async function v1(app: FastifyInstance) {
  app.get(
    '/meta',
    { schema: { tags: ['Meta'], summary: 'Versión, temporada y estado' } },
    async () => {
      const [row] = await sql<{ max_season: string | null }[]>`
        select max(season_id) as max_season from core.games
      `;
      return ok({
        name: 'Sabermetría NBA',
        version: '0.1.0',
        stage: 'M0',
        season_current: row?.max_season ?? null,
        endpoints: 8,
      });
    },
  );

  app.get(
    '/meta/sources',
    { schema: { tags: ['Meta'], summary: 'Catálogo de fuentes y su estado' } },
    async () => {
      const rows = await sql`
        select id, name, url, auth, cadence, license, status, notes, updated_at
        from ops.sources order by status, id
      `;
      return ok(rows, { sources: rows.map((r) => r.id) });
    },
  );

  app.get(
    '/teams',
    {
      schema: {
        tags: ['Teams'],
        summary: 'Equipos NBA',
        querystring: {
          type: 'object',
          properties: {
            conference: { type: 'string', enum: ['East', 'West'] },
            division: { type: 'string' },
          },
        },
      },
    },
    async (req) => {
      const q = req.query as { conference?: string; division?: string };
      const rows = await sql`
        select team_id, abbreviation, city, name, full_name, conference, division
        from core.teams
        where (${q.conference ?? null}::text is null or conference = ${q.conference ?? null})
          and (${q.division ?? null}::text is null or division = ${q.division ?? null})
        order by conference, division, name
      `;
      return ok(rows);
    },
  );

  app.get<{ Params: { team_id: string } }>(
    '/teams/:team_id',
    {
      schema: {
        tags: ['Teams'],
        summary: 'Equipo por id',
        params: {
          type: 'object',
          required: ['team_id'],
          properties: { team_id: { type: 'integer' } },
        },
      },
    },
    async (req, reply) => {
      const [team] = await sql`
        select team_id, abbreviation, city, name, full_name, conference, division
        from core.teams where team_id = ${Number(req.params.team_id)}
      `;
      if (!team) {
        return reply.code(404).send({
          type: 'https://sabermetria.dev/errors/not-found',
          title: 'Team not found',
          status: 404,
          detail: `team_id '${req.params.team_id}' no existe`,
        });
      }
      const [record] = await sql`
        select
          count(*) filter (where (g.home_team_id = ${team.team_id} and g.home_score > g.away_score)
                              or (g.away_team_id = ${team.team_id} and g.away_score > g.home_score)) as wins,
          count(*) filter (where (g.home_team_id = ${team.team_id} and g.home_score < g.away_score)
                              or (g.away_team_id = ${team.team_id} and g.away_score < g.home_score)) as losses,
          count(*) as games
        from core.games g
        where g.state = 'final'
          and (g.home_team_id = ${team.team_id} or g.away_team_id = ${team.team_id})
      `;
      return ok({ ...team, record: record ?? { wins: 0, losses: 0, games: 0 } });
    },
  );

  app.get(
    '/games',
    { schema: { tags: ['Games'], summary: 'Partidos por fecha o equipo', querystring: listQuery } },
    async (req) => {
      const q = req.query as {
        date?: string;
        team_id?: number;
        limit?: number;
        cursor?: string;
      };
      const limit = Math.min(q.limit ?? 25, 100);
      let cursorDate: string | null = null;
      let cursorId = '';
      if (q.cursor) {
        const [d, id] = decodeCursor(q.cursor).split('|');
        cursorDate = d ?? null;
        cursorId = id ?? '';
      }
      const rows = await sql`
        select g.game_id, g.season_id, g.season_type, g.game_date, g.state, g.periods,
               g.home_team_id, h.abbreviation as home_abbr, g.home_score,
               g.away_team_id, a.abbreviation as away_abbr, g.away_score,
               g.venue, g.attendance
        from core.games g
        join core.teams h on h.team_id = g.home_team_id
        join core.teams a on a.team_id = g.away_team_id
        where (${q.date ?? null}::date is null or g.game_date::date = ${q.date ?? null}::date)
          and (${q.team_id ?? null}::int is null
               or g.home_team_id = ${q.team_id ?? null}
               or g.away_team_id = ${q.team_id ?? null})
          and (${cursorDate}::timestamptz is null
               or (g.game_date, g.game_id) < (${cursorDate}::timestamptz, ${cursorId}))
        order by g.game_date desc, g.game_id desc
        limit ${limit + 1}
      `;
      const hasMore = rows.length > limit;
      const page = hasMore ? rows.slice(0, limit) : rows;
      const last = page[page.length - 1];
      return ok(
        page,
        {},
        {
          next_cursor:
            hasMore && last
              ? encodeCursor(`${(last.game_date as Date).toISOString()}|${last.game_id}`)
              : null,
          per_page: limit,
          has_more: hasMore,
        },
      );
    },
  );

  app.get<{ Params: { game_id: string } }>(
    '/games/:game_id',
    { schema: { tags: ['Games'], summary: 'Partido, box score y estado', params: idParam } },
    async (req, reply) => {
      const [game] = await sql`
        select g.*, h.abbreviation as home_abbr, h.full_name as home_name,
               a.abbreviation as away_abbr, a.full_name as away_name
        from core.games g
        join core.teams h on h.team_id = g.home_team_id
        join core.teams a on a.team_id = g.away_team_id
        where g.game_id = ${req.params.game_id}
      `;
      if (!game) {
        return reply.code(404).send({
          type: 'https://sabermetria.dev/errors/not-found',
          title: 'Game not found',
          status: 404,
          detail: `game_id '${req.params.game_id}' no existe`,
        });
      }
      const box = await sql`
        select team_id, is_home, minutes::float8 as minutes, pts, fgm, fga, fg3m, fg3a, ftm, fta,
               oreb, dreb, reb, ast, stl, blk, tov, pf, plus_minus
        from core.team_box where game_id = ${req.params.game_id}
        order by is_home desc
      `;
      const [checks] = await sql<{ passed: string; total: string }[]>`
        select count(*) filter (where passed)::text as passed, count(*)::text as total
        from ops.data_quality
        where game_id = ${req.params.game_id}
          and run_id = (
            select run_id from ops.data_quality
            where game_id = ${req.params.game_id} and run_id is not null
            order by ran_at desc limit 1
          )
      `;
      const total = Number(checks?.total ?? 0);
      const passed = Number(checks?.passed ?? 0);
      return ok(
        { ...game, box_score: box },
        {
          computed_at: new Date(game.updated_at as string).toISOString(),
          ...(total === 0
            ? { coverage: 'partial' as const, missing: ['not_validated'] }
            : passed < total
              ? { coverage: 'partial' as const, missing: ['validation_failed'] }
              : {}),
        },
      );
    },
  );

  app.get<{ Params: { game_id: string } }>(
    '/games/:game_id/pbp',
    { schema: { tags: ['Games'], summary: 'Play-by-play', params: idParam } },
    async (req) => {
      const rows = await sql`
        select seq, period, clock, clock_seconds::float8 as clock_seconds, team_id, player_id, event_type,
               event_subtype, description, home_score, away_score, score_margin,
               x::float8 as x, y::float8 as y, shot_zone, is_garbage_time
        from core.pbp_events where game_id = ${req.params.game_id}
        order by seq
      `;
      return ok(rows, {
        coverage: rows.length ? 'full' : 'missing',
        ...(rows.length ? {} : { missing: ['pbp_not_ingested'] }),
      });
    },
  );

  void config;
}
