create table private.map_access_requests (
  user_id uuid primary key references auth.users(id) on delete cascade,
  requested_at timestamptz not null default now()
);
create or replace function public.map_request_access() returns void
language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from auth.users where id=(select auth.uid()) and email_confirmed_at is not null) then
  raise exception 'Confirmá tu correo antes de solicitar acceso.' using errcode='42501';
 end if;
 if exists(select 1 from private.memberships where user_id=(select auth.uid())) then return; end if;
 insert into private.map_access_requests(user_id) values((select auth.uid())) on conflict(user_id) do update set requested_at=now();
end $$;
create or replace function public.map_owner_pending_requests() returns table(user_id uuid,email text,requested_at timestamptz)
language sql stable security definer set search_path='' as $$
 select r.user_id,u.email,r.requested_at from private.map_access_requests r join auth.users u on u.id=r.user_id
 where private.is_owner() order by r.requested_at
$$;
create or replace function public.map_owner_approve_viewer(p_user_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not private.is_owner() then raise exception 'Solo el administrador puede aprobar usuarios.' using errcode='42501'; end if;
 if p_user_id=(select auth.uid()) then raise exception 'El administrador ya tiene acceso.'; end if;
 if not exists(select 1 from private.map_access_requests where user_id=p_user_id) then raise exception 'No existe una solicitud pendiente.'; end if;
 insert into private.memberships(organization_id,user_id,role) values(private.current_org_id(),p_user_id,'viewer')
 on conflict(organization_id,user_id) do update set role='viewer';
 delete from private.map_access_requests where user_id=p_user_id;
end $$;
create or replace function public.map_owner_revoke_viewer(p_user_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not private.is_owner() then raise exception 'Solo el administrador puede revocar usuarios.' using errcode='42501'; end if;
 delete from private.memberships where organization_id=private.current_org_id() and user_id=p_user_id and role='viewer';
end $$;
create or replace function public.map_owner_drive_source() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if not private.is_owner() then raise exception 'Solo el administrador puede consultar la configuración.' using errcode='42501'; end if;
 select jsonb_build_object('folder_id',folder_id,'enabled',enabled,'interval_minutes',interval_minutes,'last_attempt_at',last_attempt_at,'last_success_at',last_success_at,'last_error',last_error)
 into result from private.map_drive_sources where organization_id=private.current_org_id();
 return coalesce(result,jsonb_build_object('folder_id',null,'enabled',false,'interval_minutes',30,'last_attempt_at',null,'last_success_at',null,'last_error',null));
end $$;
create or replace function public.map_owner_set_drive_source(p_folder_id text,p_enabled boolean,p_interval_minutes integer) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not private.is_owner() then raise exception 'Solo el administrador puede configurar Drive.' using errcode='42501'; end if;
 if p_interval_minutes not between 5 and 1440 then raise exception 'El intervalo debe estar entre 5 y 1440 minutos.'; end if;
 insert into private.map_drive_sources(organization_id,folder_id,enabled,interval_minutes,updated_at)
 values(private.current_org_id(),nullif(btrim(p_folder_id),''),coalesce(p_enabled,false),p_interval_minutes,now())
 on conflict(organization_id) do update set folder_id=excluded.folder_id,enabled=excluded.enabled,interval_minutes=excluded.interval_minutes,updated_at=now();
end $$;
revoke all on function public.map_request_access(),public.map_owner_pending_requests(),public.map_owner_approve_viewer(uuid),public.map_owner_revoke_viewer(uuid),public.map_owner_drive_source(),public.map_owner_set_drive_source(text,boolean,integer) from public,anon;
grant execute on function public.map_request_access(),public.map_owner_pending_requests(),public.map_owner_approve_viewer(uuid),public.map_owner_revoke_viewer(uuid),public.map_owner_drive_source(),public.map_owner_set_drive_source(text,boolean,integer) to authenticated;
