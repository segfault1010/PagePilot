-- Keep API-key and existing active-page callers on the original signature.
-- The status update uses the caller's monitored_pages RLS policies. Raising on
-- an invisible or unwritable row also rolls back the original insert.
create function public.create_inactive_monitored_page_atomic(
  p_org_id uuid, p_project_id uuid, p_canonical_url text, p_name text,
  p_cadence text, p_tags text[], p_page_limit int, p_status text
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  created jsonb;
  saved public.monitored_pages%rowtype;
begin
  if p_status is null or p_status not in ('paused', 'archived') then
    raise exception 'Invalid inactive page status' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.projects
    where id = p_project_id and organization_id = p_org_id
      and public.get_org_role(p_org_id) in ('owner', 'admin', 'member')
  ) then
    raise exception 'Project unavailable' using errcode = '42501';
  end if;
  created := public.create_monitored_page_atomic(
    p_org_id, p_project_id, p_canonical_url, p_name, p_cadence, p_tags, p_page_limit
  );
  update public.monitored_pages set status = p_status
  where id = (created->>'id')::uuid
    and project_id = p_project_id and organization_id = p_org_id
  returning * into strict saved;
  return to_jsonb(saved);
end;
$$;

revoke all on function public.create_inactive_monitored_page_atomic(uuid,uuid,text,text,text,text[],int,text) from public, anon;
grant execute on function public.create_inactive_monitored_page_atomic(uuid,uuid,text,text,text,text[],int,text) to authenticated;
