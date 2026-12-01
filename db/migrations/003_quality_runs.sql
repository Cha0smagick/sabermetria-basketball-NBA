-- 003_quality_runs.sql — cada pasada de validación es identificable.
alter table ops.data_quality add column if not exists run_id uuid;

create index if not exists data_quality_run_idx on ops.data_quality (run_id);
