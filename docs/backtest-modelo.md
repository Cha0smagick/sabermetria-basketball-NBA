# Backtest walk-forward del baseline v0 · 2026-12-13

Script: `node scripts/backtest.mjs` (también `npm run backtest`).
Datos: `site/data/games.json`, 310 partidos de temporada regular 2026-27 con box.

## Método

- Cada partido se predice **antes** de actualizar Elo y ratings, usando solo partidos anteriores.
- Elo: K=20, ventaja de casa 100, actualización por margen de victoria (idéntica a `build-site.ts`).
- Eficiencia: Net = ORtg − DRtg con posesiones `FGA + 0.44·FTA − OREB + TOV`.
- Los coeficientes a,b de la regresión Elo→margen se reajustan solo con lo ya jugado (a partir de 80 partidos).
- La pendiente de la sigmoide se puede fijar (1.7/12.2 = 0.139) o ajustar walk-forward (temperature scaling).
- Muestra: 310 partidos. Intervalo del acierto: **±5.6 pp**.

## Resultados

Sample 310 partidos. Intervalo del acierto: **±5.6 pp**.

| variante | log loss | Brier | acierto | ≥70 %: n/acierto |
|---|---|---|---|---|
| sitio actual (a,b con fuga, σ=12.2) | 0.6518 | 0.2281 | 0.6323 | 109/0.761 |
| sitio actual, sin warmup (310) | 0.6595 | 0.2301 | 0.6419 | 146/0.733 |
| **nuevo: blend + shrink 10 + σ por residuos** | **0.6376** | **0.2231** | 0.6419 | 72/0.778 |
| solo Elo + σ por residuos | 0.6385 | 0.2234 | 0.6226 | 90/0.767 |
| solo eficiencia + σ por residuos | 0.6811 | 0.2356 | 0.6129 | 139/0.712 |

Referencias: Brier de "siempre 50 %" = 0.2500 · Brier y acierto de "siempre local" = 0.2497 / 51.6 %.

El modelo nuevo mejora el log loss **0.6595 → 0.6376** y el Brier **0.2301 → 0.2231** sobre los mismos 310 partidos, sin cambiar el acierto. No acierta más partidos: acierta con la confianza correcta.

## Calibración del modelo nuevo

| previsto | real | n |
|---|---|---|
| 0.157 | 0.222 | 9 |
| 0.317 | 0.298 | 57 |
| 0.499 | 0.500 | 150 |
| 0.673 | 0.699 | 83 |
| 0.828 | 0.727 | 11 |

σ estimado por residuos: **14.8 puntos de margen** (antes 12.2 fijo).

## Hallazgos

1. **El blend 50/50 no está validado.** Elo solo da prácticamente el mismo log loss (0.6385 vs 0.6376): la diferencia está muy por debajo del ruido. Se mantiene el blend porque no hay evidencia en contra, no porque esté demostrado.
2. **El Brier publicado (0.2254) tenía fuga leve**: a y b se ajustaban sobre la temporada entera y luego se reaplicaban. Ahora todo se estima solo con partidos anteriores.
3. **La confianza estaba inflada**: con σ=12.2 el modelo decía 86 % y pasaba el 79 %. Con σ estimado por residuos (14.8) la curva se pega a la diagonal.
4. **El descanso no aporta** con este ajuste.
5. **70–80 % de acierto sí existe, pero solo filtrando**: cuando el modelo dice ≥70 %, acierta 77.8 % en 72 partidos. Global no se llega ni de lejos, y esas cuotas rondan 1.20–1.40.
6. Con 310 partidos no se distingue un modelo de 0.638 de uno de 0.645. Cualquier mejora hay que confirmarla con más temporadas (los 1.230 partidos de 2024-25 siguen sin normalizar).

## Límites declarados

- Sin lesiones, alineaciones, viajes ni back-to-backs reales.
- Sin comparación contra la línea de cierre: solo hay cuotas de los partidos actuales, no históricas.
- Una sola temporada; sin validación cruzada entre temporadas.
