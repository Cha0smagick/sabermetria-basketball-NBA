-- 001_init.sql — esquema completo.
-- Nada se descarta: toda tabla de core/agg lleva extra jsonb.
-- ops se crea primero porque core.games referencia ops.source_docs.

create schema if not exists ops;
create schema if not exists core;
create schema if not exists agg;
create schema if not exists ml;

do $$ begin
  create type ops.source as enum
    ('cdn_nba','stats_nba','data_nba','nba_data_bulk','bref','bdl','espn_sdv','manual');
exception when duplicate_object then null; end $$;

do $$ begin
  create type core.season_type as enum ('preseason','regular','ist','playin','playoffs');
exception when duplicate_object then null; end $$;

do $$ begin
  create type core.game_state as enum
    ('scheduled','in_progress','final','postponed','canceled','delayed','suspended','abandoned','unknown');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------- ops

create table if not exists ops.source_docs (
  id          bigserial primary key,
  source      ops.source not null,
  url         text not null,
  http_status int not null,
  fetched_at  timestamptz not null default now(),
  sha256      text not null,
  body        jsonb not null,
  unique (source, url, sha256)
);
create index if not exists source_docs_source_fetched_idx
  on ops.source_docs (source, fetched_at desc);

create table if not exists ops.sources (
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

create table if not exists ops.ingest_runs (
  run_id      bigint generated always as identity primary key,
  task        text not null,
  target      text,
  source      ops.source not null,
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  status      text not null check (status in ('running','ok','failed','skipped')),
  rows        int,
  error       text,
  extra       jsonb not null default '{}'
);
create index if not exists ingest_runs_task_idx on ops.ingest_runs (task, started_at desc);

create table if not exists ops.data_quality (
  check_id   bigint generated always as identity primary key,
  game_id    char(10),
  check_name text not null,
  passed     boolean not null,
  detail     jsonb,
  ran_at     timestamptz not null default now()
);
create index if not exists data_quality_fail_idx
  on ops.data_quality (check_name, ran_at desc) where not passed;

create table if not exists ops.api_keys (
  key_hash   text primary key,
  salt       text not null,
  label      text not null,
  plan       text not null check (plan in ('free','internal')),
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

-- ---------------------------------------------------------------- core

create table if not exists core.teams (
  team_id      int primary key,
  abbreviation text not null unique,
  city         text not null,
  name         text not null,
  full_name    text not null,
  conference   text check (conference in ('East','West')),
  division     text,
  active_from  date,
  active_to    date,
  extra        jsonb not null default '{}',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table if not exists core.seasons (
  season_id  text primary key,
  start_year int not null unique,
  end_year   int not null,
  extra      jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create table if not exists core.players (
  player_id   bigint primary key,
  first_name  text,
  last_name   text,
  full_name   text not null,
  birth_date  date,
  height_in   smallint,
  weight_lb   smallint,
  position    text,
  country     text,
  draft_year  smallint,
  draft_round smallint,
  draft_pick  smallint,
  is_active   boolean not null default false,
  extra       jsonb not null default '{}',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists core.player_stints (
  player_id  bigint not null references core.players,
  team_id    int not null references core.teams,
  season_id  text not null references core.seasons,
  start_date date,
  end_date   date,
  jersey     text,
  source     ops.source not null,
  extra      jsonb not null default '{}',
  primary key (player_id, team_id, season_id)
);

create table if not exists core.external_ids (
  entity       text not null check (entity in ('team','player','game')),
  source       text not null,
  external_id  text not null,
  canonical_id text not null,
  confidence   text not null check (confidence in ('exact','name_match','manual')),
  method       text,
  created_at   timestamptz not null default now(),
  primary key (source, entity, external_id)
);
create index if not exists external_ids_canonical_idx
  on core.external_ids (entity, canonical_id);

create table if not exists core.games (
  game_id       char(10) primary key,
  season_id     text not null references core.seasons,
  season_type   core.season_type not null,
  game_date     timestamptz not null,
  home_team_id  int not null references core.teams,
  away_team_id  int not null references core.teams,
  home_score    int,
  away_score    int,
  periods       smallint,
  state         core.game_state not null,
  venue         text,
  attendance    int,
  officials     jsonb,
  extra         jsonb not null default '{}',
  source_doc_id bigint references ops.source_docs,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (home_team_id <> away_team_id)
);
create index if not exists games_date_idx on core.games (game_date desc);
create index if not exists games_season_idx on core.games (season_id, season_type);

create table if not exists core.pbp_events (
  game_id         char(10) not null,
  season_id       text not null,
  seq             int not null,
  period          smallint not null,
  clock           text not null,
  clock_seconds   numeric(7,2) not null,
  elapsed_seconds numeric(9,2) not null,
  team_id         int,
  player_id       bigint,
  event_type      text not null,
  event_subtype   text,
  description     text,
  home_score      int,
  away_score      int,
  score_margin    int,
  x               numeric(6,2),
  y               numeric(6,2),
  shot_zone       text,
  possession_team_id int,
  is_garbage_time boolean not null default false,
  extra           jsonb not null default '{}',
  primary key (game_id, season_id, seq)
) partition by list (season_id);

create table if not exists core.pbp_events_default
  partition of core.pbp_events default;
create index if not exists pbp_events_game_seq_idx on core.pbp_events (game_id, seq);

create table if not exists core.shots (
  shot_id       bigint generated always as identity primary key,
  game_id       char(10) not null,
  season_id     text not null,
  event_seq     int not null,
  player_id     bigint not null,
  team_id       int not null,
  period        smallint not null,
  clock_seconds numeric(7,2) not null,
  x             numeric(6,2) not null,
  y             numeric(6,2) not null,
  distance_ft   numeric(5,2) not null,
  angle_deg     numeric(6,2) not null,
  zone          text not null,
  shot_type     text,
  made          boolean not null,
  points        smallint not null check (points in (2,3)),
  assisted_by   bigint,
  blocked_by    bigint,
  extra         jsonb not null default '{}',
  foreign key (game_id, season_id, event_seq)
    references core.pbp_events (game_id, season_id, seq)
);
create index if not exists shots_player_idx on core.shots (player_id, game_id);
create index if not exists shots_team_idx on core.shots (team_id, game_id);

create table if not exists core.possessions (
  poss_id         bigint generated always as identity primary key,
  game_id         char(10) not null,
  season_id       text not null,
  period          smallint not null,
  start_seq       int not null,
  end_seq         int not null,
  offense_team_id int not null,
  defense_team_id int not null,
  points          smallint not null,
  start_type      text,
  end_type        text,
  seconds         numeric(6,2) not null,
  is_garbage_time boolean not null default false,
  lineup_off      int[] not null,
  lineup_def      int[] not null,
  extra           jsonb not null default '{}',
  check (cardinality(lineup_off) = 5),
  check (cardinality(lineup_def) = 5)
);
create index if not exists possessions_game_idx on core.possessions (game_id, period, start_seq);
create index if not exists possessions_lineup_off_idx on core.possessions using gin (lineup_off);
create index if not exists possessions_lineup_def_idx on core.possessions using gin (lineup_def);

create table if not exists core.stints (
  stint_id      bigint generated always as identity primary key,
  game_id       char(10) not null,
  season_id     text not null,
  team_id       int not null,
  start_seq     int not null,
  end_seq       int not null,
  lineup        int[] not null,
  points_for    smallint not null,
  points_against smallint not null,
  possessions   smallint not null,
  extra         jsonb not null default '{}',
  check (cardinality(lineup) = 5)
);

create table if not exists core.team_box (
  game_id    char(10) not null references core.games,
  team_id    int not null references core.teams,
  is_home    boolean not null,
  minutes    numeric(6,2) not null,
  pts int, fgm int, fga int, fg3m int, fg3a int, ftm int, fta int,
  oreb int, dreb int, reb int, ast int, stl int, blk int, tov int, pf int,
  plus_minus smallint,
  extra jsonb not null default '{}',
  primary key (game_id, team_id)
);

create table if not exists core.player_box (
  game_id   char(10) not null references core.games,
  player_id bigint not null references core.players,
  team_id   int not null references core.teams,
  started   boolean not null default false,
  minutes   numeric(6,2) not null,
  pts int, fgm int, fga int, fg3m int, fg3a int, ftm int, fta int,
  oreb int, dreb int, reb int, ast int, stl int, blk int, tov int, pf int,
  plus_minus smallint,
  extra jsonb not null default '{}',
  primary key (game_id, player_id)
);

-- ---------------------------------------------------------------- ml

create table if not exists ml.model_runs (
  model_run_id  bigint generated always as identity primary key,
  kind          text not null,
  version       text not null,
  trained_at    timestamptz not null default now(),
  train_from    date not null,
  train_to      date not null,
  params        jsonb not null,
  metrics       jsonb not null,
  artifact_path text not null,
  is_active     boolean not null default false
);
create unique index if not exists model_runs_one_active
  on ml.model_runs (kind) where is_active;

create table if not exists ml.predictions (
  prediction_id bigint generated always as identity primary key,
  model_run_id  bigint not null references ml.model_runs,
  game_id       char(10) not null references core.games,
  as_of         timestamptz not null,
  p_home_win    numeric(5,4) not null check (p_home_win between 0 and 1),
  pred_margin   numeric(5,2) not null,
  pred_total    numeric(6,2) not null,
  margin_sd     numeric(5,2),
  features      jsonb not null,
  extra         jsonb not null default '{}',
  unique (model_run_id, game_id, as_of)
);
create index if not exists predictions_game_idx on ml.predictions (game_id, as_of desc);
