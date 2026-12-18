create extension if not exists pgcrypto with schema extensions;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated;

create table private.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
);
create table private.owner_allowlist (
  email_sha256 text primary key check (email_sha256 ~ '^[0-9a-f]{64}$'),
  used_at timestamptz
);
create table private.memberships (
  organization_id uuid not null references private.organizations(id),
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner','viewer')),
  created_at timestamptz not null default now(),
  primary key (organization_id,user_id)
);
insert into private.organizations(name) values ('MyCAMPO Mapa');
-- SHA-256 of the owner email authorized by the project owner; no plaintext email is stored in this migration.
insert into private.owner_allowlist(email_sha256) values ('407f888650b4e8b109a5cb75d448f08e124376995327ed86aeb288a2807aba34');

create table public.map_inventory_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references private.organizations(id),
  version_number bigint generated always as identity,
  source_name text not null,
  source_sha256 text not null check (source_sha256 ~ '^[0-9a-f]{64}$'),
  source_storage_path text,
  status text not null default 'published' check (status in ('published','superseded')),
  lot_count integer not null check (lot_count >= 0),
  published_by uuid not null references auth.users(id),
  published_at timestamptz not null default now(),
  unique (organization_id, version_number),
  unique (organization_id, source_sha256)
);
create unique index map_one_published_inventory_per_org on public.map_inventory_versions(organization_id) where status='published';

create table public.map_lots (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references private.organizations(id),
  id_unico text not null,
  created_at timestamptz not null default now(),
  unique (organization_id,id_unico),
  unique (organization_id,id)
);
create table public.map_lot_versions (
  inventory_version_id uuid not null references public.map_inventory_versions(id),
  organization_id uuid not null references private.organizations(id),
  lot_id uuid not null,
  name text,
  geometry jsonb not null check (jsonb_typeof(geometry)='object'),
  properties jsonb not null default '{}'::jsonb check (jsonb_typeof(properties)='object'),
  area_ha numeric,
  primary key (inventory_version_id,lot_id),
  foreign key (organization_id,lot_id) references public.map_lots(organization_id,id)
);
create index map_lot_versions_geo_idx on public.map_lot_versions using gin(geometry);

create table public.map_labor_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references private.organizations(id),
  lot_id uuid not null,
  source_id text not null,
  source_sheet text not null,
  source_row integer not null check(source_row>0),
  source_operation_id text,
  operation_key text not null,
  occurred_on date not null,
  labor_type text not null,
  attributes jsonb not null default '{}'::jsonb check(jsonb_typeof(attributes)='object'),
  planned_area_ha numeric,
  executed_area_ha numeric,
  source_sha256 text not null check (source_sha256 ~ '^[0-9a-f]{64}$'),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique(organization_id,source_id,source_sheet,operation_key),
  foreign key(organization_id,lot_id) references public.map_lots(organization_id,id)
);
create table public.map_labor_event_revisions (
  id bigint generated always as identity primary key,
  event_id uuid not null references public.map_labor_events(id),
  changed_at timestamptz not null default now(),
  changed_by uuid references auth.users(id),
  prior_row jsonb not null
);
create table private.map_drive_sources (
  organization_id uuid primary key references private.organizations(id),
  folder_id text,
  enabled boolean not null default false,
  interval_minutes integer not null default 30 check(interval_minutes between 5 and 1440),
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  last_error text,
  updated_at timestamptz not null default now()
);
create table private.map_sync_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references private.organizations(id),
  source_id text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null check(status in ('running','succeeded','failed','skipped')),
  details jsonb not null default '{}'::jsonb
);

create or replace function private.current_org_id() returns uuid
language sql stable security definer set search_path='' as $$
  select organization_id from private.memberships where user_id=(select auth.uid()) limit 1
$$;
create or replace function private.is_owner() returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from private.memberships where user_id=(select auth.uid()) and role='owner')
$$;
revoke all on function private.current_org_id() from public,anon;
revoke all on function private.is_owner() from public,anon;

