-- 002_shot_result.sql — el resultado del tiro viene en `shotResult`, no en actionType.
alter table core.pbp_events add column if not exists shot_result text;

create index if not exists pbp_made_shots_idx
  on core.pbp_events (game_id)
  where shot_result = 'Made';
