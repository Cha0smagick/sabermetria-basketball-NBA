# 05 — Predicción

Objetivo: probabilidad calibrada, no bola de cristal. El criterio de éxito es **log loss**, no el porcentaje de acierto.

---

## 1. Qué se predice y con qué expectativa real

| Objetivo | Salida | Rendimiento realista | Techo conocido |
|---|---|---|---|
| Ganador | `p_home_win` | 65–68 % de acierto | ~70 % en modelos públicos serios |
| Margen | puntos (home−away) con σ | MAE 9.5–10.5 | ~9.3 |
| Total | puntos totales con σ | MAE 17–19 | — |
| Spread vs línea | `p_cover` | 50–54 % | 54 % ya es elite |
| Playoffs / título | probabilidad por equipo | depende de la temporada | — |
| Jugador | puntos, rebotes, asistencias | MAE ~4.5 / 2.2 / 1.9 | — |

**Declaración obligatoria en la UI:** ningún modelo de partido NBA supera de forma sostenida el 70 %. Si en el dashboard aparece 78 %, es un bug o una fuga de datos.

---

## 2. Baselines obligatorios (hay que ganarles)

Se implementan **antes** del modelo grande. Si el modelo no les gana, no se publica.

### 2.1 Elo (538-style)

```
R' = R + K · M · (S − E)
E  = 1 / (1 + 10^(−(R_home + H − R_away)/400))
M  = ((margen + 3)^0.8) / (7.5 + 0.006 · (R_home + H − R_away))
```

- `K = 20`, `H = 100` (ventaja de cancha en unidades Elo), `S ∈ {0,1}`.
- Entre temporadas: regresión a la media de 1/4 (1/3 para equipos con cambio masivo de plantilla, detectado por minutos retenidos).
- Conversión Elo→puntos: **coeficiente estimado por regresión**, no fijado a ojo. Se publica con su IC.

### 2.2 Net rating ajustado

`AdjNet` de `docs/03-metricas.md` §2.5, con decaimiento exponencial (vida media 15 partidos) + ventaja de cancha estimada. Predice margen directamente.

### 2.3 Mercado (si hay odds)

La línea de cierre es el mejor predictor disponible. Si se autoriza fuente de odds, se reporta el rendimiento **contra el cierre** como diagnóstico, no como producto.

---

## 3. Features del modelo

Ventana y disponibilidad declaradas. Todas se calculan con `as_of = tipoff − 15 min`.

| # | Feature | Cálculo | Ventana |
|---|---|---|---|
| 1 | Elo diff | §2.1 | histórico completo |
| 2 | AdjNet diff (decay) | §2.2 | 15 partidos, vida media |
| 3 | Net diff últimos 10 | media simple | 10 partidos |
| 4 | ORtg/DRtg diff (decay) | ratings | 15 partidos |
| 5 | Four factors diff | 4 features × 2 lados | temporada, decay |
| 6 | Ritmo esperado | media de ritmos | temporada |
| 7 | Descanso (días) diff | calendario | — |
| 8 | Back-to-back (0/1) ×2 | calendario | — |
| 9 | Densidad de calendario (partidos en 7 días) | calendario | — |
| 10 | Viaje (km y husos) | coordenadas de arena | — |
| 11 | Altitud del pabellón | tabla estática | — |
| 12 | Ventaja de cancha | constante por equipo, estimada | 3 temporadas |
| 13 | Disponibilidad de estrellas | minutos proyectados de top-3 | lesiones + histórico |
| 14 | Minutos proyectados del equipo | modelo de minutos | — |
| 15 | Edad media ponderada por minutos | roster | — |
| 16 | Continuidad de plantilla | % minutos retenidos | temporada |
| 17 | Diferencial de triples (3PAr y %) | decay | 15 partidos |
| 18 | Diferencial de tiros libres (FTr) | decay | 15 partidos |
| 19 | Diferencial de rebote | decay | 15 partidos |
| 20 | Diferencial de pérdidas | decay | 15 partidos |
| 21 | Historial directo (H2H) | 3 temporadas, ponderado | — |
| 22 | Fatiga de viaje acumulada (14 días) | calendario | — |
| 23 | Contexto: playoffs / IST / play-in | `season_type` | — |
| 24 | Árbitros asignados (tendencia de faltas) | solo si hay asignación | — |
| 25 | Probabilidad Elo | derivada | — |

**Regla:** ningún feature puede usar información del partido que se predice. El H2H usa solo partidos anteriores a `as_of`. La disponibilidad de jugadores usa el último reporte con `timestamp <= as_of`.

---

## 4. Modelo

### 4.1 Arquitectura

1. **Regresión de margen** (LightGBM, objetivo Huber, `alpha≈8`) → `pred_margin`.
2. **Distribución**: σ estimada por quantile regression (P10/P90) o por residuo histórico condicionado a |margen| esperado.
3. **Probabilidad**: `p_home_win = P(margen > 0)` bajo la distribución ajustada (normal con σ, corregida por asimetría empírica). Esto garantiza coherencia entre margen y probabilidad: **una sola cabeza**, dos salidas. No hay clasificador independiente que contradiga al regresor.
4. **Total**: segundo regresor (LightGBM) sobre puntos totales, con su propio σ.

### 4.2 Por qué no una red neuronal

Con ~1.200 partidos por temporada y 25 features, un GBM tabular es el estado del arte práctico. Una red aporta varianza, no señal. Se reevalúa si el dataset supera 50.000 partidos con tracking por posesión.

### 4.3 Entrenamiento

- **Ventana expansiva**, walk-forward por fecha. Nunca `train_test_split` aleatorio.
- Mínimo 2 temporadas de historia para el primer modelo; a partir de ahí se añade cada temporada.
- Reentrenamiento: semanal en temporada, mensual en offseason.
- Hiperparámetros: búsqueda bayesiana (Optuna) **dentro** de cada fold de entrenamiento. Nunca sobre el test.

