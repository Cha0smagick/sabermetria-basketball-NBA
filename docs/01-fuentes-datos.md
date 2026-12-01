# 01 — Fuentes de datos

Verificado el **2026-11-30** por petición HTTP directa y lectura de repositorio. La columna *Verificación* dice qué se comprobó de verdad; lo no comprobado se marca y se valida en M0.

---

## 1. Tabla de decisión

| Dominio | Fuente primaria | Fuente de contraste | Estado |
|---|---|---|---|
| Calendario y resultados | `cdn.nba.com` (`scheduleLeagueV2`) | ESPN (vía sportsdataverse) | **verificado** |
| Box score (partido actual) | `cdn.nba.com` live boxscore | stats.nba.com | **verificado** |
| Play-by-play | `data.nba.com` (eventos + coordenadas) | stats.nba.com, pbpstats.com | **verificado** (dataset empaquetado) |
| Histórico 1997→ | Bulk `shufinskiy/nba_data` (tar.xz) | stats.nba.com | **verificado** |
| Coordenadas de tiro | `data.nba.com` shotdetail | stats.nba.com shotchartdetail | **verificado** (dataset) |
| Posesiones | Derivadas de PBP (`pbpstats`) | dataset `pbpstats.com` | **verificado** (repo) |
| Métricas agregadas NBA (tracking, hustle, synergy, shot zones) | stats.nba.com vía `nba_api` | — | **verificado** (docs del cliente) |
| Box score 1946–1996 | Basketball-Reference (scraper) | BDL (stats de pago) | **parcial** (necesita LICENSE) |
| Árbitros / L2M | official.nba.com vía `hoopR` | — | **verificado** (README de hoopR) |
| Lesiones | — (sin fuente gratuita fiable) | ESPN no oficial (solo contraste) | **no disponible en v1** |
| Odds | — | The Odds API (free 500/mes, requiere key) | **descartado en v1** |
| Contratos y salarios | — | — | **fuera de alcance** |

## 2. Fichas de fuente

### 2.1 `cdn.nba.com` — la columna vertebral del presente

- **Qué da:** scoreboard del día, box score, play-by-play, odds, con `gameId` oficial.
- **Acceso:** sin API key. JSON estático. Muy rápido (<200 ms).
- **Límites:** no documentados. En la práctica tolera decenas de req/min sin problema. Es el endpoint que la propia web de NBA usa.
- **Licencia:** Términos de Uso de NBA.com. Uso personal/investigación. No redistribución comercial.
- **Riesgo:** puede cambiar el esquema sin aviso. Mitigación: adaptador + test de contrato con fixture congelado.
- **Uso en el plan:** todo el incremental diario. Es la fuente que nunca debe fallar.

### 2.2 `stats.nba.com` vía `nba_api` — el catálogo profundo

- **Qué da:** 130+ endpoints: `LeagueDashPtStats` (tracking), `SynergyPlayTypes`, `ShootingSplits`, `HustleStats`, `DraftCombine`, `LeagueDashLineups`, `PlayerDashPtShotDefend`, etc.
- **Acceso:** sin key, pero exige headers de navegador y `Referer`.
- **Límites:** **throttling agresivo**. Recomendación oficial del paquete: `sleep(1)` entre llamadas. **Bloquea rangos de IP de AWS, GCP, Azure y Colab.** Timeout por defecto 30 s, subir a 60 s.
- **Licencia:** MIT el cliente; los datos, ToS de NBA.com.
- **Uso en el plan:** solo agregados de temporada, una vez al día, en lote nocturno. Nunca en el camino crítico de un partido.

### 2.3 `shufinskiy/nba_data` — el atajo histórico

- **Qué da:** play-by-play de tres fuentes (stats.nba.com 1996/97+, data.nba.com 2016/17+, pbpstats.com 2000/01+), **shot details desde 1996/97**, matchups 2017/18→2024/25, playoffs incluidos, WNBA también.
- **Acceso:** `git clone` o descarga `tar.xz` desde `raw.githubusercontent.com` + índice `list_data.txt`. Hay un loader Python en el propio README.
- **Por qué importa:** reduce el backfill de **días a minutos**. Su autor lo dice explícitamente: la API de NBA limita a un partido por request y tarda horas por temporada.
- **Verificación:** el README declara cobertura y estructura. Los datos concretos se validan en M1 contra stats.nba.com en 20 partidos muestra.
- **Licencia:** revisar `LICENSE` del repo antes de M1 (no verificada en esta pasada). Los datos subyacentes son de NBA.com.

