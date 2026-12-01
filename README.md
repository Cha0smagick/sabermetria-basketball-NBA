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
| `fixtures` | ingesta 3 partidos de referencia (`0022400001`, `0022300001`, `0022200001`) |
| `validate` | 6 checks por partido, con `run_id` |
| `audit:source` | auditoría del corpus y de las fuentes |
| `openapi` / `check:openapi` | exporta el contrato y verifica que coincide con el código |
| `test` / `typecheck` | vitest / tsc |
| `api` | servidor Fastify en 3109 |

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
