# 03 — Catálogo de métricas

Toda métrica tiene: **fórmula**, **insumos**, **unidad**, **tolerancia de validación**. Si una métrica no puede validarse, no entra al producto.

---

## 0. Principios de cálculo

1. **La unidad es la posesión, no el partido.** Todo lo comparable se normaliza por 100 posesiones.
2. **Regular y playoffs nunca se mezclan** (`season_type` siempre en el grano).
3. **Garbage time se etiqueta, no se borra.** Se publica versión cruda y filtrada.
4. **Ajuste por rival** para ratings de equipo; sin eso, la fuerza de calendario domina.
5. **Shrinkage empírico** para muestras pequeñas (lineups, jugadores con pocos minutos). Se muestra `raw` y `shrunk`.
6. **Sin fuga temporal.** Toda feature de predicción tiene `timestamp <= as_of`.
7. **Versión de fórmula.** `metrics_version` viaja en cada respuesta. Cambiar fórmula = cambiar versión = recalcular.
8. **Implementación.** §1–§3 y §6 son vistas SQL materializadas (`agg.*`). §4, §5 y §7 son scripts Python (`packages/models/`) que escriben en `agg.impact` y `ml.*`. Lo que cabe en SQL no se escribe en otro lenguaje.

---

## 1. Posesiones y ritmo

| Métrica | Fórmula | Notas |
|---|---|---|
| Posesiones (estimadas) | `FGA + 0.44·FTA − ORB + TOV` | Oliver. Solo para partidos sin PBP |
| Posesiones (exactas) | conteo de `core.possessions` | Preferida. Requiere PBP 1997+ |
| Ritmo (Pace) | `48 · POSS / (MP/5)` | Por partido: `Pace = POSS` cuando MP=240 |
| Segundos por posesión | `MP·60 / POSS` | Detección de anomalías (rango válido 12–20 s) |

**Validación:** posesiones del partido dentro de 92–115 (regulación, era moderna). Fuera de rango → revisar PBP.

---

## 2. Métricas de equipo

### 2.1 Eficiencia

| Métrica | Fórmula |
|---|---|
| ORtg | `100 · PTS / POSS` |
| DRtg | `100 · PTS_op / POSS_op` |
| NetRtg | `ORtg − DRtg` |
| AdjORtg | regresión de §2.5 |
| AdjDRtg | ídem |
| AdjNet | `AdjORtg − AdjDRtg` |
| SRS | `margen medio + SOS`, resuelto por mínimos cuadrados sobre todos los partidos |
| SOS | derivado del sistema anterior: media de AdjNet de rivales |

### 2.2 Four Factors (Oliver)

| Factor | Fórmula | Peso ofensivo | Peso defensivo |
|---|---|---|---|
| eFG% | `(FGM + 0.5·3PM) / FGA` | 40 | 40 |
| TOV% | `TOV / (FGA + 0.44·FTA + TOV)` | 25 | 25 |
| ORB% | `ORB / (ORB + DRB_rival)` | 20 | 20 |
| FT rate | `FTA / FGA` | 15 | 15 |

Índice compuesto (0–100, 50 = media de liga), normalizado por la desviación estándar del índice compuesto:

```
z(x)   = (x − μ_temporada) / σ_temporada
FF_off = 50 + 12.5 · [ 0.40·z(eFG) − 0.25·z(TOV) + 0.20·z(ORB) + 0.15·z(FTr) ] / FF_NORM
FF_NORM = sqrt(0.40² + 0.25² + 0.20² + 0.15²) = 0.533854
```

`FF_NORM` es la desviación estándar del sumando ponderado bajo z-scores independientes de varianza 1. Va como constante en código y en un test (`test_four_factors_norm`). Defensivo: mismos pesos con signo invertido en `eFG` y `TOV`.

### 2.3 Perfil de tiro

| Métrica | Fórmula |
|---|---|
| 3PAr | `3PA / FGA` |
| Distribución por zona | `count(zone) / count(*)` — 8 zonas |
| FG% por zona | `FGM_zone / FGA_zone` |
| xFG% | probabilidad media predicha del modelo de tiro (§5) |
| PPS | `PTS_tiro / FGA` |
| xPPS | `Σ xFG_i · puntos_i / FGA` |
| Shot Quality (SQ) | `xPPS` (calidad de los tiros elegidos) |
| Shot Making (SM) | `PPS − xPPS` (ejecución sobre lo esperado) |
| Rim rate | `FGA_restricted / FGA` |
| Mid rate | `FGA_mid / FGA` |

### 2.4 Situacionales

