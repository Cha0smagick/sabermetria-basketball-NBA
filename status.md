# status.md

Actualizar al cerrar cada fase. No al final del proyecto.

| Fecha | Fase | Estado | Evidencia |
|---|---|---|---|
| 2026-11-30 | M0 — Planeación | **cerrada** | 10 documentos; 6 fuentes verificadas; patrón de casa adoptado |
| 2026-12-01 | M0 — Andamio | **cerrada** | `npm run db:migrate` → 1 migración + seed: 30 equipos, 81 temporadas, 6 fuentes |
| 2026-12-01 | M1 — Ingesta temporada | **cerrada** | 365 partidos (295 regular + 70 preseason), 217.219 eventos; 2 partidos en cuarentena |
| 2026-12-01 | Web pública | **en vivo** | https://cha0smagick.github.io/sabermetria-basketball-NBA/ — 30 equipos, 400 jugadores, 40 predicciones |
| 2026-12-01 | Dashboard v2 | **en vivo** | Router, fichas de equipo, comparador, mapas de tiro, gráficas SVG. 51.128 tiros con coordenadas normalizadas |
| 2026-12-01 | Datos v3 | **en vivo** | xPPS por zona, fichas de 250 jugadores, logos y fotos, 5.249 bios desde GitHub, descanso por equipo |
| 2026-12-01 | Dashboard v3 | **en vivo** | En vivo (6 partidos), calendario completo (924), radar de percentiles, heat en tablas, calibración, búsqueda de jugadores |
| 2026-12-01 | Capa estadística | **en vivo** | Bootstrap por equipo, Jarque-Bera, t + signos, MCO con R², Brier con IC por bloques y p de permutación |
| 2026-12-01 | Marcador en tiempo real | **en vivo** | Worker Cloudflare `sabermetria-live` → ESPN, CORS abierto, polling 15 s. El CDN de la NBA devuelve 403 a IPs de datacenter |
| 2026-12-01 | Todo online | **cerrado** | Sin tareas locales: `refresh.yml` (Postgres efímero + ingesta + métricas + deploy) corre en GitHub. Verificado: run 46571449400 y 04:03 desplegado |
| 2026-12-01 | Histórico | **cargado, sin UI** | 1.230 partidos 2024-25 desde shufinskiy (Apache-2.0): box derivado, zonas de tiro y ratings ajustados por rival |
| 2026-12-13 | Backtest + modelo v1 | **cerrado** | `npm run backtest`: 310 partidos walk-forward. Log loss 0.6595→0.6376, Brier 0.2301→0.2231. σ estimado por residuos (14.8) y shrink del net por gp. Informe: `docs/backtest-modelo.md` |
| — | **Temporadas 2024-25 y 2025-26** | **pendiente, bloquea mejorar el modelo** | Hoy el backtest usa 310 partidos de una sola temporada (±5.6 pp de acierto). Con 2024-25 (`storage/history/datanba_2024.csv`, 94 MB de PBP, sin normalizador) y 2025-26 (sin descargar) serían ~2.800 partidos: ±1.9 pp y validación cruzada entre temporadas |
| — | **Corpus de datos del modelo** | **pendiente** | Catálogo completo, prioridades y protocolo de aceptación: `docs/datos-para-el-modelo.md`. Lo inmediato: normalizar 2024-25, descargar 2025-26 y reconstruir la línea de cierre desde los 47 snapshots de cuotas ya guardados en git |
| 2026-12-13 | Línea de cierre (CLV) | **mecanismo cerrado, muestra insuficiente** | `npm run clv`: 47 snapshots, 59 partidos, 19 picks medidos. CLV mediano +0.28 pp, mejor precio 10/19: indistinguible del azar. La muestra crece sola cada 30 min |
| 2026-12-13 | Temporada 2024-25 | **cerrada** | `npm run history:normalize`: 1.230 partidos, local/visitante deducido del primer anotador, 54.4 % victoria local. `npm run backtest:history`: Brier 0.2137, acierto 65.1 %, σ 14.28 (replica el 14.7 de 2026-27). Banda ≥80 %: 84.3 % en 236 partidos. 2025-26 sigue pendiente |
| 2026-12-13 | Temporada 2025-26 | **cerrada** | `history:untar` + `history:normalize:cdn`: 1.230 partidos, 55.4 % local, Brier 0.2038, acierto 68.1 %, σ 14.64. Tres temporadas con σ 14.28/14.64/14.70 |
| — | Arrastrar Elo histórico | **cerrado** | `build-site.ts` arranca el Elo con 2024-25 y 2025-26 y olvida la mitad al cambiar de temporada. Workflow descarga, normaliza y carga el histórico antes de construir. Medido: acierto 61.3 %→65.5 % en 2026-27 |
| 2026-12-13 | Verificación remota | **cerrada** | `site/data/verification.json` se genera en cada refresh (`npm run verify`) con las 3 temporadas, el barrido de arrastre de Elo y el CLV, y se muestra en `#/model`. Nada se consulta en local |
| 2026-12-13 | Modelo v2 en producción | **en vivo** | Run 49144255199: descarga + normalización + carga del histórico (2.824 partidos) y build con Elo arrastrado. Publicado: Brier 0.2179, acierto 65.1 %, σ 14.4 (v1: 0.2251 / 63.7 % / 14.7) |
| — | M1 — Backfill 1997→2024 | pendiente | |
| — | M2 — Métricas base | pendiente | |
| — | M3 — Métricas avanzadas | pendiente | |
| — | M4 — Predicción de partido | pendiente | |
| — | M5 — Simulación de temporada | pendiente | |
| — | M6 — API completa | pendiente | 11 rutas de las ~30 del contrato |
| — | M7 — Dashboard | pendiente | |
| — | M8 — Operación | pendiente | |

