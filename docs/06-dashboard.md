# 06 — Dashboard

Objetivo: que el número sea **rastreable**, no solo bonito. Cada métrica tiene un popover con fórmula, fuente y hora de cálculo.

Stack: Next.js 15 (App Router, React Server Components) + TypeScript + Tailwind + shadcn/ui + Recharts + SVG propio para la cancha.

---

## 1. Mapa de páginas

### 1.1 `/` — Slate (partidos de hoy)

- **Qué muestra:** tarjeta por partido: equipos, hora, `p_home_win`, margen esperado ± σ, total esperado, banda de incertidumbre, marca de lesiones (`disponible` / `sin datos`), estado (`programado` / `en curso` / `final`).
- **Arriba:** tira de salud de datos: `frescura`, `cobertura %`, `checks fallidos`. Si algo está mal, se ve antes que los números.
- **Interacción:** filtro por equipo, por conferencia; clic → detalle del partido.
- **Datos:** `GET /v1/predictions/games?date=`, `GET /v1/games?date=`, `GET /health/ready`.
- **Estados:** vacío (offseason: "no hay partidos; última fecha X"), error (banner con `request_id`), carga (skeleton con la forma exacta de la tarjeta).

### 1.2 `/games/[game_id]` — Detalle de partido

Orden vertical, de lo general a lo específico:

1. **Cabecera**: marcador, periodo/reloj, estado, `usable` (si el partido falló validación, banda roja "datos en cuarentena" y el motivo).
2. **Probabilidad de victoria en el tiempo**: línea 0–100 % con eje temporal por posesión; marcador de cambios de líder.
3. **Cancha de tiros**: hexbin o scatter con densidad; toggle `anotados / fallados / xPPS`; filtro por equipo y jugador; tooltip con `x, y, distancia, xFG, resultado`.
4. **Four Factors**: cuatro barras comparadas (equipo A vs B vs media de liga).
5. **Box score**: tabla básica; toggle "avanzado" (TS%, USG%, +/- por 100, PIE). Columnas ordenables.
6. **Posesiones**: timeline filtrable por `garbage_time`, con puntos por posesión acumulados.
7. **Lineups**: top 5 combinaciones por minutos con net rating y badge de muestra.
8. **Trazabilidad**: botón "¿de dónde sale esto?" → `meta.sources`, `computed_at`, `metrics_version`.

### 1.3 `/teams/[team_id]` — Equipo

- Cabecera: récord, seed proyectado, `AdjNet` con IC.
- Tendencia: `ORtg`/`DRtg` por partido (línea + banda de 10 partidos).
- Perfil de tiro: mapa de calor por zona con frecuencia y `xFG%`.
- Roster: barras de `RAPM` con IC; ordenar por impacto, minutos, edad.
- Matriz de lineups: heatmap de pares (top 8 jugadores) con `NetRtg` y posesiones.
- Calendario: resultados + predicciones de los próximos, con `p_win`.
- Cuatro factores vs liga (percentil).

### 1.4 `/players/[player_id]` — Jugador

- Cabecera: equipo, posición, edad, minutos, `RAPM` + IC, `BPM` (marcado `BPM-like` si no valida).
- Cancha de tiros personal + tabla por zona (`FGA`, `FG%`, `xFG%`, `PPS`, `xPPS`, `SM`).
- Tasas: `TS%`, `USG%`, `AST%`, `TOV%`, `TRB%` con percentil de liga.
- Splits: local/visitante, descanso, victoria/derrota, clutch, por mes.
- Proyección: puntos/rebotes/asistencias con P10–P90 y método declarado.
- On/Off: net rating con y sin el jugador, con muestra.

### 1.5 `/standings` — Clasificación y odds

- Tabla por conferencia: W-L, `AdjNet`, SRS, racha.
- Columnas de simulación: `P(playoffs)`, `P(seed 1-6)`, `P(título)`, victorias esperadas (P10–P90).
- Barra de distribución de victorias al hacer hover.
- Marca `tiebreak_approximate` cuando aplica.
- `as_of` visible y botón "recalcular" solo si el usuario es interno.

### 1.6 `/model` — Laboratorio

- Backtest por temporada: log loss, Brier, acierto, MAE margen (tabla + línea).
- Curva de calibración: predicho vs observado, con banda de confianza; diagonal de referencia.
- Importancia de features (permutation importance, no la nativa del GBM).
- Historial de predicciones: últimas 200 con resultado real, error y acierto acumulado.
- Comparación champion vs challenger.
- **Nada de esto se edita a mano.** Se lee de `ml.model_runs.metrics`.