create or replace function public.map_claim_owner() returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_org uuid; v_email text; v_hash text;
begin
  select lower(btrim(email)) into v_email from auth.users where id=(select auth.uid()) and email_confirmed_at is not null;
  if v_email is null then raise exception 'Se requiere una sesión con correo confirmado.' using errcode='42501'; end if;
  v_hash:=encode(extensions.digest(convert_to(v_email,'UTF8'),'sha256'),'hex');
  if not exists(select 1 from private.owner_allowlist where email_sha256=v_hash and used_at is null) then
    raise exception 'Este usuario no está autorizado para administrar MyCAMPO Mapa.' using errcode='42501';
  end if;
  if exists(select 1 from private.memberships where role='owner') then raise exception 'El propietario inicial ya fue asignado.' using errcode='42501'; end if;
  select id into v_org from private.organizations order by created_at limit 1;
  insert into private.memberships(organization_id,user_id,role) values(v_org,(select auth.uid()),'owner');
  update private.owner_allowlist set used_at=now() where email_sha256=v_hash and used_at is null;
  return public.map_access_context();
end $$;

create or replace function public.map_access_context() returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce((select jsonb_build_object('organization_id',m.organization_id,'organization_name',o.name,'role',m.role)
 from private.memberships m join private.organizations o on o.id=m.organization_id where m.user_id=(select auth.uid()) limit 1),'{}'::jsonb)
$$;
create or replace function public.map_current_inventory() returns uuid
language sql stable security definer set search_path='' as $$
 select id from public.map_inventory_versions where organization_id=private.current_org_id() and status='published' limit 1
$$;
revoke all on function public.map_claim_owner() from public,anon;
revoke all on function public.map_access_context() from public,anon;
revoke all on function public.map_current_inventory() from public,anon;
grant execute on function public.map_claim_owner(),public.map_access_context(),public.map_current_inventory() to authenticated;

alter table public.map_inventory_versions enable row level security;
alter table public.map_lots enable row level security;
alter table public.map_lot_versions enable row level security;
alter table public.map_labor_events enable row level security;
alter table public.map_labor_event_revisions enable row level security;
revoke all on all tables in schema public from anon,authenticated;
grant select on public.map_inventory_versions,public.map_lots,public.map_lot_versions,public.map_labor_events to authenticated;
create policy map_inventory_member_read on public.map_inventory_versions for select to authenticated using(organization_id=private.current_org_id());
create policy map_lots_member_read on public.map_lots for select to authenticated using(organization_id=private.current_org_id());
create policy map_lot_versions_member_read on public.map_lot_versions for select to authenticated using(organization_id=private.current_org_id() and inventory_version_id=public.map_current_inventory());
create policy map_labor_member_read on public.map_labor_events for select to authenticated using(organization_id=private.current_org_id() and active);

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('map-originals','map-originals',false,52428800,array['application/vnd.google-earth.kmz','application/zip','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/geo+json','application/json','application/octet-stream'])
on conflict(id) do update set public=false,file_size_limit=52428800,allowed_mime_types=excluded.allowed_mime_types;
create policy map_originals_owner_read on storage.objects for select to authenticated using(bucket_id='map-originals' and private.is_owner());
create policy map_originals_owner_insert on storage.objects for insert to authenticated with check(bucket_id='map-originals' and private.is_owner());
create policy map_originals_owner_update on storage.objects for update to authenticated using(bucket_id='map-originals' and private.is_owner()) with check(bucket_id='map-originals' and private.is_owner());
create policy map_originals_owner_delete on storage.objects for delete to authenticated using(bucket_id='map-originals' and private.is_owner());

