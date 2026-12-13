# Qué datos añadir para mejorar el modelo

Regla de entrada, antes de nada: **un dato nuevo entra al modelo solo si baja el log loss y el Brier en validación walk-forward, y se confirma en una temporada distinta a la que se ajustó**. Un dato que "suena útil" pero no mueve esas dos cifras no entra. Sin esa regla, añadir datos es acumular complejidad.

---

## A. Lo que ya tienes y no estás usando

| Dato | Dónde está | Para qué sirve | Coste |
|---|---|---|---|
| **Snapshots de cuotas** | 47 commits en `git log -- site/data/odds.json`, del 2026-12-02 al 2026-12-13 | Reconstruir la **línea de cierre** por partido y medir CLV: sin esto no sabes si el modelo bate al mercado. Es el juez de todo lo demás. | Cero: es historial de git |
| **Tiros con coordenadas** | 51.128 tiros, `site/data/shots-league.json` y fichas | Calidad de tiro (xPPS) ya calculada; hoy solo se muestra. Como feature del modelo mide si un equipo gana por mérito o por suerte. | Bajo |
| **Box por jugador** | 261 fichas + tablas de box | Minutos, uso y on/off. Base para pasar de "rating del equipo" a "rating del equipo que juega esa noche". | Medio |
| **Descanso por equipo** | `restDays` en `teams.json` | Ya calculado y no usado en el modelo. El backtest dice que solo no aporta; con viaje y altitud puede cambiar. | Bajo |
| **2024-25 completo** | `storage/history/datanba_2024.csv` | 1.230 partidos más para validar. Sin normalizador todavía. | Medio |
| **Calendario completo** | `games.json`, 867 próximos | Back-to-backs, 4 partidos en 5 noches, viajes. | Bajo |

## B. Lo que falta, por ganancia esperada

| Dato | Ganancia | Fuente | Nota |
|---|---|---|---|
| **Lesiones y disponibilidad** | **La mayor de todas.** Mueve la línea 3–6 puntos. Hoy el modelo no sabe si juega el base titular. | NBA official injury report (PDF, 2 veces al día), ESPN | Licencia difusa; hay que fechar cada snapshot antes del salto |
| **Alineaciones titulares y minutos** | Alta | Rotowire, ESPN | Complementa a lesiones: quién entra por quién |
| **RAPM / on-off por jugador** | Alta | Derivado del PBP que ya tienes | Convierte el rating de temporada en rating del quinteto real. Gratis, esfuerzo medio |
| **Línea de cierre histórica** | Alta (como juez, no como feature) | Los 47 snapshots ya guardados | En 2–3 meses hay muestra suficiente para CLV |
| **Viaje y altitud** | Media | Calendario + coordenadas de ciudad | Denver y Utah son el caso clásico; el calendario ya lo permite |
| **Árbitros** | Baja | Asignaciones NBA | Tendencia de faltas y ritmo; mucho ruido |
| **Motivación (tanking, eliminación, seed)** | Baja-media | Standings derivados | Difícil de medir sin muestra grande; riesgo de justificar cualquier cosa |
| **Tracking / hustle** | Media | `stats.nba.com` | **Bloqueado desde cloud** (403 a IPs de datacenter). Solo en local |
| **Box histórico 1997–2024** | Baja para acertar, alta para priors | `shufinskiy/nba_data` | Más Elo inicial y ratings de arranque de temporada |

## C. Lo que no entra (trampas)

- **Más temporadas con las mismas features**: sirve para *validar*, no para acertar más. Es el paso obligatorio, no la mejora.
- **Sentimiento en redes o "picks" de tipsters**: sin serie histórica fechada no se puede validar.
- **Cualquier dato que no se pueda fechar antes del salto inicial**: es fuga de información, infla el backtest y desaparece en producción.
- **RAPM casero sin validación**: se inventa señales con 300 partidos.

## D. Protocolo de aceptación

Un dato entra si, y solo si:

1. Se puede fechar antes del salto (sin fuga).
2. Baja el log loss walk-forward, no solo el acierto.
3. Baja también el Brier.
4. Se confirma en una temporada distinta a la del ajuste.
5. No empeora ninguna banda de calibración.
6. Queda declarado en `ops.sources` con fuente, licencia y cadencia.

## E. Orden de trabajo

1. ~~**Normalizar 2024-25**~~ **Hecho el 2026-12-13** (`npm run history:normalize`): 1.230 partidos con local/visitante, validados con 54.4 % de victoria local. Resultado del backtest en `docs/backtest-modelo.md`.
2. **Descargar y normalizar 2025-26**: `datanba` de shufinskiy se acaba en 2024. Para 2025-26 existe `datasets/cdnnba_2025.tar.xz` (19 MB, formato JSON del CDN, que `packages/ingest/cdn-nba.ts` ya sabe parsear) y `nbastatsv3_2025.tar.xz` (9 MB). Requiere descomprimir tar.xz y adaptar el parser, no el normalizador de CSV.
3. ~~Reconstruir la línea de cierre desde el historial de git y medir CLV.~~ **Hecho el 2026-12-13** (`npm run clv`): ver sección F.
4. **Lesiones y alineaciones**: la feature con más ganancia. Empezar guardando snapshots fechados, sin usarlos aún.
5. **RAPM desde el PBP** y **viaje/altitud** con la muestra grande ya disponible.
6. Revisar con datos lo que hoy es ruido: peso del blend, descanso, y la banda de picks de 5–12 pp.

Sin los pasos 2 y 4, cualquier feature nueva se valida con dos temporadas que no incluyen la inmediatamente anterior.

## F. Línea de cierre: primer resultado

`npm run clv` recorre el historial de git de `site/data/odds.json` (47 snapshots, 2026-12-02 → 2026-12-13), reconstruye el precio de cierre por partido y compara con el primer precio al que el tablero dijo "APOSTAR". Salida completa en `docs/closing-lines.json`.

| Dato | Valor |
|---|---|
| Partidos con cuota previa al salto | 59 |
| Separación mediana última cuota ↔ salto | 3.7 h |
| Movimiento medio de la línea | −0.4 pp |
| Picks comparados contra el cierre | 19 |
| CLV medio | +1.09 pp |
| CLV mediano | +0.28 pp |
| Mejor precio que el cierre | 10 de 19 |

**Lectura honesta:** 10 de 19 es indistinguible de una moneda al aire. Con 11 días de cuotas no hay evidencia de que la regla de picks bata al mercado, ni de lo contrario. Lo que sí queda es el mecanismo: cada snapshot se commitea, así que la muestra crece sola y en dos o tres meses esta tabla será concluyente.

Advertencia sobre la medición: el "cierre" es la última cuota disponible (mediana 3.7 h antes del salto), no el cierre real de Betplay. Cuando se acumulen snapshots más cercanos al inicio, la cifra se afinará.
