# 02 — Modelo de datos

PostgreSQL 16. Un solo esquema `core` (núcleo) + `agg` (derivado) + `ml` (modelos) + `ops` (operación). Nada de columnas JSON para lo que se consulta; JSONB solo para el payload crudo y features.

---

## 1. Identificadores canónicos

| Entidad | Clave | Origen | Nota |
|---|---|---|---|
| Equipo | `team_id` int | NBA (`1610612737`) | Inmutable. Nunca usar abreviatura como clave (SEA→OKC) |
| Partido | `game_id` char(10) | NBA (`0022500001`) | Prefijo: `001` pretemporada, `002` regular, `003` All-Star, `004` playoffs, `005` play-in/IST |
| Jugador | `player_id` bigint | NBA person id | Inmutable |
| Temporada | `season_id` text | `2025-26` | Año de inicio explícito también en `start_year` |
| Posesión | `poss_id` bigint | Serial del ETL | Determinista por `(game_id, start_seq)` |
| Evento | `(game_id, seq)` | ETL | `seq` global 1..N, no el `EVENTNUM` por cuarto |

**Crosswalk obligatorio.** Las fuentes externas usan sus propios IDs (BDL 1–30, ESPN, B-Ref abreviaturas). Tabla `core.external_ids(entity, source, external_id, canonical_id, confidence, method)` con `confidence` real: `exact` (mapeo oficial), `name_match` (nombre + fecha nacimiento), `manual` (revisado por humano). **Prohibido** usar un ID con `confidence != exact` en producción sin pasar por revisión.

---

## 2. Núcleo

**Convención de casa (heredada de `Api Street League Skateboarding SLS`):**

- Toda tabla de `core.*` y `agg.*` lleva `extra jsonb not null default '{}'`. Nada se descarta: un campo nuevo de la fuente entra ahí antes de modelarse.
- Toda tabla mutable lleva `created_at` y `updated_at`.
- Toda fila derivada de una fuente lleva `source_doc_id` (FK a `ops.source_docs`), no un string suelto.
- En el DDL siguiente se muestra la convención completa en `games`; en las demás tablas se omite por brevedad y la migración la aplica a todas.

```sql
create schema if not exists core;
create schema if not exists agg;
create schema if not exists ml;
create schema if not exists ops;

create type core.season_type as enum ('preseason','regular','ist','playin','playoffs');
create type core.game_state as enum ('scheduled','in_progress','final','postponed','canceled','delayed','suspended','abandoned','unknown');
create type ops.source as enum ('cdn_nba','stats_nba','data_nba','nba_data_bulk','bref','bdl','espn_sdv','manual');

create table core.teams (
  team_id        int primary key,
  abbreviation   text not null,
  city           text not null,
  name           text not null,
  full_name      text not null,
  conference     text check (conference in ('East','West')),
  division       text,
  active_from    date,
  active_to      date,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create table core.seasons (
  season_id   text primary key,          -- '2025-26'
  start_year  int  not null,
  end_year    int  not null,
  created_at  timestamptz not null default now(),
  unique (start_year)
);

create table core.players (
  player_id    bigint primary key,
  first_name   text,
  last_name    text,
  full_name    text not null,
  birth_date   date,
  height_in    smallint,
  weight_lb    smallint,
  position     text,
  country      text,
  draft_year   smallint,
  draft_round  smallint,
  draft_pick   smallint,
  is_active    boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table core.player_stints (
  player_id   bigint not null references core.players,
  team_id     int    not null references core.teams,
  season_id   text   not null references core.seasons,
  start_date  date,
  end_date    date,
  jersey      text,
  source      ops.source not null,
  primary key (player_id, team_id, season_id)
);

create table core.external_ids (
  entity       text not null check (entity in ('team','player','game')),
  source       text not null,
  external_id  text not null,
  canonical_id text not null,
  confidence   text not null check (confidence in ('exact','name_match','manual')),
  method       text,
  created_at   timestamptz not null default now(),
  primary key (source, entity, external_id)
);
create index on core.external_ids (entity, canonical_id);

create table core.games (
  game_id       char(10) primary key,
  season_id     text not null references core.seasons,
  season_type   core.season_type not null,
  game_date     timestamptz not null,          -- UTC; hora local en raw
  home_team_id  int  not null references core.teams,
  away_team_id  int  not null references core.teams,
  home_score    int,
  away_score    int,
  periods       smallint,
  state         core.game_state not null,
  venue         text,
  attendance    int,
  officials     jsonb,                          -- [{name, role}]
  extra         jsonb not null default '{}',    -- convención: nada se descarta
  source_doc_id bigint references ops.source_docs,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (home_team_id <> away_team_id)
);
create index on core.games (game_date desc);
create index on core.games (season_id, season_type);
```

