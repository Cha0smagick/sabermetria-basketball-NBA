-- 004_valid_games.sql — un partido con cualquier check en rojo no entra en métricas ni predicciones.
create or replace view core.v_games_valid as
select g.game_id
from core.games g
where not exists (
  select 1
  from ops.data_quality q
  where q.game_id = g.game_id
    and not q.passed
    and q.run_id = (
      select run_id from ops.data_quality
      where run_id is not null order by ran_at desc limit 1
    )
);