### 2.4 `hoopR` / `sportsdataverse` — la alternativa empaquetada y los modelos de referencia

- **Qué da:** MIT. `load_nba_pbp(seasons = 2002:2027)` lee releases nocturnos de `sportsdataverse-data` (parquet listo, sin scrapear). Incluye ESPN, Basketball-Reference, RealGM, árbitros y **artículos con implementación de RAPM, BPM, SPM, proyecciones tipo DARKO y win probability**.
- **Por qué importa:** es la referencia para validar nuestras fórmulas. Si nuestro RAPM y el de ellos divergen mucho, el bug es nuestro.
- **Uso:** no se instala en producción (es R). Se usa como **oráculo de validación** y como fuente de árbitros/ESPN si hace falta.

### 2.5 `pbpstats` (dblackrun) — el parser de posesiones

- **Qué da:** línea de 5 en pista por evento, posesiones con inicio/fin, margen, cómo terminó la anterior, segunda oportunidad, desglose de tiros/rebotes/asistencias.
- **Por qué importa:** las posesiones son la unidad de todo el modelo. Reimplementarlas desde cero es donde mueren los proyectos.
- **Uso:** dependencia de cálculo (no de ingesta). Se envuelve en un adaptador propio para poder sustituirlo.

### 2.6 `balldontlie` — el atajo de pago

- **Free:** 5 req/min. Solo `teams`, `players`, `games`. Datos desde 1946.
- **$9.99/mes (ALL-STAR):** box scores, stats por jugador, lesiones, alineaciones.
- **$39.99/mes (GOAT):** tracking (2018-19+), shot defense, shooting splits, lineups, **win probabilities**, odds, props, contratos, DFS, plays.
- **$299.99/mes:** todas las ligas.
- **Verificación:** tiers, límites y catálogo leídos de la documentación oficial.
- **Uso:** ninguna en v1. Presupuesto 0 € confirmado. Queda documentada para el día que el alcance cambie; el adaptador se escribiría sin tocar el resto.

### 2.7 ESPN — **rechazada como fuente directa**

Petición a `site.api.espn.com/.../scoreboard` devuelve **403** con cliente HTTP plano. Requiere headers de navegador y puede cambiar. Se usa **solo** a través de los releases ya normalizados de sportsdataverse/hoopR, nunca scraping propio.

### 2.8 Basketball-Reference — solo histórico pre-1997

`jaebradley/basketball_reference_web_scraper` (PyPI) funciona, pero BR limita a ~20 req/min y prohíbe redistribución. Se usa una sola vez para el histórico antiguo, con 3 s entre páginas. **Revisar LICENSE del paquete en M0** (no verificada).

## 3. Límites operativos que condicionan el diseño

| Restricción | Consecuencia en el sistema |
|---|---|
| stats.nba.com bloquea cloud | El worker de ingesta corre en IP residencial; el resto puede vivir en VPS |
| 1 req/s en stats.nba.com | Backfill histórico **nunca** por API: bulk dataset |
| Sin key en cdn.nba.com | El incremental no tiene coste ni cuota |
| Lesiones gratuitas no fiables | Feature de lesiones marcado `confidence: low`; modelo entrenado también sin él |
| Odds gratuitas escasas | La evaluación económica (ROI vs cierre) es opcional y se reporta aparte |
| ToS NBA | Sin API comercial sin licencia. Los adaptadores permiten cambiar la fuente sin tocar el resto |

## 4. Fuentes descartadas y por qué

| Fuente | Motivo |
|---|---|
| Kaggle datasets sueltos | Se pudren, sin actualización, sin linaje. Solo se acepta `shufinskiy` porque tiene pipeline público |
| Scraping propio de ESPN | 403 + frágil + sin ventaja sobre sportsdataverse |
| Rotowire / HoopsHype para lesiones y salarios | ToS + parsing frágil. Solo si se autoriza y con caché agresiva |
| Second Spectrum / Hawk-Eye | Propietario. No hay acceso |
| `nbastatR` (R) | Duplica hoopR sin ventaja |
| APIs "gratis" con key y 100 req/día | Inservibles para 37.000 partidos |

## 5. Contrato de procedencia

Toda fila derivada guarda `source` (enum), `source_url`, `fetched_at`, `payload_hash`. Si un número del dashboard no puede rastrearse hasta un payload, es un bug de nivel 1. Esto es lo que hace defendible la palabra "fiable".
