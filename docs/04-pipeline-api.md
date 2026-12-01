# 04 — Pipeline y API

Stack decidido tras leer los tres proyectos de casa (`docs/00`): **TypeScript + Fastify 5 + PostgreSQL 16**, con **Python confinado a los modelos**. Un solo toolchain para ingesta, métricas, API y web; un solo runtime de servicio.

---

## 1. Layout

```
sabermetria-nba/
├── apps/
│   ├── api/                  # Fastify 5
│   │   ├── src/app.ts        # plugins, hooks, error handler
│   │   ├── src/config.ts     # env validado con zod
│   │   ├── src/db/client.ts  # driver postgres
│   │   ├── src/routes/v1.ts
│   │   └── src/schemas/*.ts
│   └── web/                  # Next.js 15
├── db/migrations/            # 001_init.sql, 002_source_docs.sql, ...
├── scripts/                  # un script por tarea, todos en tsx
├── packages/
│   ├── ingest/               # adaptadores por fuente (TS)
│   ├── transform/            # normalización, crosswalk, validación (TS)
│   └── models/               # Python: rapm.py, shot_quality.py, margin.py, simulate.py
├── tests/                    # vitest + fixtures congelados
├── storage/                  # snapshots de backfill (git-lfs o ignorado)
├── docker-compose.yml
└── openapi.json              # artefacto versionado, generado por scripts/openapi.ts
```

## 2. Reparto de responsabilidades

| Capa | Lenguaje | Razón |
|---|---|---|
| Ingesta y normalización | TypeScript | Streaming de JSON/CSV, mismo runtime que la API, `COPY` directo |
| Métricas | **SQL** (vistas y materializaciones) | Pace, ratings, four factors, TS% son agregaciones; SQL es el lugar correcto |
| Cálculo pesado (RAPM, tiro, GBM, simulación) | Python | `scipy.sparse`, `LightGBM`, `numpy`. Escribe en `ml.*` y termina |
| API | TypeScript/Fastify | Plugin ecosystem ya probado en casa |
| Dashboard | TypeScript/Next | Un lenguaje para el front |

**Regla:** ningún proceso Python sirve HTTP. Se ejecuta por script, escribe en Postgres y sale. Si falla, la API sigue sirviendo el último resultado bueno.

## 3. Configuración

`src/config.ts` valida al arrancar (zod). Si falta algo, el proceso no levanta.

| Variable | Defecto | Uso |
|---|---|---|
| `DATABASE_URL` | — | Postgres |
| `PORT` | 3109 | Servidor |
| `PUBLIC_BASE_URL` | `http://localhost:3109` | OpenAPI servers |
| `LOG_LEVEL` | `info` | pino |
| `RATE_LIMIT` | 600 | req/min por IP o key |
| `CACHE_TTL_LIVE` | 30 | segundos, partido en curso |
| `CACHE_TTL_FINAL` | 3600 | partido finalizado |
| `CACHE_TTL_HIST` | 86400 | histórico |
| `API_KEYS` | vacío | `key:plan` separado por comas, o JSON |
| `INGEST_ALLOW_NETWORK` | `true` | `false` en CI de tests |
| `NBA_SEASON` | detectado | forzar temporada en scripts |

---

## 4. Ingesta

### 4.1 Fuente de verdad del crudo

Tabla `ops.source_docs` (patrón SLS): `source, url, http_status, fetched_at, sha256, body jsonb, unique(source, url, sha256)`.

- Toda respuesta se guarda **antes** de transformar.
- Si `sha256` ya existe, no se reprocesa.
- El cuerpo nunca se borra. Es la prueba de que un número existe.
- Sin carpeta `raw/`: un solo lugar, consultable con SQL.

### 4.2 Adaptadores

```ts
export interface Source {
  name: 'cdn_nba' | 'stats_nba' | 'nba_data_bulk' | 'bref' | 'bdl' | 'espn_sdv';
  fetch(task: Task, params: Params): Promise<SourceDoc>;
  normalize(doc: SourceDoc): Promise<Normalized[]>;
}
```

- Un adaptador no escribe en `core.*`.
- Un adaptador no conoce a otro.
- `normalize` es puro: mismo input → mismo output (test con fixture congelado).

### 4.3 Tareas

