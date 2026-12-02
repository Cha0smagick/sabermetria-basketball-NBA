# Sabermetría NBA

Dato atómico y sabermetría completa de la NBA, con API pública y dashboard. Sin datos inventados: lo que falta se declara.

**Estado:** M0 cerrado. Ingesta de partidos por `cdn.nba.com`, esquema completo en Postgres, API de lectura y validaciones por partido funcionando con datos reales.

## Arranque

```powershell
npm install
copy .env.example .env
npm run db:up          # Postgres 16 en localhost:5433
npm run db:migrate     # esquema + seeds (30 equipos, 81 temporadas, fuentes)
npm run fixtures       # 3 partidos reales: box score + play-by-play
npm run validate       # 6 validaciones por partido
npm run api            # http://localhost:3109
```

Abre `http://localhost:3109/docs` para Swagger UI.

## Comandos

| Comando | Qué hace |
|---|---|
| `db:up` / `db:down` | Postgres 16 en Docker (puerto 5433) |
| `db:migrate` | aplica `db/migrations/*.sql` y los seeds |
| `db:info` | conteos, tamaño y cobertura |
| `backfill` | ingesta todos los partidos finalizados de la temporada desde el calendario oficial |
| `fixtures` | ingesta 3 partidos de referencia |
| `validate` | 6 checks por partido, con `run_id` |
| `site` | genera `site/data/*.json` (ratings, jugadores, predicciones) |
| `refresh` | `backfill && validate && site` — un comando para actualizar la web |
| `audit:source` | auditoría del corpus y de las fuentes |
| `openapi` / `check:openapi` | exporta el contrato y verifica que coincide con el código |
| `test` / `typecheck` | vitest / tsc |
| `api` | servidor Fastify en 3109 |

## Web pública

`site/` es estática y se publica en GitHub Pages con `.github/workflows/pages.yml`.

**Todo corre en la nube.** Desde el runner de GitHub, `cdn.nba.com` responde 200 (`stats.nba.com` da timeout), así que no hace falta nada local:

| Workflow | Cuándo | Qué hace |
|---|---|---|
| `refresh.yml` | 10:00 y 22:00 UTC, o manual | Postgres efímero → ingesta → validación → métricas → cuotas → commit → **deploy de Pages** |
| `odds.yml` | cada 30 min, o manual | cuotas de Betplay (Kambi) → commit → deploy si cambian |
| `pages.yml` | cada push local | publica `site/` |
| `probe.yml` | manual | comprueba qué fuentes responden desde el runner |

El marcador en vivo va por el Worker de Cloudflare (15 s), independiente de los workflows.

> Un push hecho con `GITHUB_TOKEN` no dispara otros workflows. Por eso `refresh.yml` despliega Pages él mismo en vez de confiar en `pages.yml`.

**Páginas** (router por hash, sin framework):

| Ruta | Contenido |
|---|---|
| `#/` | predicciones del día, dispersión ataque vs defensa, tabla |
| `#/teams` | los 30 equipos con Net, ORtg/DRtg, four factors, Elo |
| `#/team/:id` | gráfica de margen (15 partidos), four factors vs liga, mapa de tiro, calendario con enlaces, roster |
| `#/compare?a=&b=` | selector de dos equipos, predicción, barras comparadas, distribución del margen, H2H |
| `#/game/:id` | previa con probabilidad/margen/total, o box score si ya se jugó |
| `#/players` | líderes con enlaces a su equipo |
| `#/player/:id` | foto oficial, zonas de tiro con PPS/xPPS, mapa de tiro, últimos 10 partidos y carrera |
| `#/model` | Brier walk-forward, σ, fórmula y límites |
| `#/data` | cobertura, checks, cuarentena y fuentes |

Los datos viven en `site/data/`:

| Archivo | Contenido |
|---|---|
| `meta.json` | temporada, cobertura, checks, medias de liga |
| `teams.json` | récord, ratings, four factors, Elo, percentiles |
| `team-{id}.json` | últimos 15 partidos, rejilla de tiros, roster |
| `games.json` | 295 partidos con box por equipo |
| `predictions.json` | próximos partidos con p, margen, total, P10–P90 |
| `players.json` | líderes |
| `model.json`, `sources.json`, `shots-league.json` | modelo, fuentes, referencia de tiro |

Gráficas en SVG propio (sin dependencias): línea de margen, dispersión, barras comparadas, mapa de tiro sobre media cancha y curva normal del margen con la zona de victoria sombreada.

Flujo: `npm run refresh` en local (IP residencial) y push. Pages solo sirve el snapshot; no ejecuta la ingesta. Un workflow que scrapee desde GitHub Actions se romperá el día que NBA.com bloquee el rango del runner.