### 2.1 Play-by-play particionado

Volumen: ~37.000 partidos × ~450 eventos ≈ 17 M filas. Partición por temporada y BRIN en `seq`.

```sql
create table core.pbp_events (
  game_id         char(10) not null,
  season_id       text     not null,            -- denormalizado: clave de partición
  seq             int      not null,            -- 1..N, orden global del partido
  period          smallint not null,
  clock           text     not null,            -- 'PT11M32.00S' crudo
  clock_seconds   numeric(7,2) not null,        -- restante en el periodo
  elapsed_seconds numeric(9,2) not null,        -- desde el salto inicial
  team_id         int,
  player_id       bigint,
  event_type      text     not null,            -- 'shot','rebound','turnover','foul','substitution','period','free_throw','jump_ball','timeout','violation','ejection'
  event_subtype   text,
  description     text,
  home_score      int,
  away_score      int,
  score_margin    int,                          -- home - away
  x               numeric(6,2),                 -- pies, cancha normalizada
  y               numeric(6,2),
  shot_zone       text,
  possession_team_id int,
  is_garbage_time boolean not null default false,
  raw             jsonb,
  primary key (game_id, season_id, seq)
) partition by list (season_id);
```

Particiones: una por temporada (2000 en adelante; 1997–1999 en una partición `legacy`). ~600 k filas por partición, `CREATE INDEX` sobre `(game_id, seq)` y BRIN sobre `elapsed_seconds`. La migración `0003_pbp_partitions` genera las particiones con un loop en PL/pgSQL.

```sql
create table core.shots (
  shot_id      bigint generated always as identity primary key,
  game_id      char(10) not null,
  season_id    text     not null,
  event_seq    int      not null,
  player_id    bigint   not null,
  team_id      int      not null,
  period       smallint not null,
  clock_seconds numeric(7,2) not null,
  x            numeric(6,2) not null,
  y            numeric(6,2) not null,
  distance_ft  numeric(5,2) not null,
  angle_deg    numeric(6,2) not null,           -- 0 = línea de fondo, 90 = lateral
  zone         text     not null,                -- 'restricted','paint','mid_left','corner_3_left',...
  shot_type    text,                             -- 'layup','dunk','jumper','hook','fadeaway','tip'
  made         boolean  not null,
  points       smallint not null check (points in (2,3)),
  assisted_by  bigint,
  blocked_by   bigint,
  foreign key (game_id, season_id, event_seq) references core.pbp_events (game_id, season_id, seq)
);
create index on core.shots (player_id, game_id);
create index on core.shots (team_id, game_id);
```

### 2.2 Posesiones y stints

```sql
create table core.possessions (
  poss_id         bigint generated always as identity primary key,
  game_id         char(10) not null,
  period          smallint not null,
  start_seq       int not null,
  end_seq         int not null,
  offense_team_id int not null,
  defense_team_id int not null,
  points          smallint not null,
  start_type      text,   -- 'live','dead','off_rebound','after_timeout'
  end_type        text,   -- 'made_shot','missed_shot','turnover','ft','period_end'
  seconds         numeric(6,2) not null,
  is_garbage_time boolean not null default false,
  lineup_off      int[] not null,   -- 5 team_ids? NO: 5 player_ids
  lineup_def      int[] not null,
  check (cardinality(lineup_off) = 5),
  check (cardinality(lineup_def) = 5)
);
create index on core.possessions (game_id, period, start_seq);
create index on core.possessions using gin (lineup_off);
create index on core.possessions using gin (lineup_def);

create table core.stints (
  stint_id      bigint generated always as identity primary key,
  game_id       char(10) not null,
  team_id       int not null,
  start_seq     int not null,
  end_seq       int not null,
  lineup        int[] not null,
  points_for    smallint not null,
  points_against smallint not null,
  possessions   smallint not null,
  check (cardinality(lineup) = 5)
);
```

