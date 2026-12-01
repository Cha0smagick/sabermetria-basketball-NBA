import Fastify from 'fastify';
import etag from '@fastify/etag';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { config, apiKeys } from './config.js';
import { sql } from './db/client.js';
import { v1 } from './routes/v1.js';

const envelopeResponse = {
  type: 'object',
  additionalProperties: true,
  properties: {
    data: {},
    pagination: { type: 'object', additionalProperties: true },
    meta: { type: 'object', additionalProperties: true },
  },
} as const;

const errorResponse = {
  type: 'object',
  additionalProperties: true,
  properties: {
    type: { type: 'string' },
    title: { type: 'string' },
    status: { type: 'integer' },
    detail: { type: 'string' },
  },
} as const;

const TAG_BY_SEGMENT: Record<string, string> = {
  teams: 'Teams',
  players: 'Players',
  games: 'Games',
  meta: 'Meta',
  standings: 'Standings',
  predictions: 'Predictions',
};

export async function buildApp() {
  const app = Fastify({
    logger: { level: config.LOG_LEVEL },
    trustProxy: true,
    requestIdHeader: 'x-request-id',
  });

  await app.register(cors, { origin: true, methods: ['GET'] });
  await app.register(etag);
  await app.register(rateLimit, {
    max: config.RATE_LIMIT,
    timeWindow: '1 minute',
    allowList: (req) => {
      const key = req.headers['x-api-key'];
      return typeof key === 'string' && apiKeys.get(key) === 'internal';
    },
  });

  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'Sabermetría NBA API',
        version: '0.1.0',
        description:
          'Dato atómico y sabermetría de la NBA. Cada respuesta declara cobertura, ' +
          'fuente y versión de métricas. Sin datos inventados: lo que falta se declara.',
      },
      servers: [{ url: config.PUBLIC_BASE_URL, description: 'Local' }],
      tags: [
        { name: 'Meta', description: 'Versión, fuentes y estado de datos.' },
        { name: 'Teams', description: 'Equipos y récord.' },
        { name: 'Games', description: 'Partidos, box score y play-by-play.' },
        { name: 'Players', description: 'Jugadores.' },
        { name: 'Standings', description: 'Clasificación.' },
        { name: 'Predictions', description: 'Predicciones calibradas.' },
      ],
    },
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });

  app.addHook('onRoute', (route) => {
    if (route.url === '/health' || route.url === '/ping' || route.url.startsWith('/docs')) return;
    const schema = (route.schema ?? {}) as Record<string, unknown>;
    const response = (schema.response ?? {}) as Record<string, unknown>;
    const segment = route.url.split('/').filter(Boolean)[1] ?? 'meta';
    route.schema = {
      ...schema,
      tags: schema.tags ?? [TAG_BY_SEGMENT[segment] ?? 'Meta'],
      summary: schema.summary ?? `${route.method} ${route.url}`,
      response: {
        ...response,
        200: response['200'] ?? envelopeResponse,
        '4xx': response['4xx'] ?? errorResponse,
        '5xx': response['5xx'] ?? errorResponse,
      },
    } as typeof route.schema;
  });

  app.addHook('onSend', async (request, reply, payload) => {
    if (request.method === 'GET' && reply.statusCode === 200) {
      const isLive = request.url.startsWith('/v1/games');
      reply.header(
        'cache-control',
        `public, max-age=${isLive ? config.CACHE_TTL_LIVE : config.CACHE_TTL_FINAL}, stale-while-revalidate=600`,
      );
    }
    return payload;
  });

  app.setErrorHandler((error: { statusCode?: number; name?: string; message?: string }, request, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 500) request.log.error(error);
    reply.code(status).send({
      type: `https://sabermetria.dev/errors/${status >= 500 ? 'internal' : 'request'}`,
      title: error.name || 'Error',
      status,
      detail: status >= 500 ? 'Error interno' : (error.message ?? 'Error'),
      request_id: request.id,
    });
  });

  app.get('/health', { schema: { tags: ['Meta'], summary: 'Liveness' } }, async () => ({ ok: true }));
  app.get('/ping', { schema: { tags: ['Meta'], summary: 'Ping' } }, async () => ({ ok: true }));

  app.get(
    '/health/ready',
    { schema: { tags: ['Meta'], summary: 'Readiness: base conectada y con datos' } },
    async (_req, reply) => {
      const [row] = await sql<
        { teams: number; games: number; docs: number; last_fetch: string | null }[]
      >`
        select
          (select count(*) from core.teams)::int as teams,
          (select count(*) from core.games)::int as games,
          (select count(*) from ops.source_docs)::int as docs,
          (select max(fetched_at)::text from ops.source_docs) as last_fetch
      `;
      const ready = !!row && row.teams === 30;
      if (!ready) reply.code(503);
      return {
        ok: ready,
        teams: row?.teams ?? 0,
        games: row?.games ?? 0,
        source_docs: row?.docs ?? 0,
        last_fetch: row?.last_fetch ?? null,
      };
    },
  );

  app.get(
    '/openapi.json',
    { schema: { tags: ['Meta'], summary: 'Especificación OpenAPI 3.1' } },
    async () => app.swagger(),
  );

  await app.register(v1, { prefix: '/v1' });

  return app;
}