### Marcador en vivo

`cdn.nba.com` manda `access-control-allow-origin: https://www.nba.com`: el navegador **no** puede leerlo desde GitHub Pages. Dos niveles:

| Nivel | Cómo | Frescura |
|---|---|---|
| Base (activo) | `.github/workflows/live.yml` corre cada 10 min, escribe `site/data/live-live.json` y Pages lo publica. El dashboard lo consulta cada 60 s | ~10 min |
| **Directo (activo)** | Worker `sabermetria-live.magiacaoticapractica.workers.dev` (`workers/live-proxy.js`): lee ESPN desde el edge de Cloudflare y sirve JSON con CORS. El dashboard lo consulta cada 15 s | ~15 s |

El CDN de la NBA responde 403 a las IPs de Cloudflare (Akamai), así que el Worker usa ESPN y normaliza el marcador. El dashboard casa por abreviaturas (`WSH→WAS`, `SA→SAS`, `NY→NYK`).

El dashboard calcula la probabilidad **en vivo** a partir del marcador, el reloj y el margen previo. Es una aproximación declarada, no un modelo de estado entrenado.

**Sitio:** `https://cha0smagick.github.io/sabermetria-basketball-NBA/`

## Endpoints

```
GET /health              liveness
GET /health/ready        base conectada + 30 equipos
GET /openapi.json        OpenAPI 3.1
GET /docs                Swagger UI

GET /v1/meta             versión, temporada, etapa
GET /v1/meta/sources     catálogo de fuentes con licencia y estado
GET /v1/teams            ?conference=&division=
GET /v1/teams/:id        + récord
GET /v1/games            ?date=&team_id=&limit=&cursor=
GET /v1/games/:id        + box score + coverage
GET /v1/games/:id/pbp    play-by-play
```

Toda respuesta: `{ data, pagination?, meta }`. `meta` declara `coverage`, `computed_at`, `metrics_version` y las fuentes.

## Arquitectura

Un solo Postgres. Ingesta y API en TypeScript; Python queda para los modelos (RAPM, tiro, GBM) en `packages/models/`.

```
cdn.nba.com ──► packages/ingest ──► ops.source_docs (crudo + sha256)
                                          │
                                          ▼
                              core.*  (games, pbp_events, box)
                                          │
                                          ▼
                              agg.*   (vistas materializadas, M2)
                                          │
                              Fastify /v1 ──► Next.js (M7)
```

El crudo se guarda **antes** de transformar. Cada fila derivada apunta a su `source_doc_id`. Sin esa cadena, un número no existe.

## Validaciones (corren por partido)

1. `score_from_pbp` — el último evento del PBP cuadra con el marcador final.
2. `team_box_rows` — dos filas de box por partido.
3. `minutes_sum` — minutos de jugadores = 240 + 25·OT por equipo.
4. `box_points` — `2·FGM + 3PM + FTM = PTS`.
5. `pbp_seq_contiguous` — `seq` de 1 a N sin huecos.
6. `pbp_fgm_vs_box` — tiros anotados en PBP = FGM del box.

Cada pasada lleva `run_id`. Un partido con cualquier check en rojo se sirve con `coverage: partial` y el motivo.

## Límites conocidos

- `cdn.nba.com` requiere headers de navegador. PowerShell (`Invoke-WebRequest`) y `curl.exe` reciben 403 desde esta máquina; Node con headers completos recibe 200.
- `stats.nba.com` bloquea IPs de cloud. Los agregados (M2) se ejecutarán desde IP residencial.
- Sin lesiones ni odds: requieren proveedor de pago. Se declaran `unavailable`, no se rellenan.
- Sin coordenadas ópticas (Second Spectrum). Sí hay `x/y` de tiro en el play-by-play.
- Datos bajo ToS de NBA.com: uso personal/investigación, sin redistribución comercial.

## Documentación

- `brief.md` — alcance y definición de "completo" y "fiable"
- `.opencode/plans/sabermetria-nba.md` — plan maestro y puertas de aceptación
- `docs/00-referencias.md` — patrón heredado de los proyectos de casa
- `docs/01-fuentes-datos.md` — fuentes verificadas
- `docs/02-modelo-datos.md` — DDL y validaciones
- `docs/03-metricas.md` — catálogo de métricas
- `docs/04-pipeline-api.md` — ingesta y contrato
- `docs/05-prediccion.md` — modelos y calibración
- `docs/06-dashboard.md` — UI
- `docs/07-roadmap.md` — M0–M8
- `status.md` — qué está hecho y con qué evidencia

## Licencia

Código: MIT. Datos: NBA.com Terms of Use. Solo uso personal/investigación.
