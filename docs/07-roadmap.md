# 07 — Roadmap ejecutable

Cada fase se cierra con su comando de aceptación **ejecutado** y la salida pegada en `status.md`. Sin eso, la fase no está cerrada.

Stack: TypeScript + Fastify 5 + Postgres 16 + Next.js 15; Python solo para modelos (`docs/00`, `docs/04` §2).

Notación: `IA` = horas de trabajo asistido; `H` = horas humanas/externas (decisiones, revisión, esperas).

---

## M0 — Contratos y fuentes (medio día)

**Objetivo:** repositorio que arranca, migraciones aplicadas y fixtures congelados antes de transformar nada.

| # | Tarea | Archivos | Verificación |
|---|---|---|---|
| 0.1 | Proyecto TS (Node 20, ESM) + scripts de `package.json` | `package.json`, `tsconfig.json` | `npm run typecheck` |
| 0.2 | Postgres 16 en 5433 | `docker-compose.yml` | `npm run db:up && npm run db:info` |
| 0.3 | Migración `001_init`: `ops` (source_docs, sources, ingest_runs, data_quality, api_keys) y luego `core` | `db/migrations/001_init.sql` | `npm run db:migrate` |
| 0.4 | Seeds: 30 equipos, temporadas 1946→2027, `external_ids` exactos | `db/seeds/*.sql` | `select count(*) from core.teams` = 30 |
| 0.5 | Catálogo `ops.sources` con las 8 fuentes de `docs/01` y su estado real | `db/seeds/sources.sql` | `select id,status from ops.sources` |
| 0.6 | Fixtures: 3 partidos congelados (1997, 2014, 2026) con PBP, tiros y box | `tests/fixtures/`, `scripts/fixtures.ts` | sha256 en `tests/fixtures/manifest.json` |
| 0.7 | Config validada con zod; falla al arrancar si falta `DATABASE_URL` | `apps/api/src/config.ts` | `npm run api` sin env → error claro |
| 0.8 | Revisar `LICENSE` de `shufinskiy/nba_data` y `basketball_reference_web_scraper` | nota en `docs/01` | decisión escrita |
| 0.9 | Verificar The Odds API (free 500/mes) o declararla no disponible | nota en `docs/01` | decisión escrita |

**Aceptación:** `npm run db:migrate` limpio, `npm run fixtures` carga 3 partidos, `npm run db:info` muestra conteos.

**Estimación:** IA 2–3 h · H 30 min.

---

## M1 — Ingesta histórica y validación

| # | Tarea | Archivos | Verificación |
|---|---|---|---|
| 1.1 | Interfaz `Source` y adaptador `cdn_nba` (schedule, scoreboard, box, pbp) | `packages/ingest/cdn-nba.ts` | fixture → esquema zod |
| 1.2 | Adaptador `nba_data_bulk`: descarga `tar.xz`, extrae, mapea columnas | `packages/ingest/bulk.ts` | 1 temporada cargada |
| 1.3 | Todo payload a `ops.source_docs` antes de transformar, con dedupe por hash | `packages/ingest/store.ts` | 2ª descarga no inserta |
| 1.4 | Normalizador de eventos: `EVENTNUM`→`seq` global, reloj→segundos, marcador acumulado | `packages/transform/events.ts` | test con el partido de 1997 |
| 1.5 | Tiros desde PBP: coordenadas, zona, tipo | `packages/transform/shots.ts` | 100 tiros del fixture con zona correcta |
| 1.6 | `identity`: crosswalk NBA/BDL/BR con `confidence` y conflictos listados | `scripts/identity.ts` | 0 IDs `exact` duplicados; conflictos en informe |
| 1.7 | Posesiones y stints | `packages/transform/possessions.ts` | 5 partidos: `abs(poss_home−poss_away) ≤ 2` |
| 1.8 | Carga por lotes `COPY` + reintentos + candado por partido | `packages/transform/load.ts` | 1 temporada < 2 min |
| 1.9 | Las 10 validaciones de `docs/02` §7 | `scripts/validate.ts` | reporte por partido |
| 1.10 | `audit:source`: conteos reales, huecos por fecha y por temporada | `scripts/audit-source.ts` | imprime 0 huecos inexplicados |
| 1.11 | Backfill 1997→2024 + temporada actual | — | `ops.data_quality` ≥99 % en verde |