`int[]` de `player_id` puede exceder `int4` (IDs NBA ~2 000 000, caben). Se documenta: si algún día no cabe, migrar a `bigint[]`.

### 2.3 Box scores

```sql
create table core.team_box (
  game_id      char(10) not null references core.games,
  team_id      int not null references core.teams,
  is_home      boolean not null,
  minutes      numeric(6,2) not null,     -- 240 + 25*OT
  pts, fgm, fga, fg3m, fg3a, ftm, fta,
  oreb, dreb, reb, ast, stl, blk, tov, pf,
  plus_minus   smallint,
  primary key (game_id, team_id)
);

create table core.player_box (
  game_id      char(10) not null references core.games,
  player_id    bigint   not null references core.players,
  team_id      int      not null references core.teams,
  started      boolean  not null default false,
  minutes      numeric(6,2) not null,     -- 0 = no jugó
  pts, fgm, fga, fg3m, fg3a, ftm, fta,
  oreb, dreb, reb, ast, stl, blk, tov, pf,
  plus_minus   smallint,
  primary key (game_id, player_id)
);
```

Regla: `player_box.team_id` puede diferir de `player_stints.team_id` (traspaso a mitad de temporada). El grano correcto para agregados es `(game_id, player_id)`.

---

## 3. Derivado (recalculable, nunca fuente de verdad)

| Tabla | Grano | Contenido |
|---|---|---|
| `agg.team_game` | (game_id, team_id) | ritmo, ORtg, DRtg, four factors, shot profile, garbage-time filtrado |
| `agg.player_game` | (game_id, player_id) | TS, eFG, USG, AST%, TOV%, PIE, +/- por 100 |
| `agg.team_season` | (season_id, season_type, team_id) | todo lo anterior ponderado por posesión + ajustado por rival |
| `agg.player_season` | (season_id, season_type, player_id) | idem + RAPM, BPM, VORP, shot quality |
| `agg.lineup` | (season_id, lineup_key) | ORtg/DRtg/net con shrinkage empírico |
| `agg.standings` | (season_id, as_of) | W-L, SRS, seed proyectado |
| `agg.shot_zone` | (season_id, team_id/player_id, zone) | frecuencia, FG%, xFG%, PPS |

Todas llevan `computed_at` y `version` (hash del código de cálculo). Si cambia una fórmula, cambia `version` y se recalcula; nunca se mezclan versiones en una misma respuesta.

---

## 4. Modelos

```sql
create table ml.model_runs (
  model_run_id  bigint generated always as identity primary key,
  kind          text not null,           -- 'game_margin','game_winner','rapm','season_sim'
  version       text not null,
  trained_at    timestamptz not null default now(),
  train_from    date not null,
  train_to      date not null,
  params        jsonb not null,
  metrics       jsonb not null,           -- logloss, brier, mae, calibración
  artifact_path text not null,
  is_active     boolean not null default false
);

create table ml.predictions (
  prediction_id bigint generated always as identity primary key,
  model_run_id  bigint not null references ml.model_runs,
  game_id       char(10) not null references core.games,
  as_of         timestamptz not null,     -- instante del corte (anti-leakage)
  p_home_win    numeric(5,4) not null check (p_home_win between 0 and 1),
  pred_margin   numeric(5,2) not null,    -- home - away
  pred_total    numeric(6,2) not null,
  margin_sd     numeric(5,2),
  features      jsonb not null,
  unique (model_run_id, game_id, as_of)
);
create index on ml.predictions (game_id, as_of desc);
```

`as_of` es la columna más importante del sistema: toda feature debe tener `timestamp <= as_of`. El ETL rechaza la fila si no.

---

## 5. Operación

> Orden de migración: `001_init` crea `ops` **antes** que `core`, porque `core.games.source_doc_id` referencia `ops.source_docs`.

