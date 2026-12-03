-- ===========================================================================
-- The online storage each agency uses (Admin → Control room, the owner 2026-12-03). Safe to run again.
-- Every document an agency's PC keeps online is in the bucket "keep" under "<its account id>/…" (cloudSync.js);
-- documents kept on Telegram are not in the storage and are not counted here.
-- Admin only (service_role): agencies cannot read each other's numbers.
-- ===========================================================================
create or replace function public.keep_admin_storage_use()
returns table (agency_id text, bytes bigint, files bigint)
language plpgsql stable security definer set search_path = public, storage as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Adal Keep Admin only'; end if;
  return query
    select split_part(o.name, '/', 1) as agency_id,
           coalesce(sum((o.metadata->>'size')::bigint), 0)::bigint as bytes,
           count(*)::bigint as files
    from storage.objects o
    where o.bucket_id = 'keep'
    group by 1;
end $$;
revoke all on function public.keep_admin_storage_use() from public, anon, authenticated;
grant execute on function public.keep_admin_storage_use() to service_role;