**Aceptación:** `npm run audit:source` → partidos esperados = partidos ingestados ±0; ≥99 % de partidos 10/10.

**Estimación:** IA 8–12 h · H 2–4 h.

---

## M2 — Métricas base y reconciliación

| # | Tarea | Archivos | Verificación |
|---|---|---|---|
| 2.1 | Vistas de posesión, pace, ORtg, DRtg, net | `db/migrations/005_views_team.sql` | media de liga plausible |
| 2.2 | Vistas de four factors + índice compuesto | ídem | test de la constante `0.533854` |
| 2.3 | Vistas de jugador (TS, USG, AST%, TOV%, TRB%, PIE) | `db/migrations/006_views_player.sql` | 5 jugadores vs Basketball-Reference |
| 2.4 | Ratings ajustados por rival + SRS | `db/migrations/007_views_adjusted.sql` | corr(`AdjORtg`,`ORtg`) > 0.98 |
| 2.5 | Perfil de tiro por zona | `db/migrations/008_views_shooting.sql` | suma de zonas = FGA |
| 2.6 | Situacionales: clutch, garbage time, transición, segunda oportunidad | `packages/transform/situational.ts` | definiciones en constantes con test |
| 2.7 | Refresco idempotente de `agg.*` | `scripts/metrics-team.ts`, `metrics-player.ts` | dos ejecuciones seguidas, mismos números |
| 2.8 | `verify --vs nba.com` | `scripts/verify-nba.ts` | reporte de diferencias por equipo |

**Aceptación:** ORtg/DRtg por equipo ±0.3 por 100 frente a NBA.com; TS% ±0.1 pp; `agg.team_season` = suma de `agg.team_game`.

**Estimación:** IA 5–7 h · H 1–2 h.

---

## M3 — Métricas avanzadas (Python)

| # | Tarea | Archivos | Verificación |
|---|---|---|---|
| 3.1 | Matriz dispersa de posesiones para RAPM | `packages/models/rapm.py` | 1 temporada en <60 s |
| 3.2 | Ridge con λ por CV agrupada por partido | ídem | λ estable entre folds |
| 3.3 | Bootstrap de intervalos + split-half | ídem | corr ≥0.70 |
| 3.4 | xRAPM con prior de box score | ídem | rookie con <300 poss no explota |
| 3.5 | Modelo de tiro LightGBM + isotónica | `packages/models/shot_quality.py` | calibración por bucket ±2 pp |
| 3.6 | `SQ` y `SM` por equipo y jugador | ídem | split-half de SM ≥0.5 |
| 3.7 | Lineups con shrinkage (k calibrado por CV) | `scripts/metrics-lineups.ts` (SQL) | `k` documentado en `agg.metric_params` |
| 3.8 | BPM / VORP y test contra referencia | `packages/models/bpm.py` | corr ≥0.99 o se renombra |
| 3.9 | Contraste de RAPM con hoopR | `scripts/validate-rapm.py` | informe escrito de la diferencia |
| 3.10 | Carga de resultados en `agg.impact`, `agg.shot_quality` | ídem | `npm run metrics:rating` idempotente |

**Aceptación:** `npm run metrics:rating` → corr split-half ≥0.70; el informe de contraste existe y explica la diferencia.

**Estimación:** IA 9–13 h · H 2–3 h.

---

## M4 — Predicción de partido

