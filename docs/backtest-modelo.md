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
- Sin comparación contra la línea de cierre (hay mecanismo, muestra de 11 días).
- Falta 2025-26: la validación usa 2024-25 y 2026-27.

## Validación en 2024-25 (1.230 partidos)

`npm run history:normalize` convierte el PBP de `shufinskiy` en partidos con local/visitante
(el CSV no trae esa columna: se deduce del primer evento que anota) y `npm run backtest:history`
lo evalúa. El archivo no trae box, así que se valida **solo Elo**.

| variante | log loss | Brier | acierto | ≥70 %: n/acierto | ≥80 %: n/acierto |
|---|---|---|---|---|---|
| solo Elo, a,b con fuga | 0.6201 | 0.2149 | 65.5 % | 530/0.758 | 304/0.806 |
| solo Elo, a,b walk-forward | 0.6191 | 0.2153 | 65.1 % | 575/0.757 | 319/0.809 |
| **solo Elo + σ por residuos** | **0.6145** | **0.2137** | 65.1 % | 510/0.773 | 236/**0.843** |

Calibración: 0.141→0.175 · 0.309→0.337 · 0.507→0.525 · 0.695→0.660 · 0.866→0.853.
σ estimado: **14.28** (en 2026-27 fue 14.7).

Lo importante:

1. **La calibración replica.** σ=14.3 en una temporada y 14.7 en otra, calculado por separado. El ajuste del modelo v1 no era sobreajuste a 310 partidos.
2. **El acierto replica**: 65.1 % en 2024-25 vs 64.2 % en 2026-27.
3. **El 80 % existe y no es casualidad**: cuando el modelo dice ≥80 %, acierta **84.3 % en 236 partidos**. Con 310 partidos esa banda tenía 20 casos; con 1.230 tiene 236.
4. **Los coeficientes no transfieren enteros.** Ajustados en 2024-25 (a=−3.185, b=0.0470) y aplicados a 2026-27 dan log loss 0.6520; reajustando dentro de la temporada, 0.6410. El acierto es idéntico (62.15 %): cambia la escala del margen, no el orden. Conclusión: **reajustar por temporada es lo correcto**, que es lo que ya hace `build-site.ts`.

## Lo que toca ahora: temporadas 2024-25 y 2025-26

**Es lo único que desbloquea mejoras reales.** Con 310 partidos el acierto tiene ±5.6 pp de error: cualquier cambio por debajo de eso es ruido y no se puede distinguir de la suerte. Con las dos temporadas anteriores serían ~2.800 partidos, ±1.9 pp, y por primera vez se podría validar **en una temporada y probar en otra**.

Estado de los datos:

| Temporada | Fuente | Estado |
|---|---|---|
| 2024-25 | `shufinskiy/nba_data` (Apache-2.0) | Descargado: `storage/history/datanba_2024.csv`, 94 MB de **play-by-play**, 11 MB comprimido. Faltan puntos, posesiones, OREB y TOV por equipo y partido: **falta el normalizador** (columnas distintas al JSON del CDN). |
| 2025-26 | misma fuente | **Sin descargar**. |
| 2026-27 | CDN de la NBA | En producción, es la que se usa hoy. |

Trabajo, en orden:

1. Normalizar `datanba_2024.csv` (PBP → box por equipo y partido) y cargarlo en `core.games` + `core.team_box` con `season_id`.
2. Descargar y normalizar 2025-26 igual.
3. Quitar el filtro `id.startsWith('002')` de `scripts/backtest.mjs` y aceptar un rango de temporadas.
4. Pasar el backtest por temporada: ajustar en 2024-25, comprobar en 2025-26. Solo lo que sobreviva a ese salto merece entrar al modelo.
5. Con la muestra grande, revisar lo que hoy no se puede juzgar: peso del blend, descanso/back-to-backs, y la regla de picks de 5–12 pp.

Sin el paso 1, cualquier "mejora" del modelo es fe.
