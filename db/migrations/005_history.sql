-- 005_history.sql — histórico derivado de PBP (shufinskiy/nba_data, Apache-2.0).
-- No es box oficial: solo lo que el play-by-play permite calcular con honestidad.

create table if not exists agg.team_season_shot (
  season_id text not null,
  team_id   int  not null,
  zone      text not null,
  att       int  not null,
  made      int  not null,
  points    int  not null,
  xpoints   numeric(10,2) not null,
  primary key (season_id, team_id, zone)
);

create table if not exists agg.team_season_adj (
  season_id text not null,
  team_id   int  not null,
  gp        int  not null,
  pace      numeric(6,2) not null,
  off       numeric(6,2) not null,
  def       numeric(6,2) not null,
  net       numeric(6,2) not null,
  off_adj   numeric(6,2) not null,
  def_adj   numeric(6,2) not null,
  net_adj   numeric(6,2) not null,
  primary key (season_id, team_id)
);
