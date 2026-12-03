-- ===========================================================================
-- Keeping Supabase small (2026-12-03, the owner: "keep it under 1 GB"). Run after keep-sync.sql. Safe to run again.
--
-- keep_trim_old(days) removes what only mattered for a short while, older than `days` (14 by default):
--   keep_changes        changes a PC already took in (applied_at set)
--   keep_calls          calls already answered or given up (status done / late) — their answers can be pictures
--   keep_join_requests  join requests already decided
--   typing              "is typing" marks (older than a day, whatever `days` says)
-- It never touches profiles, documents, photos, backups (keep_meta, keep_files, storage), agencies, devices or users.
-- It runs every night at 02:30 (UTC) when pg_cron is there; else Adal Keep Admin calls it once a day
-- (POST /rest/v1/rpc/keep_trim_old with the service key). Off: `select cron.unschedule('keep-trim-old')`.
-- ===========================================================================
create or replace function public.keep_trim_old(days int default 14) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cut timestamptz := now() - make_interval(days => greatest(days, 3)); a int; b int; c int; d int;
begin
  delete from keep_changes where applied_at is not null and applied_at < cut;          get diagnostics a = row_count;
  delete from keep_calls where status in ('done', 'late') and created_at < cut;        get diagnostics b = row_count;
  delete from keep_join_requests where decided_at is not null and decided_at < cut;    get diagnostics c = row_count;
  delete from typing where at < now() - interval '1 day';                             get diagnostics d = row_count;
  return jsonb_build_object('changes', a, 'calls', b, 'join_requests', c, 'typing', d, 'before', cut);
end $$;
revoke execute on function public.keep_trim_old(int) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('keep-trim-old') where exists (select 1 from cron.job where jobname = 'keep-trim-old');
    perform cron.schedule('keep-trim-old', '30 2 * * *', 'select public.keep_trim_old(14)');
  end if;
end $$;