| # | Tarea | Archivos | Verificación |
|---|---|---|---|
| 4.1 | Elo 538-style con MOV y regresión entre temporadas | `packages/models/elo.py` | log loss histórico registrado |
| 4.2 | Baseline `AdjNet` con decaimiento | `packages/models/baseline.py` | MAE margen registrado |
| 4.3 | Feature store con `as_of` obligatorio | `packages/models/features.py` | test que rechaza `timestamp > as_of` |
| 4.4 | Regresor de margen (LightGBM Huber) | `packages/models/margin.py` | MAE ≤10.5 |
| 4.5 | σ por quantile regression | ídem | cobertura P10–P90 ≈ 80 % |
| 4.6 | Probabilidad derivada de la distribución | ídem | coherencia margen↔probabilidad |
| 4.7 | Regresor de total | `packages/models/total.py` | MAE 17–19 |
| 4.8 | Backtest walk-forward + informe por segmento | `packages/models/backtest.py` | 3/3 temporadas mejor que Elo |
| 4.9 | Inferencia: bootstrap de bloques, IC, BH-FDR, ECE | `packages/models/inference.py` | mejora con IC y q, o se declara empate |
| 4.10 | Registro `ml.model_runs` + champion/challenger | `scripts/models-train.ts` | una sola fila `is_active` |

**Aceptación:** `npm run models:backtest -- --seasons 2023-2026` → log loss mejor que Elo en 3/3, ECE <0.03, informe segmentado e inferencia generados.

**Estimación:** IA 7–11 h · H 1–2 h.

---

## M5 — Simulación de temporada

| # | Tarea | Archivos | Verificación |
|---|---|---|---|
| 5.1 | Muestreo de fuerza desde la posterior | `packages/models/simulate.py` | varianza de `AdjNet` respetada |
| 5.2 | Calendario restante con resultados reales fijados | ídem | partidos jugados no se simulan |
| 5.3 | Desempates oficiales con marca de aproximación | ídem | casos de 2023 reproducidos |
| 5.4 | Play-in y bracket | ídem | 30 equipos, ΣP(título)=1 |
| 5.5 | 10.000 réplicas vectorizadas | ídem | <30 s |
| 5.6 | Rutas `/v1/predictions/season/:season` y `/v1/playoffs/bracket` | `apps/api/src/routes/v1.ts` | respuesta <300 ms desde caché |

**Aceptación:** `npm run models:simulate` → ΣP(título)=1.000±0.001; 30 equipos; informe guardado.

**Estimación:** IA 3–5 h · H 1 h.

---

## M6 — API

| # | Tarea | Archivos | Verificación |
|---|---|---|---|
| 6.1 | `app.ts`: plugins etag, rate-limit, swagger, swagger-ui; hook `onRoute` | `apps/api/src/app.ts` | `/docs` carga |
| 6.2 | Error handler RFC 9457 + `requestId` | ídem | test de 404 y 500 |
| 6.3 | Envoltorio `{data, pagination, meta}` y helpers | `apps/api/src/lib/envelope.ts` | test de esquema |
| 6.4 | 30 rutas de `docs/04` §5.3 | `apps/api/src/routes/v1.ts` | OpenAPI con 30 paths |
| 6.5 | Paginación keyset | `apps/api/src/lib/pagination.ts` | última página sin `next_cursor` |
| 6.6 | TTL por tipo + `Vary` por credencial | ídem | test 304 |
| 6.7 | Cuotas por IP y por key | ídem | 429 con `Retry-After` |
| 6.8 | `scripts/openapi.ts` + `check-openapi.ts` | `scripts/` | CI falla si el spec difiere |
| 6.9 | `schemathesis` contra instancia sembrada | `tests/contract/` | 100 % verde |
| 6.10 | `keys` CLI + `ops.api_keys` | `scripts/keys.ts` | key hasheada, se muestra una vez |

**Aceptación:** `npm run check:openapi` sin diferencias; `npm test` verde; p95 <200 ms con caché caliente.

**Estimación:** IA 5–7 h · H 1 h.

---

## M7 — Dashboard

