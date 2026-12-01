# Plan — sabermetria-nba

** Slug:** `sabermetria-nba`
**Fecha:** 2026-11-30
**Ruta del proyecto:** `D:\Paginas web\sabermetria basketball NBA\`
**Ejecución:** `/build sabermetria-nba`

---

## 0. Los cuatro datos del rito

| Campo | Valor |
|---|---|
| **Qué quiero** | API + dashboard de sabermetría NBA completa con predicciones calibradas |
| **Sobre qué** | Datos abiertos de NBA: box scores, play-by-play, coordenadas de tiro, tracking agregado, calendario, lesiones |
| **En qué formato** | Monorepo TypeScript + Postgres + Fastify + Next.js, con Python confinado a modelos. Documentación en `/docs`. OpenAPI 3.1 versionado |
| **Con qué límite** | Solo fuentes gratuitas y open source. Nada de pago. 1 host de ingesta. v1 en 8 fases |

## 1. Documentos que gobiernan la obra

| Doc | Contiene | Lo lee quien |
|---|---|---|
| `brief.md` | Alcance, definición de "completo" y "fiable", límite legal | Todos |
| `docs/00-referencias.md` | Lectura de los 3 proyectos de casa y qué patrón se adopta | Todos |
| `docs/01-fuentes-datos.md` | Catálogo verificado de fuentes, licencias, límites, decisión | Ingesta |
| `docs/02-modelo-datos.md` | DDL, grano, IDs canónicos, crosswalks, 10 validaciones | Backend / datos |
| `docs/03-metricas.md` | Fórmula de cada métrica, insumos, dependencias, tolerancia | Datos / modelos |
| `docs/04-pipeline-api.md` | Ingesta, orquestación, contratos de API, paginación, caché | Backend |
| `docs/05-prediccion.md` | Features, modelos, validación walk-forward, calibración | Modelos |
| `docs/06-dashboard.md` | Páginas, componentes, estados, rendimiento, accesibilidad | Frontend |
| `docs/07-roadmap.md` | M0–M8, entregables por archivo, puertas de aceptación, estimación | Todos |

Si un doc contradice a otro, gana `docs/03-metricas.md` para fórmulas y `docs/02-modelo-datos.md` para estructura. Se corrige el otro doc en el mismo commit.

## 2. Orden de la obra (resumen)

```
M0  Contratos y verificación de fuentes        (sin código de producción)
M1  Ingesta histórica + validación             (datos crudos en Postgres)
M2  Métricas base y reconciliación             (números que cuadran con NBA.com)
M3  Métricas avanzadas                         (RAPM, shot quality, lineups)
M4  Predicción de partido                      (log loss, calibración)
M5  Simulación de temporada                    (odds de playoffs y título)
M6  API pública                                (OpenAPI, contrato, caché)
M7  Dashboard                                  (7 páginas)
M8  Operación                                  (incremental, SLO, alertas)
```

**Regla dura:** no se abre M(n+1) hasta que M(n) tenga su puerta de aceptación ejecutada y su salida pegada en `status.md`. Excepción: M6 y M7 pueden solaparse con M4/M5 usando datos congelados.

## 3. Arquitectura en una imagen

```
        ┌────────────── fuentes ──────────────┐
        │ cdn.nba.com  stats.nba.com  dataset  │
        │ ESPN(sdv)    Basketball-Ref          │
        └───────────────┬─────────────────────┘
                        │ adaptadores (1 por fuente, aislados)
                ┌───────▼────────┐
                │  ingestor TS   │  undici + backoff
                │                │  idempotente por game_id
                └───────┬────────┘
                        │
                ┌───────▼────────────┐
                │  ops.source_docs   │  crudo íntegro + sha256
                └───────┬────────────┘
                        │ normalización + identity + validación
                ┌───────▼────────────────────────────┐
                │ Postgres 16                        │
                │  core: games, pbp_events, shots    │
                │  agg: vistas materializadas        │
                │  ml: predictions, model_runs       │
                └───────┬────────────────────────────┘
                        │
        ┌───────────────┼────────────────┐
        │               │                │
  ┌─────▼─────┐  ┌──────▼──────┐  ┌──────▼──────┐
  │ Fastify   │  │ Python      │  │ Next.js 15  │
  │ /v1/*     │  │ RAPM + GBM  │  │ dashboard   │
  │ OpenAPI   │  │ (batch)     │  │ (RSC)       │
  └───────────┘  └─────────────┘  └─────────────┘
```

Un solo Postgres. Nada de Kafka, nada de Spark, nada de lakehouse. El volumen total estimado (30 temporadas × ~1.230 partidos × ~450 eventos) es ~17 M filas de play-by-play: Postgres lo mueve con índices correctos. Si algún día duele, se añade una capa de parquet/DuckDB para analítica — no antes.

## 4. Stack concreto

Decidido tras leer los proyectos de `D:\Proyectos de Software` (`docs/00`). Un toolchain, dos runtimes con frontera limpia.

| Capa | Elección | Por qué |
|---|---|---|
| Lenguaje principal | TypeScript (Node 20, ESM) | Ingesta, SQL, API y web en el mismo idioma |
| DB | PostgreSQL 16 en 5433 + migraciones SQL numeradas | Patrón `Api Street League Skateboarding SLS`; sin ORM |
| API | Fastify 5 + `@fastify/etag`, `rate-limit`, `swagger`, `swagger-ui` + zod | Plugins ya probados en casa; OpenAPI 3.1 nativo |
| Cliente HTTP | `undici` | Nativo, streaming, sin dependencias |
| Parseo | `csv-parse`, `zod` | CSV del bulk y validación de payloads |
| Métricas | Vistas SQL materializadas (`agg.*`) | Pace, ratings, four factors, TS% son agregaciones |
| Modelos | Python 3.12: `numpy`, `scipy.sparse`, `lightgbm`, `scikit-learn` | RAPM y GBM no caben en SQL. Escriben en `agg.impact`/`ml.*` y salen |
| Frontend | Next.js 15 (App Router) + TypeScript + Tailwind + shadcn/ui | RSC para datos, poco JS |
| Gráficas | Recharts + SVG propio para cancha | Cancha necesita control total |
| Tests | vitest (`apps/api`, `packages`) + `pytest` (`packages/models`) + Playwright | Cada runtime con su runner |
| Contrato | `openapi.json` versionado + `check:openapi` en CI | El spec es artefacto, no salida informal |
| CI | GitHub Actions: typecheck, test, check:openapi, migraciones, build | Puerta antes de merge |
| Hosting | Docker Compose en 1 VPS; ingesta desde IP residencial | stats.nba.com bloquea cloud |
| Caché | en proceso (`lru`) + cabeceras HTTP; sin Redis en v1 | Volumen pequeño; Redis solo si el p95 lo pide |

## 5. Puertas de aceptación (ejecutables, no opiniones)

| Fase | Comando de verificación | Umbral |
|---|---|---|
| M0 | `npm run db:migrate && npm run fixtures && npm run db:info` | 3 partidos cargados, migraciones limpias |
| M1 | `npm run audit:source` | partidos esperados = ingestados; ≥99 % 10/10 |
| M2 | `npm run verify:nba -- --season 2025` | ORtg/DRtg ±0.3 por 100; TS% ±0.1 pp |
| M3 | `npm run metrics:rating -- --split half` | corr split-half ≥0.70; λ por CV |
| M4 | `npm run models:backtest -- --seasons 2023-2026` | mejor que Elo en 3/3; pendiente de calibración 0.90–1.10 |
| M5 | `npm run models:simulate` | ΣP(título)=1.000±0.001; 30 equipos |
| M6 | `npm run check:openapi && npm test` | 0 diferencias; 100 % rutas conformes; p95 <200 ms |
| M7 | `npm run test:e2e` + Lighthouse | 7 rutas verdes; Perf ≥90, A11y ≥95 |
| M8 | `npm run db:info` + `/health/ready` 7 días | frescura <6 h en ≥95 % de los días |

## 6. Riesgos y su mitigación

| Riesgo | Prob. | Impacto | Mitigación |
|---|---|---|---|
| `stats.nba.com` bloquea la IP | Alta | Alto | Ingesta desde IP residencial; dataset bulk `shufinskiy/nba_data` para histórico; `cdn.nba.com` como primaria de partido |
| Crosswalk de IDs rompe (jugador traspasado, ID reciclado) | Media | Alto | Tabla de crosswalk con `confidence` y revisión manual de conflictos; nunca fuzzy-match sin marcar |
| Fuente de lesiones no fiable | Alta | Alto | Capa opcional aislada; el modelo reporta rendimiento con y sin lesiones; el dashboard muestra incertidumbre |
| Sobreajuste de modelos | Media | Alto | Walk-forward estricto, sin features post-partido, calibración OOF |
| Coste de cómputo del backfill | Baja | Medio | Bulk histórico (minutos) + incremental por fecha (segundos) |
| Legal / ToS | Media | Alto | Alcance personal; adaptadores intercambiables; sin redistribución comercial |
| Deriva silenciosa de métricas | Media | Medio | Golden dataset con 50 partidos verificados a mano; test de regresión numérica |

## 7. Estimación (humano + IA)

Formato: **trabajo de IA** (generación, iteración) + **trabajo humano/externo** (decisiones, accesos, revisión de criterio).

| Fase | IA | Humano/externo | Nota |
|---|---|---|---|
| M0 | 2–3 h | 30 min | Estructura, migraciones y fixtures |
| M1 | 8–12 h | 2–4 h (esperas de backfill, verificación) | El bulk reduce el backfill de días a minutos |
| M2 | 5–7 h | 1–2 h | Vistas SQL; el trabajo real es la reconciliación |
| M3 | 9–13 h | 2–3 h (juicio sobre si RAPM es plausible) | RAPM es el trozo matemáticamente delicado |
| M4 | 7–11 h | 1–2 h | El límite es la calidad de features, no el código |
| M5 | 3–5 h | 1 h | Monte Carlo es barato |
| M6 | 5–7 h | 1 h | Contratos + plugins ya probados en casa |
| M7 | 10–16 h | 3–5 h (revisión visual real) | El diseño exige ojo humano |
| M8 | 3–5 h | 2 h (7 días de observación) | La observación no se puede comprimir |

**Total:** 52–83 h de trabajo asistido + 14–21 h humanas. En calendario: **2–3 semanas** si las decisiones se toman el mismo día; el cuello de botella es M8 (7 días de observación) y la revisión visual.

## 8. Decisiones cerradas

| # | Decisión | Respuesta | Consecuencia |
|---|---|---|---|
| 1 | Alcance | **Personal / investigación** | Sin licencia comercial. Adaptadores aislados para poder cambiar de fuente el día que haga falta |
| 2 | Presupuesto | **0 €** | Nada de BallDontLie GOAT, Sportradar ni RapidAPI. Solo open source y endpoints abiertos |
| 3 | Stack | **TS + Fastify + Postgres + Next** (patrón de casa) | Python solo para modelos. Ver `docs/00` |
| 4 | Histórico | **1997→hoy para todo**; 1946–1996 solo box score si la fuente lo permite | Play-by-play y tiros desde 1997 |
| 5 | Lesiones | **Sin capa de lesiones en v1** | El modelo y el dashboard declaran `injury_data: unavailable` |
| 6 | Odds | **Sin odds en v1** (The Odds API requiere key y 500 req/mes; se verifica en M0) | Evaluación económica fuera de alcance; la calibración no la necesita |

**Queda abierto:** solo el nombre de dominio y el host definitivo. No bloquean M1.
