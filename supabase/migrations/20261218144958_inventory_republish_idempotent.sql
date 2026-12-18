create or replace function public.map_publish_inventory(p_source_name text,p_source_sha256 text,p_source_storage_path text,p_lots jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare v_org uuid; v_version uuid; v_lot jsonb; v_lot_id uuid;
begin
 if not private.is_owner() then raise exception 'Solo el propietario puede publicar el inventario.' using errcode='42501'; end if;
 if p_source_sha256 !~ '^[0-9a-f]{64}$' or jsonb_typeof(p_lots)<>'array' or jsonb_array_length(p_lots)>10000 then raise exception 'Inventario inválido.'; end if;
 v_org:=private.current_org_id();
 if exists(select 1 from jsonb_array_elements(p_lots) x where coalesce(nullif(btrim(x->>'ID_UNICO'),''),'')='') then raise exception 'Todos los lotes requieren ID_UNICO.'; end if;
 if exists(select 1 from (select lower(btrim(x->>'ID_UNICO')) key,count(*) n from jsonb_array_elements(p_lots) x group by 1 having count(*)>1) d) then raise exception 'El inventario contiene ID_UNICO duplicados.'; end if;
 if exists(select 1 from jsonb_array_elements(p_lots) x where jsonb_typeof(x->'geometry')<>'object' or x->'geometry'->>'type' not in ('Polygon','MultiPolygon')) then raise exception 'El inventario incluye geometría no poligonal.'; end if;
 select id into v_version from public.map_inventory_versions where organization_id=v_org and source_sha256=p_source_sha256;
 if found then
   update public.map_inventory_versions set status='superseded' where organization_id=v_org and status='published';
   update public.map_inventory_versions set status='published',published_by=(select auth.uid()),published_at=now(),source_storage_path=p_source_storage_path where id=v_version;
   return v_version;
 end if;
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