| Métrica | Definición fija |
|---|---|
| Clutch | últimos 5:00 de Q4/OT con margen ≤5 |
| Garbage time | `period ≥ 4 AND (margen ≥ 25 OR (margen ≥ 20 AND restante ≤ 8:00))` |
| Transición | posesión con `start_type='live'` y ≤7 s desde recuperación |
| Segunda oportunidad | posesión iniciada por rebote ofensivo |
| Puntos en la pintura | tiros con `zone ∈ ('restricted','paint')` |
| Puntos por pérdida | puntos tras `TOV` rival en la misma posesión |
| Bench points | puntos de jugadores que no iniciaron |
| AST ratio | `AST / FGM` |
| Pts/poss por tipo de acción | `SynergyPlayTypes` (stats.nba.com), 11 tipos |

### 2.5 Ratings ajustados (método propio, reproducible)

Modelo lineal sobre **todas** las posesiones de la temporada:

```
y_p = μ + off[i] − def[j] + home·h + ε
```

- `y_p` = puntos de la posesión (0–4).
- `off[i]`, `def[j]` = efectos de equipo (ofensivo/defensivo).
- `h` ≈ ventaja de cancha (≈ +0.03 pts/poss ≈ +3 pts/100).
- Ridge con λ pequeño (1e−3) solo para estabilidad numérica.
- Salida: `AdjORtg_i = 100·(μ + off[i])`, `AdjDRtg_j = 100·(μ − def[j] + h/2)`.

**Validación:** `AdjORtg` debe correlacionar >0.98 con `ORtg` y la media de liga debe cerrar en ~114 (era 2020s) — el valor exacto se toma de la temporada, no se hardcodea.

---

## 3. Métricas de jugador

| Métrica | Fórmula | Insumos |
|---|---|---|
| TS% | `PTS / (2·(FGA + 0.44·FTA))` | box |
| eFG% | `(FGM + 0.5·3PM)/FGA` | box |
| 3PAr | `3PA/FGA` | box |
| FTr | `FTA/FGA` | box |
| FT% | `FTM/FTA` | box |
| USG% | `100 · (FGA + 0.44·FTA + TOV) · (TmMP/5) / (MP · (TmFGA + 0.44·TmFTA + TmTOV))` | box |
| AST% | `100 · AST / ((MP/(TmMP/5))·TmFGM − FGM)` | box |
| TOV% | `100 · TOV / (FGA + 0.44·FTA + TOV)` | box |
| TRB% | `100 · TRB · (TmMP/5) / (MP · (TmTRB + OppTRB))` | box |
| STL% | `100 · STL · (TmMP/5) / (MP · TmPOSS)` | box + poss |
| BLK% | `100 · BLK · (TmMP/5) / (MP · (OppFGA − Opp3PA))` | box |
| PIE | `(PTS+FGM+FTM−FTA+DREB+0.5·OREB+AST+STL+0.5·BLK−PF−TOV−FGA−FTA) / (mismo cálculo a nivel partido)` | box |
| +/- por 100 | `100 · (±) / (poss jugadas)` | PBP |
| On/Off | `NetRtg_on − NetRtg_off` | PBP |
| PTS/POSS (individual) | `PTS / posesiones usadas` | PBP |
| Shot Quality | `xPPS` de sus tiros | tiros |
| Shot Making | `PPS − xPPS` | tiros |
| RAPM | §4 | PBP |
| BPM | fórmula pública de D. Myers (coeficientes publicados por Basketball-Reference) | box + equipo |
| VORP | `(BPM + 2.0) · (%minutos) · (partidos_equipo/82)` | BPM |
| DPM-style | ver §4.3 | RAPM + box prior |

**Nota sobre BPM:** los coeficientes son públicos pero la implementación de referencia tiene detalles (posición, roles). Criterio de aceptación: nuestro BPM correlaciona ≥0.99 con el publicado para 100 jugadores muestra. Si no, no se publica como "BPM" sino como "BPM-like".

**PIE:** se publica porque es la métrica oficial de la NBA y sirve de contraste. No se usa para predicción.

---

## 4. Impacto ajustado

### 4.1 RAPM (Regularized Adjusted Plus-Minus)

- **Unidad:** posesión. `y` = puntos anotados por la ofensiva.
- **Diseño:** matriz dispersa `X` de `n_poss × (n_jugadores + 1)`; +1 para los 5 ofensivos, −1 para los 5 defensivos, `home` como columna.
- **Estimación:** ridge `β = (XᵀX + λI)⁻¹Xᵀy`. `λ` por validación cruzada **agrupada por partido** (nunca por posesión: fuga).
- **Salida:** impacto por 100 posesiones (`100·β`). Positivo = bueno en ambos lados (se invierte el signo defensivo).
- **Ventana:** 3 temporadas con peso exponencial (vida media 1 temporada). Una sola temporada da ruido.
- **Estabilidad:** split-half por partidos; aceptación corr ≥0.70. Intervalos por bootstrap (200 réplicas).
- **Filtro:** garbage time excluido por defecto; se publica versión con y sin.