### 1.7 `/data` — Salud de datos

- Frescura por tabla (última escritura, retraso).
- Cobertura por temporada (partidos esperados vs ingestados).
- Checks fallidos con `game_id` y detalle; enlace al partido.
- Catálogo de métricas (`GET /v1/metrics/catalog`) con fórmula y versión.
- Esto es público. La transparencia es el producto.

---

## 2. Componentes compartidos

| Componente | Notas |
|---|---|
| `MetricValue` | valor + unidad + popover (fórmula, fuente, `computed_at`, `metrics_version`) |
| `UncertaintyBar` | intervalo P10–P90 sobre una escala; nunca un punto solo |
| `CoverageBadge` | `full` / `partial` / `missing` con icono y texto, no solo color |
| `DataHealthStrip` | tira global de frescura/cobertura |
| `ShotChart` | SVG propio, cancha a escala real, zoom, filtros |
| `WinProbChart` | línea con área, marcador de posesión, tooltip con evento |
| `SortableTable` | `aria-sort`, teclado, paginación por cursor |
| `EmptyState` | mensaje específico, nunca "no data" |

### 2.1 Tokens de diseño

- Fondo `#0B0F14`, superficie `#121821`, texto `#E6EDF3`, secundario `#8B98A9`.
- Acento `#F5A524` (naranja balón), positivo `#3FB950`, negativo `#F85149`.
- **Paleta apta para daltonismo:** el par positivo/negativo se distingue también por forma y signo. Nunca solo color.
- Tipografía: Inter (UI) + JetBrains Mono (números tabulares). Números siempre `tabular-nums` para que las columnas no bailen.
- Densidad: 4 px de base, 8/12/16/24/32.
- Tema claro con los mismos tokens invertidos; contraste mínimo 4.5:1 en ambos.

---

## 3. Rendimiento

| Presupuesto | Valor |
|---|---|
| LCP en `/` (móvil 4G) | < 2.0 s |
| CLS | < 0.1 |
| INP | < 200 ms |
| JS en `/` | < 180 KB gzip |
| JS en `/games/[id]` | < 240 KB gzip (incluye cancha) |

Cómo:
- RSC para datos; cliente solo donde hay interacción.
- `revalidate` por tipo de dato (60 s live, 1 h final, 24 h histórico).
- La cancha se dibuja en SVG del servidor cuando no hay interacción; el filtro se hidrata.
- Sin librería de gráficas en `/` (tarjetas son HTML).
- Imágenes de logos vía `next/image` con `sizes` correcto.

---

## 4. Accesibilidad (WCAG 2.2 AA)

- Toda gráfica tiene **tabla alternativa** ("ver como tabla") accesible por teclado.
- Los colores nunca son el único canal: ±, forma, etiqueta.
- `aria-sort` en tablas; foco visible; skip-link; landmarks.
- Texto escalable al 200 % sin romper.
- Tooltips accesibles con foco, no solo hover.
- Movimiento reducido: `prefers-reduced-motion` desactiva animaciones de transición.

---

## 5. Responsive

| Breakpoint | Cambio |
|---|---|
| < 640 | una columna; navegación inferior; tablas con scroll horizontal y primera columna fija |
| 640–1024 | dos columnas; cancha a ancho completo |
| > 1024 | layout de escritorio; sidebar de navegación |

La cancha mantiene proporción 94:50 siempre. En móvil se permite zoom.

---

## 6. Manejo de errores y estados

- Error de API: banner con `title`, `detail` y `request_id` copiable.
- `coverage: partial`: badge + lista de campos faltantes.
- Partido en cuarentena: se muestra, con banda roja y enlace a `/data`.
- Sin datos de lesiones: `injury_data: unavailable` visible, no silencioso.
- Timeout: mensaje con reintento manual; nunca reintento automático infinito.

---

## 7. Lo que el dashboard NO hace

- No promete "100 % fiable". Muestra la cobertura real.
- No oculta los partidos que fallaron.
- No muestra una probabilidad sin intervalo.
- No mezcla regular y playoffs en una misma serie temporal sin etiqueta.
- No permite comparar números de `metrics_version` distintas sin aviso.