### 4.4 Evaluación (protocolo fijo)

| Métrica | Umbral de aceptación |
|---|---|
| Log loss | mejor que Elo en 3/3 temporadas de test |
| Brier | < 0.22 |
| Acierto de ganador | ≥ 65 % en test |
| MAE margen | ≤ 10.5 |
| Pendiente de calibración | [0.90, 1.10] |
| Intercepto de calibración | [-0.05, 0.05] |
| ECE (error de calibración esperado) | < 0.03 |

Segmentación obligatoria del reporte: local/visitante, favorito/underdog, back-to-back, descanso ≥3 días, playoffs, primeros 20 partidos de temporada. **Si un segmento empeora >5 % respecto al baseline, se documenta y no se oculta.**

### 4.5 Inferencia sobre las métricas

Adoptado de `Proyecto Sabermetria` (`inference.py`). Sin esto, "mejoró" es una opinión.

- **Bootstrap de bloques semanales** (1.000 réplicas), no i.i.d.: los partidos de una misma semana comparten información (viajes, lesiones, rachas). Bloques de 7 días, remuestreo con reemplazo.
- **IC95 %** para Δ log loss y Δ Brier contra el baseline.
- **p-valor unilateral** de la mejora, y **Benjamini-Hochberg** al comparar varios segmentos o modelos (FDR 5 %).
- **Brier Skill Score** y **descomposición de Murphy** (fiabilidad, resolución, incertidumbre).
- **ECE** con bins de 0,05 y recuento por bin (un bin con n<30 no se grafica).
- **Regla de publicación:** ninguna afirmación de mejora aparece en `/model` sin IC y q. Si el IC cruza 0, se escribe "empate estadístico", no "mejora".

---

## 5. Simulación de temporada

Monte Carlo, 10.000 réplicas (≈ segundos en numpy vectorizado).

1. **Fuerza de equipo**: no se usa el punto estimado. Se muestrea de la **posterior** (`AdjNet` ± su error estándar) para propagar incertidumbre. Sin esto, las probabilidades de título salen artificialmente seguras.
2. **Calendario restante**: del schedule oficial. Partidos ya jugados se fijan con su resultado real.
3. **Cada partido**: `p_home_win` del modelo + muestreo. Se acumulan W-L.
4. **Desempates**: se implementan los criterios oficiales en orden (H2H, récord de división, récord de conferencia, ...). Si un criterio requiere datos que faltan, se usa sorteo documentado y se marca `tiebreak_approximate: true`.
5. **Play-in**: 7 vs 8 (gana → seed 7), 9 vs 10 (gana → juega contra perdedor de 7-8 por seed 8).
6. **Bracket**: mejor de 7, ventaja de cancha por récord, modelo por partido con `season_type='playoffs'`.
7. **Salidas**: distribución de seed (1–15), probabilidad de playoffs, de rondas, de título, distribución de victorias (media, P10, P90).

**Validación:** suma de probabilidades de título = 1.000 ±0.001; los 30 equipos aparecen; el histograma de victorias simuladas debe reproducir la media observada de temporadas pasadas ±0.5.

---

## 6. Proyección de jugadores

1. **Minutos**: LightGBM sobre contexto (equipo, descanso, estado de lesión, histórico de minutos, rol). MAE objetivo ≤6 min.
2. **Tasas por minuto**: shrunk (empirical Bayes) + curva de edad por posición (pico 25–29, caída a partir de 30, ajustada con 10 temporadas de datos, no importada de otro deporte).
3. **Agregación**: suma de proyecciones de jugadores ≈ proyección de equipo ±2 puntos. Si no cuadra, hay un bug, no una casualidad.
4. **Publicación**: media + intervalo P10–P90. Nunca un número solo.

---

## 7. Incertidumbre y escenarios

- Toda predicción viaja con `margin_sd` y, cuando aplica, `p10`/`p90`.
- **Escenario de lesión**: si se autoriza la capa de lesiones, se publica `p_home_win` con el roster confirmado y, si hay duda, la banda entre "juega" y "no juega". Esa banda es información, no ruido.
- Sin fuente de lesiones (v1 gratis): el modelo usa minutos proyectados históricos y **declara** que no sabe quién juega. El dashboard muestra `injury_data: unavailable`. No se finge.

---

## 8. Checklist anti-fuga (se corre en CI)

- [ ] Ninguna feature tiene `timestamp > as_of`.
- [ ] Ningún agregado incluye el partido objetivo.
- [ ] Ningún escalado/encoding se ajusta sobre el test.
- [ ] Ningún hiperparámetro se elige mirando el test.
- [ ] Ninguna media móvil usa `center=True`.
- [ ] El H2H excluye el partido objetivo y los posteriores.
- [ ] La variable objetivo no aparece como feature (ni derivada: `total = home+away` prohibido).
- [ ] Las simulaciones de temporada no usan resultados futuros.

Un test de fuga sintética: se inyecta un feature con el resultado real y el modelo debe dispararse a AUC>0.99. Si no se dispara, el test está roto.

---

## 9. Gobierno de modelos

| Regla | Detalle |
|---|---|
| Champion / challenger | Solo un `model_run` activo por `kind` |
| Promoción | Challenger debe superar al champion en los últimos 100 partidos OOS **y** mantener calibración |
| Rollback | `ml.model_runs.is_active=false` en un comando; las predicciones viejas quedan guardadas |
| Congelado | Las predicciones se guardan **antes** del partido y no se sobrescriben. Eso permite auditar el historial real |
| Registro | Cada predicción guarda `features` completas; se puede reproducir el cálculo |