### 4.2 xRAPM (con prior de box score)

```
β = (XᵀX + Λ)⁻¹ (Xᵀy + Λ·μ₀)
```

`μ₀` = predicción de un modelo box-score (BPM-like) convertida a puntos/100; `Λ` = varianza prior por jugador (más fuerte para rookies, más débil para veteranos con historial). Esto es lo que evita que un jugador con 300 posesiones parezca estrella.

### 4.3 DPM/EPM-style

Combinación lineal con pesos ajustados por backtest (no inventados):

```
impact = w1·xRAPM + w2·box_prior + w3·shot_quality_differential + w4·availability
```

Pesos por regresión contra el criterio externo disponible (victorias de equipo, RAPM de referencia de hoopR). Se reporta `R²` del ajuste. **Nunca** se etiqueta como "EPM" ni "LEBRON": son marcas de terceros con metodología cerrada.

---

## 5. Modelo de calidad de tiro (xPPS)

1. **Datos:** todo tiro con `(x, y, zone, shot_type, made, points)`.
2. **Normalización:** cancha a 94×50 ft, aro en `(5.25, 25)`. `distance = hypot(x−5.25, y−25)`. `angle = atan2(...)`.
3. **Features (solo pre-tiro):** distancia, ángulo, zona, tipo de tiro, 2/3, periodo (solo para interacción, no como señal), indicador de "tras rebote ofensivo" (contexto de tiro).
4. **Modelo:** LightGBM binario (`made`), 5 folds agrupados por partido, calibración isotónica sobre OOF.
5. **Salida:** `xFG_i` por tiro → `xPPS = xFG·points`.
6. **Validación:** calibración por bucket de distancia dentro de ±2 pp; AUC esperada 0.62–0.68 (es el rango real de estos modelos con datos de evento, sin tracking defensivo).
7. **Separación de señal:** `SM` a nivel equipo debe tener split-half ≥0.5 para publicarse como "habilidad"; si no, se publica como "resultado" con la etiqueta.

---

## 6. Lineups

- Grano: `(season_id, season_type, lineup_key)` con `lineup_key = array ordenado de 5 player_id`.
- Ratings: `ORtg`, `DRtg`, `NetRtg` con shrinkage:

```
net_adj = (net·poss + k·prior_net) / (poss + k),  k = 250 posesiones
prior_net = net del equipo en la temporada
```

- `k` se calibra por CV minimizando error de predicción del net del siguiente partido. Documentar el valor elegido.
- **Umbral de publicación:** ≥100 posesiones. Por debajo: se muestra con badge `insuficiente` y no entra en rankings.
- Se publican: top/bottom 20 de liga, matriz de pares (2-man), y on/off por jugador.

---

## 7. Agregación y shrinkage

Para cualquier tasa `x̄` con `n` intentos:

```
x_shrunk = (n·x̄ + k·μ_liga) / (n + k)
```

`k` se estima por método de momentos: `k = σ²_within / σ²_between` sobre 3 temporadas. Se publica `k` por métrica en la tabla `agg.metric_params`. Sin esto, un jugador 3/5 en triples aparece como 60 %.

**Prohibido:** promediar porcentajes sin ponderar por intentos. Siempre `Σhechos / Σintentos`.

---

## 8. Qué no se puede calcular con datos libres (y se declarará en la UI)

| Dato | Por qué | Alternativa |
|---|---|---|
| Trayectoria del balón y jugadores (25 fps) | Propietario (Second Spectrum) | Métricas agregadas de tracking de stats.nba.com |
| Distancia real del defensor en cada tiro | Solo agregada | Modelo de tiro sin defensor (se documenta el sesgo) |
| Asignación defensiva por posesión | Parcial vía `matchups` | Emparejamientos agregados |
| Gravedad de lesión, pronóstico | Sin fuente fiable gratuita | Estado binario disponible/no, con `confidence: low` |
| Intención de carga de trabajo | No observable | Minutos y back-to-backs como proxy |
| Valor de contrato vs producción | Datos salariales dispersos | Solo si se autoriza BDL GOAT |

---

## 9. Registro de versiones de métricas

`metrics_version` se compone de: `vMAJOR.MINOR` + hash corto del código de cálculo.

- `MAJOR` cambia si cambia una fórmula publicada.
- `MINOR` cambia si cambia una constante calibrada (p. ej. `k` de shrinkage).
- Cada respuesta de API incluye `metrics_version`. Dos respuestas con versiones distintas no se comparan.