## Datos v3 (2026-12-01)

- **xPPS / calidad de tiro**: tasas de liga por zona (aro, pintura, media, esquina3, frontal) sobre 51.128 tiros. Por jugador y equipo: PPS real, xPPS esperado y diferencia por 100 tiros.
- **Fichas de jugador**: 250 páginas con foto oficial, zonas, mapa de tiro propio, últimos 10 partidos y carrera.
- **Logos y fotos**: `cdn.nba.com/logos/nba/{id}/global/L/logo.svg` y `cdn.nba.com/headshots/nba/latest/260x190/{id}.png`, ambos verificados 200.
- **Bios desde GitHub**: `swar/nba_api` (MIT) publica respuestas capturadas de stats.nba.com. `commonallplayers.json` (2,4 MB) ingestado: **5.249 jugadores**, 4.577 nuevos, con año de debut y estado activo.
- **Contexto de calendario**: próximo rival y días de descanso por equipo.
- **Catálogo de fuentes**: 10 entradas. Verificados para el siguiente salto histórico: `shufinskiy/nba_data` (Apache-2.0, 11 MB por temporada comprimida), `wyattowalsh/nbadb` (MIT), `llimllib/nba_data`.

Pendiente declarado: el histórico 1997-2025 sigue sin ingerir. El índice y los tamaños están verificados; falta el normalizador del CSV de `shufinskiy` (columnas distintas al JSON del CDN) y una tabla de box histórico.

## Dashboard v2 (2026-12-01)

Publicado y verificado en navegador real sobre Pages:

- `#/` predicciones del día con veredicto ("HOU gana por 8,3"), total y rango 80 %; dispersión ataque vs defensa.
- `#/team/:id` margen de los últimos 15 partidos (línea con eje cero), four factors contra la media de liga, mapa de tiro sobre media cancha, calendario con enlaces, roster.
- `#/compare?a=&b=` dos selectores, intercambio, predicción, barras comparadas por fila, curva normal con la zona de victoria sombreada, H2H de la temporada.
- `#/game/:id` previa con probabilidad/margen/total/rango, o box score si ya se jugó.
- `#/data` cobertura, 2 partidos en cuarentena y fuentes.

Hallazgo importante: las coordenadas de tiro de `data.nba.com` vienen en **décimas de pie desde el aro** (`x` lateral ±250, `y` distancia 0–800), no en un plano 94×50. La primera versión dibujaba basura; corregido a `px = 5,25 + y/10`, `py = 25 + x/10`.

## Evidencia de M1 (2026-12-01)

