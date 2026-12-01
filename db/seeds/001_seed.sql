-- 001_seed.sql — equipos, temporadas y catálogo de fuentes. Idempotente.

insert into core.teams (team_id, abbreviation, city, name, full_name, conference, division) values
  (1610612737,'ATL','Atlanta','Hawks','Atlanta Hawks','East','Southeast'),
  (1610612738,'BOS','Boston','Celtics','Boston Celtics','East','Atlantic'),
  (1610612739,'CLE','Cleveland','Cavaliers','Cleveland Cavaliers','East','Central'),
  (1610612740,'NOP','New Orleans','Pelicans','New Orleans Pelicans','West','Southwest'),
  (1610612741,'CHI','Chicago','Bulls','Chicago Bulls','East','Central'),
  (1610612742,'DAL','Dallas','Mavericks','Dallas Mavericks','West','Southwest'),
  (1610612743,'DEN','Denver','Nuggets','Denver Nuggets','West','Northwest'),
  (1610612744,'GSW','Golden State','Warriors','Golden State Warriors','West','Pacific'),
  (1610612745,'HOU','Houston','Rockets','Houston Rockets','West','Southwest'),
  (1610612746,'LAC','LA','Clippers','LA Clippers','West','Pacific'),
  (1610612747,'LAL','Los Angeles','Lakers','Los Angeles Lakers','West','Pacific'),
  (1610612748,'MIA','Miami','Heat','Miami Heat','East','Southeast'),
  (1610612749,'MIL','Milwaukee','Bucks','Milwaukee Bucks','East','Central'),
  (1610612750,'MIN','Minnesota','Timberwolves','Minnesota Timberwolves','West','Northwest'),
  (1610612751,'BKN','Brooklyn','Nets','Brooklyn Nets','East','Atlantic'),
  (1610612752,'NYK','New York','Knicks','New York Knicks','East','Atlantic'),
  (1610612753,'ORL','Orlando','Magic','Orlando Magic','East','Southeast'),
  (1610612754,'IND','Indiana','Pacers','Indiana Pacers','East','Central'),
  (1610612755,'PHI','Philadelphia','76ers','Philadelphia 76ers','East','Atlantic'),
  (1610612756,'PHX','Phoenix','Suns','Phoenix Suns','West','Pacific'),
  (1610612757,'POR','Portland','Trail Blazers','Portland Trail Blazers','West','Northwest'),
  (1610612758,'SAC','Sacramento','Kings','Sacramento Kings','West','Pacific'),
  (1610612759,'SAS','San Antonio','Spurs','San Antonio Spurs','West','Southwest'),
  (1610612760,'OKC','Oklahoma City','Thunder','Oklahoma City Thunder','West','Northwest'),
  (1610612761,'TOR','Toronto','Raptors','Toronto Raptors','East','Atlantic'),
  (1610612762,'UTA','Utah','Jazz','Utah Jazz','West','Northwest'),
  (1610612763,'MEM','Memphis','Grizzlies','Memphis Grizzlies','West','Southwest'),
  (1610612764,'WAS','Washington','Wizards','Washington Wizards','East','Southeast'),
  (1610612765,'DET','Detroit','Pistons','Detroit Pistons','East','Central'),
  (1610612766,'CHA','Charlotte','Hornets','Charlotte Hornets','East','Southeast')
on conflict (team_id) do update set
  abbreviation = excluded.abbreviation,
  city         = excluded.city,
  name         = excluded.name,
  full_name    = excluded.full_name,
  conference   = excluded.conference,
  division     = excluded.division,
  updated_at   = now();

do $$
declare y int;
begin
  for y in 1946..2026 loop
    insert into core.seasons (season_id, start_year, end_year)
    values (y::text || '-' || right((y + 1)::text, 2), y, y + 1)
    on conflict (season_id) do nothing;
  end loop;
end $$;

insert into ops.sources (id, name, url, auth, cadence, license, status, notes) values
  ('cdn_nba','NBA CDN','https://cdn.nba.com/static/json/','ninguna','2 min en vivo','ToS NBA.com','wired',
   'Scoreboard, boxscore y play-by-play oficial. Requiere headers de navegador.'),
  ('stats_nba','NBA Stats API','https://stats.nba.com/stats/','ninguna (headers)','diaria','ToS NBA.com','wired',
   'Agregados, tracking, hustle, synergy. Throttling agresivo; bloqueará en cloud.'),
  ('nba_data_bulk','shufinskiy/nba_data','https://github.com/shufinskiy/nba_data','ninguna','una vez','ver LICENSE del repo','wired',
   'PBP desde 1996/97, tiros, matchups. Backfill histórico en minutos.'),
  ('bref','Basketball-Reference','https://www.basketball-reference.com/','ninguna','manual','ToS Basketball-Reference','available',
   'Solo histórico previo a 1997. Max ~20 req/min.'),
  ('espn_sdv','ESPN via sportsdataverse','https://github.com/sportsdataverse/sportsdataverse-data/releases','ninguna','diaria','no documentada','available',
   'Acceso directo a site.api.espn.com devuelve 403; solo releases normalizados.'),
  ('bdl','BallDontLie','https://www.balldontlie.io/','API key','diaria','ToS del proveedor','rejected',
   'Requiere plan de pago para lesiones, lineups y odds. Presupuesto 0; descartada en v1.'),
  ('shufinskiy_nba_data','shufinskiy/nba_data (GitHub)','https://github.com/shufinskiy/nba_data','ninguna','una vez por temporada','Apache-2.0','available',
   'PBP 1996/97+, tiros y matchups. ~11 MB comprimido por temporada. Verificado: list_data.txt y HEAD 200.'),
  ('nba_api_docs','swar/nba_api (GitHub, respuestas)','https://github.com/swar/nba_api','ninguna','manual','MIT','wired',
   'Respuestas capturadas de stats.nba.com: commonallplayers (5.103 jugadores, carrera y equipo). Ingesta en scripts/ingest-bios.ts.'),
  ('nbadb','wyattowalsh/nbadb (GitHub)','https://github.com/wyattowalsh/nbadb','ninguna','manual','MIT','available',
   'Extraccion de stats.nba.com a SQL. Dataset-metadata de 1,7 MB. Pendiente evaluar volumen.'),
  ('llimllib_nba_data','llimllib/nba_data (GitHub)','https://github.com/llimllib/nba_data','ninguna','diaria','sin licencia','available',
   'Dumps de stats.nba.com y ESPN Analytics. Repo pequeno; revisar antes de cablear.')
on conflict (id) do update set
  name = excluded.name, url = excluded.url, auth = excluded.auth,
  cadence = excluded.cadence, license = excluded.license,
  status = excluded.status, notes = excluded.notes, updated_at = now();
