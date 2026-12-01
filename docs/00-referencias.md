# 00 — Lectura de los proyectos de referencia

Lectura descriptiva de `D:\Proyectos de Software\`, hecha el 2026-11-30. No se copia código: se copian **decisiones**. Lo que se adopta, lo que se rechaza y por qué.

---

## 1. `Proyecto Sabermetria` — motor predictivo de fútbol ("Professor Pigskin's")

**Qué es.** Motor estadístico offline en Python puro: Dixon-Coles con decaimiento temporal + XGBoost, híbrido 50/50. 87.224 partidos, 39 competiciones, 19 temporadas. Valida con walk-forward estricto y publica una web estática en GitHub Pages: sin backend, sin claves API, sin red en runtime.

**Cómo está construido.** `sabermetria/` (ingest, ratings, model, backtest, inference, benchmark, live, sources, stats, export, cli) → `site/data/*.json` → web estática. `daily.yml` descarga resultados y commitea solo dos JSONL; `pages.yml` reconstruye y publica.

**Qué se adopta.**

| Patrón | Por qué |
|---|---|
| `sources.py`: catálogo con `id, name, sports, url, auth, cadence, license, status, notes` | Es exactamente el contrato de procedencia que necesita el panel `/data`. Se replica como tabla `ops.sources` + `GET /v1/meta/sources` |
| `inference.py`: bootstrap de bloques semanales, IC95 %, p unilateral, Benjamini-Hochberg, Brier Skill Score, descomposición de Murphy, ECE | Convierte "mejoró" en una afirmación defendible. Se adopta entero para comparar modelos |
| Walk-forward por temporada + baselines obligatorios (frecuencia histórica, "local siempre gana") | El protocolo de validación de `docs/05` ya lo exigía; esto lo confirma como norma de casa |
| Regla "solo se publican ligas con ≥200 partidos de test y q≤0,05" | Se traduce a: solo se publican métricas con muestra mínima y control de multiplicidad |
| `build` reproducible desde caché, sin red | El serving nunca llama a una fuente externa. Se mantiene |
| Higiene: `config/` ignorado, secretos rotados, CSP, Actions por SHA | Se hereda la política de seguridad |

**Qué se rechaza.**

- La web estática sin API: no cubre el requisito de API pública.
- El monolito legado (`sistema_multiagente`, `src/`, `tools/`): el propio plan lo declara no reparable.
- Los vicios documentados en `PLAN_MAESTRO.md` §1 como lista negra: confianza hardcodeada (0.92), prior uniforme presentado como certeza, "evaluado" sin evaluar, Dixon-Coles invertido, división por cero, CV aleatoria sobre serie temporal, `.pkl` no reproducibles, Monte Carlo sin semilla, código que escribe PNG al importar. Cada uno tiene su test en `docs/07` para no repetirlo.

**Corroboración útil.** Su catálogo ya lista `nba-stats`, `balldontlie` y `espn`, y anota que ESPN devolvió 403 desde este entorno. Coincide con la verificación de `docs/01` §2.7: no es un fallo puntual.

---

## 2. `Api openfootball` — API comercial de fútbol (Node/Express)

**Qué es.** API unificada sobre 14 repositorios CC0 de openfootball: 168.000 partidos, 585 competiciones, 1888–2026. Express + ETL + caché Redis/KV + tiers de suscripción + OpenAPI 3.1. Desplegada como Actor de Apify y publicada en RapidAPI.

**Qué se adopta.**

| Patrón | Dónde aterriza |
|---|---|
| Envoltorio `{ data, pagination, meta }` | `docs/04` §3.1 |
| Taxonomía de endpoints derivados: `/teams/:id/stats`, `/teams/:id/form`, `/competitions/:id/standings`, `/compare?team_a&team_b` | `docs/04` §3.2: `form` → últimos N, `compare` → H2H, `standings` → clasificación |
| `/health` + `/health/ready` (liveness vs readiness con datos cargados) | `docs/04` §5 |
| `scripts/sync-data` + `scripts/validate-data` separados | `scripts/ingest.ts` + `scripts/audit-source.ts` |
| Snapshot validado horneado en la imagen (`deploy-data/`) para no sincronizar al arrancar | Backfill histórico como artefacto versionado, no como proceso en cada deploy |
| `openapi:export` como script + spec versionada | `scripts/openapi.ts` + `check-openapi.ts` en CI |
| Provisionar keys por entorno (`API_KEYS=key:tier`) además de tabla | `docs/04` §3.5 |
| Caché con TTL configurable y cabecera `Vary` por credencial | Se mantiene, sin Redis en v1 |

**Qué se rechaza.**

- Express: se usa Fastify (el otro proyecto de casa ya lo hace, y trae etag/rate-limit/swagger como plugins).
- Apify, RapidAPI y los tiers de pago: el alcance es personal y sin gasto.
- Redis: con 30 equipos y una temporada en memoria, no hace falta. Se añade si el p95 lo pide.
- Paginación por `page/offset`: se mantiene cursor (keyset) porque los datos crecen por delante.

---

## 3. `Api Street League Skateboarding SLS` — sabermetría con API (Fastify + Postgres)

**Qué es.** API de dato atómico + sabermetría de SLS: 44 eventos 2018–2026. TypeScript + Fastify 5 + Postgres (`postgres` driver) + Zod + Vitest. Migraciones SQL numeradas, `extra jsonb` en toda tabla, ingesta transaccional idempotente por evento, resolución de identidad, métricas con n e intervalo, OpenAPI generado y verificado.

**Es el molde directo de este proyecto.** Se adopta la estructura completa:

| Pieza | Qué hace | En nuestro repo |
|---|---|---|
| `source_docs` (`source, url, http_status, fetched_at, sha256, body jsonb`) | Guarda el crudo íntegro y deduplica por hash | `ops.source_docs` — sustituye a la carpeta `raw/` |
| `extra jsonb not null default '{}'` en toda tabla | "Nada se descarta" | Todas las tablas de `docs/02` |
| `migrations/00N_*.sql` + `scripts/migrate.ts` | Esquema versionado sin ORM | `db/migrations/` + `scripts/migrate.ts` |
| `scripts/audit-source.ts` | Imprime los conteos reales del corpus y detecta huecos | `audit:source` |
| `scripts/identity.ts` | Resuelve personas/equipos canónicos y reporta conflictos | `identity` (crosswalk NBA/BDL/BR) |
| `scripts/metrics-*.ts` | Métricas en pasos separados y auditables | `metrics:team`, `metrics:player`, `metrics:rating` |
| `005_views.sql`, `009_panel_metrics.sql` | Métricas en vistas SQL, no en código disperso | Vistas `agg.*` |
| `scripts/openapi.ts` + `check-openapi.ts` | El contrato se exporta y se compara en CI | Igual |
| `src/app.ts` con `onRoute` que inyecta esquema, tag y respuesta de error | Ningún endpoint indocumentado | Igual |
| `/health`, `/ping`, `/openapi.json`, `/v1/meta` | Convención de metadatos | Igual |
| Errores `{type, title, status, detail}` (RFC 9457) | Contrato de error estable | Igual |
| `@fastify/etag`, `@fastify/rate-limit`, `@fastify/swagger` | Lo que necesitábamos, ya probado | Igual |
| `config.ts` con env validado por Zod | Falla al arrancar, no en la primera petición | Igual |
| `backup.ts`, `db-info.ts`, `refresh.ts` | Operación diaria resuelta | `scripts/backup.ts`, `db-info.ts`, `refresh.ts` |

**Qué se rechaza.**

- Su modelo de dominio (eventos, rondas, paneles de jueces): no aplica.
- `@neon/config` y el despliegue en Neon: Postgres local o VPS. Sin dependencia de un proveedor.
- `cookies.txt` y scripts de OCR/ASR: son de su dominio, no del nuestro.

---

## 4. Consecuencias sobre el plan

1. **Lenguaje principal: TypeScript.** Ingesta, métricas en SQL, API y dashboard en un solo toolchain. Se evita el doble runtime innecesario.
2. **Python queda confinado a los modelos** (`packages/models/*.py`): RAPM, xRAPM, modelo de tiro, GBM, Monte Carlo. Escribe en `ml.*`; nunca sirve peticiones.
3. **El crudo vive en Postgres** (`ops.source_docs`), no en una carpeta. Un solo lugar, con hash y deduplicación.
4. **`extra jsonb` en todas las tablas.** Un cambio de esquema de la NBA no obliga a migrar: primero se guarda, después se modela.
5. **Métricas en SQL siempre que se pueda.** Solo lo que no cabe en SQL (ridge disperso, LightGBM) va a Python.
6. **El contrato OpenAPI es un artefacto del repo** y CI falla si diverge del código.
7. **El panel `/data` se alimenta de `ops.sources`**, con el mismo formato del catálogo de Professor Pigskin.

Nada de esto es nuevo: es lo que ya funciona dos carpetas más allá. Se reutiliza el patrón, no se reinventa.
