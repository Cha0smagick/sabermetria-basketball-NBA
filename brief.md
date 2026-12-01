# brief.md — Sabermetría NBA completa

**Estado:** planeación cerrada, sin código aún.
**Fecha:** 2026-11-30
**Dueño del resultado:** Adeptus Vinictus II (un solo tecnopriesta, ejecuta todo).

---

## 1. La petición, en una frase

Construir un producto de datos y analítica NBA —API pública + dashboard— que ingiera todas las fuentes abiertas, calcule sabermetría completa a nivel partido, jugador, equipo y temporada, y produzca predicciones calibradas y auditables.

## 2. Qué significa "completo"

Se define con números, no con adjetivos. Es contrato de aceptación, no marketing.

| Capa | Alcance | Desde |
|---|---|---|
| Box score por partido | Todos los partidos NBA, regular + playoffs + play-in + IST | 1946-47 (según fuente) |
| Play-by-play con eventos | Todos los partidos | 1996-97 |
| Coordenadas de tiro (x, y) | Todos los tiros | 1996-97 |
| Posesiones derivadas | Todas | 2000-01 (pbpstats) |
| Lineups en pista por evento | Todas | 1996-97 |
| Métricas de tracking agregadas | Temporada regular | 2013-14 (stats.nba.com) |
| Predicción de partido | Todos los partidos | desde 2017-18 para atrás (entrenamiento) |
| Predicción de temporada | Simulación Monte Carlo | temporada actual |

**Lo que NO existirá, y se dirá en la web:** coordenadas ópticas jugador-balon a 25 fps (Second Spectrum / Hawk-Eye). Es dato propietario de la NBA y sus licenciatarios. Cualquier "sabermetría total" que lo insinúe está mintiendo.

## 3. Qué significa "100% fiable"

No se promete. Se **mide** y se publica:

- Cada número del dashboard lleva `source`, `computed_at` y el `query_id` que lo produjo.
- Un panel de salud de datos muestra qué partidos fallaron validación.
- Cero tolerancia a inventar: si un campo falta, la API devuelve `null` con `coverage: "missing"`, nunca 0.
- Contrato de calidad: **≥99 %** de los partidos de la temporada actual pasan las 10 validaciones de `docs/02-modelo-datos.md` §7 dentro de 24 h. El 1 % restante aparece en cuarentena con motivo.

## 4. Restricción legal (bloqueante para uso comercial)

**Decisión del Maestro de forja (2026-11-30): alcance personal / investigación confirmado. Presupuesto 0 €.** No hay licencia comercial, no hay proveedor de pago, no hay redistribución.

`stats.nba.com`, `cdn.nba.com` y NBA.com están bajo los Términos de Uso de la NBA: prohibida la explotación comercial y la redistribución de datos sin licencia. Basketball-Reference prohíbe scraping agresivo (>20 req/min) y redistribución.

**Consecuencia:** este plan entrega un producto **personal / de investigación / open data interno**. Para venderlo como API pública de pago hay que sustituir la fuente primaria por un proveedor licenciado (Sportradar, Sportlogiq, Genius Sports) o negociar con la NBA. El código no cambia: la capa de ingesta ya está aislada detrás de adaptadores. Presupuesto de licencia estimado: 4-6 cifras anuales; fuera de alcance hasta que el producto demuestre tracción.

**Lo que la decisión de gasto elimina de v1:** lesiones (BallDontLie GOAT), alineaciones confirmadas, contratos, odds de pago y cualquier métrica que dependa de ellos. El dashboard los declara `unavailable` en lugar de rellenarlos.

## 5. Fuera de alcance en v1

- Apuestas reales, dinero, o consejo de apuestas. Solo probabilidad calibrada.
- Datos de lesiones en tiempo real con garantía (fuente gratuita no fiable → capa opcional).
- WNBA, G-League, NCAA, Euroliga. El esquema lo permite (`league_id`), no se implementa.
- App móvil nativa. El dashboard es responsive.
- Suscripciones, Stripe, cuentas de usuario. v1 es lectura pública con API keys gratuitas.

## 6. Criterio de éxito de v1

Un usuario abre el dashboard, elige un partido de esta noche, ve probabilidad + spread + total con su intervalo, y puede seguir la cadena hasta el evento de play-by-play que lo sustenta. Y puede pedir lo mismo por API en una llamada.