| # | Tarea | Archivos | Verificación |
|---|---|---|---|
| 7.1 | Next.js + Tailwind + tokens de `docs/06` §2.1 | `apps/web/app/globals.css` | claro/oscuro |
| 7.2 | Cliente tipado desde `openapi.json` | `apps/web/lib/api.ts` | sin `any` |
| 7.3 | `/` Slate + `DataHealthStrip` | `apps/web/app/page.tsx` | E2E con 5 partidos |
| 7.4 | `/games/[id]` + WinProbChart + ShotChart | `apps/web/components/game/*` | cancha con datos reales |
| 7.5 | `/teams/[id]` + matriz de lineups | `apps/web/app/teams/[id]/page.tsx` | heatmap legible |
| 7.6 | `/players/[id]` + splits y proyección | `apps/web/app/players/[id]/page.tsx` | P10–P90 visibles |
| 7.7 | `/standings` con odds de simulación | `apps/web/app/standings/page.tsx` | Σ probabilidades coherente |
| 7.8 | `/model` + curva de calibración + IC/q | `apps/web/app/model/page.tsx` | lee `ml.model_runs` |
| 7.9 | `/data` + catálogo de fuentes y métricas | `apps/web/app/data/page.tsx` | checks fallidos enlazan al partido |
| 7.10 | `MetricValue` con popover de trazabilidad | `apps/web/components/MetricValue.tsx` | toda métrica lo usa |
| 7.11 | Playwright E2E + axe | `tests/e2e/` | 0 violaciones críticas |
| 7.12 | Lighthouse | — | Perf ≥90, A11y ≥95 |

**Aceptación:** `npm run test:e2e` verde en 7 rutas; Lighthouse cumple; ninguna gráfica sin tabla alternativa.

**Estimación:** IA 10–16 h · H 3–5 h.

---

## M8 — Operación

| # | Tarea | Archivos | Verificación |
|---|---|---|---|
| 8.1 | Scheduler de `docs/04` §4.3 | `scripts/scheduler.ts` | tareas registradas |
| 8.2 | Alertas: 3 fallos seguidos, cobertura <99 %, frescura >6 h | `scripts/ops-alerts.ts` | prueba forzando un fallo |
| 8.3 | `pg_dump` diario + restauración probada | `scripts/backup.ts` | restaurar en base temporal |
| 8.4 | CI: typecheck, test, check:openapi, migraciones | `.github/workflows/ci.yml` | pipeline verde |
| 8.5 | Runbook: fuente caída, crosswalk roto, partido en cuarentena | `docs/RUNBOOK.md` | 3 escenarios escritos |
| 8.6 | 7 días de observación | — | ≥95 % de días con frescura <6 h |

**Aceptación:** `npm run db:info` y `/health/ready` durante 7 días con frescura <6 h en ≥95 %.

**Estimación:** IA 3–5 h · H 2 h + 7 días de calendario (no comprimibles).

---

## Orden de ataque

```
Día 1     M0
Día 2-3   M1 (backfill en background mientras se escriben las vistas)
Día 4     M2
Día 5-6   M3
Día 7-8   M4
Día 9     M5
Día 10-11 M6
Día 12-15 M7
Día 16-22 M8 (observación solapada)
```

**Total:** 52–83 h de IA + 14–21 h humanas, 2–3 semanas de calendario. Sube respecto al plan anterior porque el stack de casa añade trabajo real (migraciones SQL, contrato OpenAPI, identity). A cambio, se hereda un patrón que ya funciona.

## Definición de "terminado"

1. `brief.md` §2 y §3 cumplidos y medidos.
2. Las 8 puertas de aceptación ejecutadas, con salida en `status.md`.
3. `docs/` coherente con el código; si divergen, se corrige el doc en el mismo commit.
4. El dashboard abre un partido y llega hasta el evento de play-by-play que sostiene el número.
5. `/data` muestra la verdad, incluida la parte fea.
