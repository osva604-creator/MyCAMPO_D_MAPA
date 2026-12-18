create table private.map_labor_sources (
 organization_id uuid not null references private.organizations(id),
 source_id text not null,
 sheet_name text not null,
 source_name text not null,
 source_sha256 text not null,
 source_storage_path text,
 imported_at timestamptz not null default now(),
 primary key(organization_id,source_id,sheet_name)
);
create or replace function public.map_owner_import_labor(p_source_id text,p_source_name text,p_source_sha256 text,p_source_storage_path text,p_sheet_name text,p_events jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_org uuid; v_event jsonb; v_lot uuid; v_existing public.map_labor_events%rowtype; v_inserted integer:=0; v_updated integer:=0;
begin
 if not private.is_owner() then raise exception 'Solo el administrador puede importar labores.' using errcode='42501'; end if;
 if length(p_source_id)>200 or length(p_source_name)>300 or p_source_sha256 !~ '^[0-9a-f]{64}$' or jsonb_typeof(p_events)<>'array' or jsonb_array_length(p_events)>20000 then raise exception 'La fuente de labores no es válida.'; end if;
 v_org:=private.current_org_id();
 if exists(select 1 from jsonb_array_elements(p_events) e where coalesce(nullif(btrim(e->>'id_unico'),''),'')='' or coalesce(nullif(btrim(e->>'operation_key'),''),'')='' or coalesce(nullif(btrim(e->>'occurred_on'),''),'')='' or coalesce(nullif(btrim(e->>'labor_type'),''),'')='') then raise exception 'Hay eventos con lote, clave, fecha o tipo de labor vacío.'; end if;
 if exists(select 1 from (select e->>'operation_key' k,count(*) n from jsonb_array_elements(p_events) e group by 1 having count(*)>1) d) then raise exception 'La planilla contiene claves de operación repetidas.'; end if;
 if exists(select 1 from jsonb_array_elements(p_events) e left join public.map_lots l on l.organization_id=v_org and l.id_unico=btrim(e->>'id_unico') where l.id is null) then raise exception 'Hay ID_UNICO que no existe en el inventario oficial.'; end if;
 for v_event in select value from jsonb_array_elements(p_events) loop
   select id into v_lot from public.map_lots where organization_id=v_org and id_unico=btrim(v_event->>'id_unico');
   select * into v_existing from public.map_labor_events where organization_id=v_org and source_id=p_source_id and source_sheet=p_sheet_name and operation_key=v_event->>'operation_key';
   if found then
     if row(v_existing.lot_id,v_existing.occurred_on,v_existing.labor_type,v_existing.attributes,v_existing.source_sha256)
        is distinct from row(v_lot,(v_event->>'occurred_on')::date,v_event->>'labor_type',coalesce(v_event->'attributes','{}'::jsonb),p_source_sha256) then
       insert into public.map_labor_event_revisions(event_id,changed_by,prior_row) values(v_existing.id,(select auth.uid()),to_jsonb(v_existing));
       update public.map_labor_events set lot_id=v_lot,occurred_on=(v_event->>'occurred_on')::date,labor_type=v_event->>'labor_type',attributes=coalesce(v_event->'attributes','{}'::jsonb),planned_area_ha=nullif(v_event->>'planned_area_ha','')::numeric,executed_area_ha=nullif(v_event->>'executed_area_ha','')::numeric,source_operation_id=nullif(v_event->>'source_operation_id',''),source_sha256=p_source_sha256,active=true where id=v_existing.id;
       v_updated:=v_updated+1;
     end if;
   else
     insert into public.map_labor_events(organization_id,lot_id,source_id,source_sheet,source_row,source_operation_id,operation_key,occurred_on,labor_type,attributes,planned_area_ha,executed_area_ha,source_sha256)
     values(v_org,v_lot,p_source_id,p_sheet_name,(v_event->>'source_row')::integer,nullif(v_event->>'source_operation_id',''),v_event->>'operation_key',(v_event->>'occurred_on')::date,v_event->>'labor_type',coalesce(v_event->'attributes','{}'::jsonb),nullif(v_event->>'planned_area_ha','')::numeric,nullif(v_event->>'executed_area_ha','')::numeric,p_source_sha256);
     v_inserted:=v_inserted+1;
   end if;
 end loop;
 update public.map_labor_events e set active=false from public.map_lots l where e.lot_id=l.id and e.organization_id=v_org and e.source_id=p_source_id and e.source_sheet=p_sheet_name and e.active and not exists(select 1 from jsonb_array_elements(p_events) x where x->>'operation_key'=e.operation_key);
 insert into private.map_labor_sources(organization_id,source_id,sheet_name,source_name,source_sha256,source_storage_path,imported_at)
 values(v_org,p_source_id,p_sheet_name,p_source_name,p_source_sha256,p_source_storage_path,now()) on conflict(organization_id,source_id,sheet_name)
 do update set source_name=excluded.source_name,source_sha256=excluded.source_sha256,source_storage_path=excluded.source_storage_path,imported_at=now();
 return jsonb_build_object('inserted',v_inserted,'updated',v_updated,'events',jsonb_array_length(p_events));
end $$;
revoke all on function public.map_owner_import_labor(text,text,text,text,text,jsonb) from public,anon;
grant execute on function public.map_owner_import_labor(text,text,text,text,text,jsonb) to authenticated;