| Script | Fuente | Frecuencia | Ventana |
|---|---|---|---|
| `ingest:schedule` | cdn_nba | diaria 06:00 | temporada |
| `ingest:live` | cdn_nba | cada 2 min | ventana de partidos |
| `ingest:final` | cdn_nba + data_nba | al detectar `final` +20 min | partido |
| `ingest:aggregates` | stats_nba | 03:00 | temporada |
| `ingest:tracking` | stats_nba | semanal | temporada |
| `ingest:officials` | stats_nba | diaria | día siguiente |
| `ingest:bulk` | nba_data_bulk | una vez | 1997→2024 |

### 4.4 Backfill (el atajo que ahorra días)

`scripts/backfill.ts`:

1. Descarga `tar.xz` por temporada desde el índice `list_data.txt`.
2. Extrae con `tar` del sistema (Windows 10+ lo trae).
3. Transmite el CSV a `COPY` por lotes de 10.000 filas.
4. Registra cada archivo en `ops.source_docs` con su hash.
5. Deja pendientes los partidos que fallen validación para descarga individual.

Sin red en la API. Sin `sleep(1)` por partido. Sin 37.000 peticiones.

### 4.5 Idempotencia

- `pbp_events`, `shots`: `ON CONFLICT DO NOTHING`, comparando hash por partido. Si cambia: borrar las filas del partido e insertar en una transacción.
- `games`: solo se actualizan `state`, marcador y `periods`.
- `--force` exige `--game <id>`. Nunca `--force --all`.

---

## 5. API

### 5.1 Arranque

`src/app.ts` replica el patrón de casa:

- `@fastify/etag`, `@fastify/rate-limit`, `@fastify/swagger`, `@fastify/swagger-ui`.
- Hook `onRoute`: todo endpoint recibe tag, summary y esquema de respuesta (`200` y `4xx/5xx`) si no lo declara.
- Error handler único → `{type, title, status, detail}` (RFC 9457).
- `/health`, `/health/ready` (readiness = hay datos de la temporada y no hay migración pendiente), `/ping`, `/openapi.json`, `/docs`.
- Rutas bajo `/v1`.

### 5.2 Envoltorio

```json
{
  "data": [ ... ],
  "pagination": { "next_cursor": "eyJpZCI6MTIzfQ", "per_page": 25, "has_more": true },
  "meta": {
    "season_id": "2026-27",
    "season_type": "regular",
    "metrics_version": "2.1.7f3a2c",
    "computed_at": "2026-11-30T04:12:00Z",
    "coverage": "full",
    "missing": [],
    "sources": ["cdn_nba", "data_nba"],
    "request_id": "01J..."
  }
}
```

`pagination` se omite en recursos únicos. `coverage=partial` obliga a `missing[]` con motivo. **Nunca** `0` donde corresponde `null`.

### 5.3 Endpoints v1

| Método | Ruta | Parámetros | TTL |
|---|---|---|---|
| GET | `/v1/meta` | — | 300 |
| GET | `/v1/meta/sources` | — | 3600 |
| GET | `/v1/meta/coverage` | `season` | 300 |
| GET | `/v1/metrics/catalog` | — | 86400 |
| GET | `/v1/teams` | `conference`, `division` | 86400 |
| GET | `/v1/teams/:team_id` | — | 86400 |
| GET | `/v1/teams/:team_id/season/:season` | `season_type` | 3600 |
| GET | `/v1/teams/:team_id/games` | `season`, `limit`, `cursor` | 3600 |
| GET | `/v1/teams/:team_id/form` | `last=10` | 3600 |
| GET | `/v1/players` | `search`, `team_id`, `active`, `limit`, `cursor` | 86400 |
| GET | `/v1/players/:player_id` | — | 86400 |
| GET | `/v1/players/:player_id/season/:season` | `season_type` | 3600 |
| GET | `/v1/players/:player_id/games` | `season`, `limit`, `cursor` | 3600 |
| GET | `/v1/games` | `date`, `season`, `team_id`, `state`, `limit`, `cursor` | 30 / 3600 |
| GET | `/v1/games/:game_id` | — | 30 / 3600 |
| GET | `/v1/games/:game_id/pbp` | `period`, `team_id` | 3600 |
| GET | `/v1/games/:game_id/shots` | `team_id`, `player_id`, `zone` | 86400 |
| GET | `/v1/games/:game_id/possessions` | `team_id`, `garbage_time` | 86400 |
| GET | `/v1/games/:game_id/win-probability` | — | 30 |
| GET | `/v1/games/:game_id/four-factors` | — | 3600 |
| GET | `/v1/games/:game_id/lineups` | `min_possessions` | 3600 |
| GET | `/v1/lineups` | `season`, `team_id`, `min_possessions`, `sort` | 3600 |
| GET | `/v1/standings` | `season`, `as_of`, `conference` | 300 |
| GET | `/v1/leaderboards` | `metric`, `season`, `season_type`, `min_sample`, `limit` | 3600 |
| GET | `/v1/compare` | `team_a`, `team_b`, `last=10` | 3600 |
| GET | `/v1/predictions/games` | `date`, `team_id` | 30 |
| GET | `/v1/predictions/games/:game_id` | — | 30 |
| GET | `/v1/predictions/season/:season` | — | 3600 |
| GET | `/v1/playoffs/bracket` | `season` | 300 |