```sql
-- El crudo íntegro. Es la prueba de que un número existe.
create table ops.source_docs (
  id          bigserial primary key,
  source      ops.source not null,
  url         text not null,
  http_status int not null,
  fetched_at  timestamptz not null default now(),
  sha256      text not null,
  body        jsonb not null,
  unique (source, url, sha256)
);
create index on ops.source_docs (source, fetched_at desc);

-- Catálogo de fuentes, mismo formato que el de Proyecto Sabermetria.
create table ops.sources (
  id         text primary key,
  name       text not null,
  url        text not null,
  auth       text not null,
  cadence    text not null,
  license    text not null,
  status     text not null check (status in ('wired','available','rejected','manual')),
  notes      text,
  extra      jsonb not null default '{}',
  updated_at timestamptz not null default now()
);

create table ops.ingest_runs (
  run_id      bigint generated always as identity primary key,
  task        text not null,          -- 'schedule','live','final','bulk','aggregates'
  target      text,                   -- game_id o season_id
  source      ops.source not null,
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  status      text not null,          -- 'running','ok','failed','skipped'
  rows        int,
  error       text,
  extra       jsonb not null default '{}'
);

create table ops.data_quality (
  check_id   bigint generated always as identity primary key,
  game_id    char(10),
  check_name text not null,
  passed     boolean not null,
  detail     jsonb,
  ran_at     timestamptz not null default now()
);
create index on ops.data_quality (check_name, passed) where not passed;

create table ops.api_keys (
  key_hash   text primary key,        -- sha256(salt || key)
  salt       text not null,
  label      text not null,
  plan       text not null check (plan in ('free','internal')),
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
```

`ops.sources.status`: `wired` = la ingesta la consulta; `available` = endpoint documentado y verificado, aún no cableado; `rejected` = probada y descartada con motivo; `manual` = descarga puntual.

---

## 6. Prohibiciones de esquema

- No `float` para dinero ni probabilidades: `numeric`.
- No columnas "varias" (`stat1`, `stat2`): una columna por métrica.
- No `NULL` interpretado como 0 en la capa de API. La API expone `null` + `coverage`.
- No borrar crudo. `raw/` es inmutable y versionado por hash.
- No agregados sin `season_type`: regular y playoffs se separan siempre.

---

## 7. Las 10 validaciones (contrato de fiabilidad)

Se ejecutan por partido al terminar la ingesta. Un partido que falla **no desaparece**: queda en `ops.data_quality` y el dashboard lo marca.

| # | Validación | Regla | Tolerancia |
|---|---|---|---|
| 1 | Cobertura de calendario | todo `game_id` del schedule tiene fila en `core.games` | exacta |
| 2 | Puntos desde PBP | `sum(points)` de eventos = `home_score`+`away_score` | exacta |
| 3 | Puntos desde box | `2*FGM + 3PM + FTM = PTS` por equipo | exacta |
| 4 | Minutos | `sum(player_box.minutes) = 240 + 25*OT` por equipo | ±0.1 |
| 5 | Totales box vs PBP | FGM, FGA, 3PM, FTM, OREB, TOV por equipo | exacta |
| 6 | Posesiones equilibradas | `abs(poss_home - poss_away) <= 2` | ±2 |
| 7 | Agregado de temporada | `agg.team_season` = suma de `agg.team_game` | exacta |
| 8 | Cross-source | PTS/REB/AST vs Basketball-Reference o ESPN | exacta (0 si hay fuente) |
| 9 | Integridad PBP | `seq` contiguo 1..N, sin duplicados; reloj monótono | exacta |
| 10 | Coordenadas | todo tiro dentro de la cancha (94×50 ft) | ±0.5 ft |

**SLO:** ≥99 % de los partidos de la temporada en curso pasan 10/10 en <24 h. Panel público con el porcentaje real.

---

## 8. Cuarentena y reproceso

- Partido con cualquier check en rojo → `state='final'` pero `usable=false` en la vista de consumo.
- Reproceso idempotente: `sabermetria ingest --game <id> --force` reescribe desde `raw/`, recalcula derivados y revalida.
- Si el crudo no existe, se re-descarga. Si la fuente ya no lo tiene (raro en NBA), se marca `coverage='missing'` para siempre. Honestidad antes que relleno.