create or replace function public.map_publish_inventory(p_source_name text,p_source_sha256 text,p_source_storage_path text,p_lots jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare v_org uuid; v_version uuid; v_lot jsonb; v_lot_id uuid; v_seen text[]:=array[]::text[];
begin
 if not private.is_owner() then raise exception 'Solo el propietario puede publicar el inventario.' using errcode='42501'; end if;
 if p_source_sha256 !~ '^[0-9a-f]{64}$' or jsonb_typeof(p_lots)<>'array' or jsonb_array_length(p_lots)>10000 then raise exception 'Inventario inválido.'; end if;
 v_org:=private.current_org_id();
 if exists(select 1 from jsonb_array_elements(p_lots) x where coalesce(nullif(btrim(x->>'ID_UNICO'),''),'')='') then raise exception 'Todos los lotes requieren ID_UNICO.'; end if;
 if exists(select 1 from (select lower(btrim(x->>'ID_UNICO')) key,count(*) n from jsonb_array_elements(p_lots) x group by 1 having count(*)>1) d) then raise exception 'El inventario contiene ID_UNICO duplicados.'; end if;
 if exists(select 1 from jsonb_array_elements(p_lots) x where jsonb_typeof(x->'geometry')<>'object' or x->'geometry'->>'type' not in ('Polygon','MultiPolygon')) then raise exception 'El inventario incluye geometría no poligonal.'; end if;
 update public.map_inventory_versions set status='superseded' where organization_id=v_org and status='published';
 insert into public.map_inventory_versions(organization_id,source_name,source_sha256,source_storage_path,lot_count,published_by)
 values(v_org,p_source_name,p_source_sha256,p_source_storage_path,jsonb_array_length(p_lots),(select auth.uid())) returning id into v_version;
 for v_lot in select value from jsonb_array_elements(p_lots) loop
   insert into public.map_lots(organization_id,id_unico) values(v_org,btrim(v_lot->>'ID_UNICO')) on conflict(organization_id,id_unico) do nothing;
   select id into v_lot_id from public.map_lots where organization_id=v_org and id_unico=btrim(v_lot->>'ID_UNICO');
   insert into public.map_lot_versions(inventory_version_id,organization_id,lot_id,name,geometry,properties,area_ha)
   values(v_version,v_org,v_lot_id,nullif(v_lot->>'name',''),v_lot->'geometry',coalesce(v_lot->'properties','{}'::jsonb),nullif(v_lot->>'area_ha','')::numeric);
 end loop;
 return v_version;
end $$;
revoke all on function public.map_publish_inventory(text,text,text,jsonb) from public,anon;
grant execute on function public.map_publish_inventory(text,text,text,jsonb) to authenticated;

create or replace function public.map_owner_list_members() returns table(user_id uuid,email text,role text,created_at timestamptz)
language sql stable security definer set search_path='' as $$
 select m.user_id,u.email,m.role,m.created_at from private.memberships m join auth.users u on u.id=m.user_id
 where m.organization_id=private.current_org_id() and private.is_owner() order by m.created_at
$$;
revoke all on function public.map_owner_list_members() from public,anon;
grant execute on function public.map_owner_list_members() to authenticated;

-- A scheduled function may call this RPC only with a random token stored in Supabase Vault.
create or replace function private.map_due_drive_sync(p_token text) returns setof uuid
language plpgsql security definer set search_path='' as $$
declare v_secret text;
begin
 select decrypted_secret into v_secret from vault.decrypted_secrets where name='mycampo_mapa_drive_cron_token' limit 1;
 if v_secret is null or p_token is distinct from v_secret then raise exception 'Invalid cron token' using errcode='42501'; end if;
 return query update private.map_drive_sources s set last_attempt_at=now() where s.enabled and s.folder_id is not null
 and (s.last_attempt_at is null or s.last_attempt_at+make_interval(mins=>s.interval_minutes)<=now()) returning s.organization_id;
end $$;
revoke all on function private.map_due_drive_sync(text) from public,anon,authenticated;
grant execute on function private.map_due_drive_sync(text) to service_role;