```
$ npm run backfill
calendario: 1296 partidos · 363 finalizados · 360 por ingerir
...
total: 365 partidos · 217219 eventos · 1 fallo (equipo no NBA en pretemporada; ahora se omiten)

$ npm run validate
2188/2190 checks OK en esta pasada · 2 fallos:
  0012600050  score_from_pbp   el PBP termina 122-131 y el box dice 119-131
  0022600101  score_from_pbp   el PBP se corta en el 33-34

$ npm run site
site/data: 30 equipos · 400 jugadores · 40 predicciones · 24 partidos recientes
Elo walk-forward: Brier 0.2210 · acierto 64,4% · n=295

$ npm run typecheck && npm test
0 errores · 8/8 tests
```

Publicado: `https://cha0smagick.github.io/sabermetria-basketball-NBA/`
Workflow `Publicar web` → success (run 46551591308).

## Modelo publicado (v0)

- **Elo** K=20, ventaja de cancha 100, multiplicador por margen. Brier **0.2210**, acierto **64,4 %** en 295 partidos, prediciendo antes de actualizar.
- **Predicción de partido**: `0,5·Elo + 0,5·eficiencia`; probabilidad = logística del margen con σ=12,2.
- **Total**: `pace_liga · (ORtg_local + ORtg_visitante)/100`.
- **Sin calibrar todavía.** El blend no tiene backtest propio; solo el Elo lo tiene. Está escrito en la web.

## Evidencia de M0 (ejecutada, no declarada)

```
$ npm run db:migrate
+ 001_init.sql
~ seed 001_seed.sql
listo: 1 migración(es) nueva(s) · 30 equipos · 81 temporadas · 6 fuentes

$ npm run fixtures
ok 0022400001 2024-25 final 117-116 · 35 jugadores · 538 eventos
ok 0022300001 2023-24 final 116-121 · 35 jugadores · 576 eventos
ok 0022200001 2022-23 final 117-126 · 33 jugadores · 526 eventos
total: 3 partidos · 1640 eventos · 6 docs crudos

$ npm run validate
18/18 checks OK en esta pasada · histórico: 18 checks, 0 fallos, 3 partidos

$ npm test
Test Files  1 passed (1) · Tests  8 passed (8)

$ npm run check:openapi
openapi.json coincide con el código.

$ npm run typecheck
(sin salida: 0 errores)
```

API comprobada con `fetch` real:

```
game     200  coverage=full  minutesType=number  boxRows=2
pbp      200  events=538     playerId0=no        clockType=number
página 1 200  0022400001     cursor=true
página 2 200  0022300001     distinto=true
404      404  Game not found
etag     304  (If-None-Match revalidado)
openapi  200  11 paths
```

## Hallazgos operativos

1. **`cdn.nba.com` da 403 desde PowerShell y `curl.exe`, 200 desde Node con headers completos.** El ingestor usa `fetch` de Node con UA, `referer`, `origin` y `sec-fetch-*`. Queda registrado porque cualquier reintento con otra herramienta fallará sin motivo aparente.
2. **`shotResult` no está en `actionType`.** El PBP marca `actionType: "2pt"` y el resultado en `shotResult: "Made"`. Se añadió la columna `shot_result` (migración 002). Sin ella, la validación PBP↔box es imposible.
3. **`computed_at` no puede ser `new Date()` por respuesta.** Rompía el ETag (siempre 200, nunca 304). Ahora es estable por proceso y, en el detalle de partido, refleja `updated_at`.
4. **Las validaciones necesitan `run_id`.** Sin él no se distingue un fallo corregido de un fallo vigente. Migración 003.

## Decisiones cerradas (2026-11-30)

1. **Alcance:** personal / investigación. Sin licencia comercial.
2. **Presupuesto:** 0 €. Solo open source y endpoints abiertos.
3. **Stack:** TypeScript + Fastify 5 + Postgres 16; Python solo para modelos.
4. **Histórico:** 1997→hoy completo; 1946–1996 solo box score si la fuente lo permite.
5. **Lesiones y odds:** fuera de v1. Se declaran `unavailable`.

## Bloqueos abiertos

Ninguno. El siguiente paso es el backfill histórico (`scripts/backfill.ts`, `tar.xz` + `COPY`), que es la tarea más pesada de M1.

## Verdades incómodas registradas

- No existe fuente gratuita fiable de lesiones/alineaciones. Es el mayor error de la predicción.
- Ningún modelo de partido NBA supera ~70 % de acierto.
- `stats.nba.com` bloquea IPs de cloud; los agregados deben salir de IP residencial.
- Los datos de NBA.com están bajo ToS restrictivos: producto personal, no API comercial.