Solo lectura. Sin POST/PUT/DELETE en v1.

### 5.4 Paginación

Cursor keyset (`base64(id de la última fila)`), `per_page` 1–100 (25 por defecto). `has_more` explícito. Sin `offset`: se degrada y duplica filas al insertar.

### 5.5 Caché y ETag

- `ETag` generado por `@fastify/etag`; `If-None-Match` → `304`.
- `Cache-Control` según TTL de la tabla anterior.
- `Vary: x-api-key` cuando la respuesta cambia por plan.
- Caché en proceso (`lru`) para `meta`, catálogo y standings. Redis no entra en v1.

### 5.6 Cuotas

| Plan | Límite | Cómo |
|---|---|---|
| Anónimo | 60 rpm por IP | `@fastify/rate-limit` |
| Free key | 600 rpm | cabecera `x-api-key` |
| Interno | sin límite | loopback |

Keys: `API_KEYS=abc:free,def:internal` o tabla `ops.api_keys` (hash sha256 + salt). `429` con `Retry-After`.

### 5.7 Contrato

- `scripts/openapi.ts` exporta `openapi.json` (artefacto versionado).
- `scripts/check-openapi.ts` compara el spec generado con el archivo. CI falla si difieren.
- `schemathesis` corre contra una instancia sembrada.
- Breaking change = `/v2`. `/v1` se mantiene 90 días.

---

## 6. Scripts (un comando por tarea, todos en `package.json`)

| Comando | Qué hace |
|---|---|
| `db:up` | `docker compose up -d` (Postgres 16 en 5433) |
| `db:migrate` | aplica `db/migrations/*.sql` en orden |
| `db:info` | conteos, tamaño, última ingesta |
| `fixtures` | carga 3 partidos de referencia (1997, 2014, 2026) |
| `ingest` | incremental del día |
| `ingest:bulk --from 1997 --to 2024` | backfill histórico |
| `audit:source` | imprime conteos reales del corpus y detecta huecos |
| `identity` | resuelve equipos/jugadores canónicos y reporta conflictos |
| `validate` | las 10 validaciones de `docs/02` §7 |
| `metrics:team` | refresca vistas `agg.team_*` |
| `metrics:player` | refresca `agg.player_*` |
| `metrics:rating` | corre `packages/models/rapm.py` y carga `agg.impact` |
| `metrics:shots` | corre el modelo de tiro y carga `agg.shot_quality` |
| `models:train` | entrena margen/total, registra en `ml.model_runs` |
| `models:predict` | genera predicciones del día |
| `models:simulate` | Monte Carlo de temporada |
| `openapi` / `check:openapi` | exporta / verifica el contrato |
| `export:static` | snapshot JSON para el dashboard estático opcional |
| `backup` | `pg_dump` comprimido |
| `api` | arranca Fastify |
| `web:dev` / `web:build` | Next.js |
| `test` / `typecheck` / `lint` | vitest, tsc, eslint |
| `sync` | `ingest && validate && identity && metrics:* && models:predict` |

---

## 7. Observabilidad y seguridad

| Señal | Dónde |
|---|---|
| Frescura | `GET /health/ready`: última escritura por tabla, partidos pendientes, checks fallidos |
| Latencia | hook `onResponse` → pino + histograma |
| Errores de tarea | `ops.ingest_runs`; alerta a los 3 fallos consecutivos |
| Deriva | comparación diaria de 20 métricas clave (±10 % → aviso) |
| Cobertura | `audit:source` diario; el número se publica en `/v1/meta/coverage` |

- Sin datos personales. Sin cookies. Sin analytics.
- API keys hasheadas, mostradas una vez.
- CORS solo al dominio del dashboard.
- Toda entrada validada con zod en el schema de ruta. Cero SQL concatenado.
- `LIMIT` obligatorio en toda consulta de lista.
