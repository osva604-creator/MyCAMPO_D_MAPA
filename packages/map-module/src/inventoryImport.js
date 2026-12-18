import { area } from '@turf/area';
import booleanValid from '@turf/boolean-valid';
import { strFromU8, unzipSync, zipSync } from 'fflate';
import { kml as parseKml } from '@tmcw/togeojson';

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const MAX_UNZIPPED_BYTES = 100 * 1024 * 1024;
const MAX_FEATURES = 10000;
const CRS_DEFINITIONS = Object.freeze({
  EPSG_4326: 'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]',
  ...Object.fromEntries(["2007", "1994"].flatMap(epoch => Array.from({length: 7}, (_,i) => {
    const zone=i+1, lon=-75+zone*3, east=zone*1000000+500000;
    const datum=epoch==='2007'?'D_POSGAR_2007':'D_POSGAR_1994';
    const title=epoch==='2007'?'POSGAR_2007':'POSGAR_1994';
    const wkt=`PROJCS["${title}_Argentina_Zone_${zone}",GEOGCS["GCS_${title}",DATUM["${datum}",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",${east}.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",${lon}.0],PARAMETER["Scale_Factor",1.0],PARAMETER["Latitude_Of_Origin",-90.0],UNIT["Meter",1.0]]`;
    return [`EPSG_${epoch}_${zone}`,wkt];
  }))),
});

const normPath = value => String(value||'').replace(/\\/g,'/').replace(/^\.\//,'');
const basename = value => normPath(value).split('/').at(-1);
const baseOf = value => normPath(value).replace(/\.[^.\/]+$/,'');
const extOf = value => basename(value).split('.').at(-1).toLowerCase();
const normalizeField = value => String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleUpperCase('en').replace(/[\s_\-]+/g,'');
const utf8 = bytes => new TextDecoder('utf-8').decode(bytes);

function unzip(bytes) {
  let expanded=0;
  try {
    return unzipSync(bytes,{filter:entry=>{expanded+=entry.originalSize;if(expanded>MAX_UNZIPPED_BYTES)throw new Error('El contenido descomprimido supera 100 MB.');return true;}});
  } catch(error) {
    if(/100 MB/.test(error.message))throw error;
    throw new Error('No se pudo leer el archivo comprimido. Revisá que sea un ZIP/KMZ válido.');
  }
}

function normalizedFeature(feature) {
  const geometry=feature?.geometry;
  if(geometry?.type!=='GeometryCollection'||!Array.isArray(geometry.geometries)||!geometry.geometries.length)return feature;
  if(!geometry.geometries.every(part=>['Polygon','MultiPolygon'].includes(part?.type)))return feature;
  const polygons=geometry.geometries.flatMap(part=>part.type==='Polygon'?[part.coordinates]:part.coordinates);
  return {...feature,geometry:polygons.length===1?{type:'Polygon',coordinates:polygons[0]}:{type:'MultiPolygon',coordinates:polygons}};
}

function featureCollections(value) {
  return (Array.isArray(value)?value:[value]).map((collection,index)=>({
    name:String(collection?.fileName||collection?.name||`Capa ${index+1}`),
    features:collection?.type==='FeatureCollection'?(collection.features||[]).map(normalizedFeature):[],
  }));
}

function shapefileLayer(entries, layerPath, crsKey, overrideCrs) {
  const names=Object.keys(entries), base=baseOf(layerPath), byExt={};
  for(const ext of ['shp','shx','dbf','prj','cpg']) {
    const path=names.find(name=>baseOf(name).toLocaleLowerCase('en')===base.toLocaleLowerCase('en')&&extOf(name)===ext);
    if(path)byExt[ext]=entries[path];
  }
  const missing=['shp','shx','dbf'].filter(ext=>!byExt[ext]);
  if(missing.length)return {name:basename(base),features:[],errors:[{code:'missing_components',message:`Faltan componentes del Shapefile: ${missing.map(x=>'.'+x).join(', ')}.`}]};
  let projection=overrideCrs&&crsKey?CRS_DEFINITIONS[crsKey]:(byExt.prj?strFromU8(byExt.prj):null);
  if(!projection)projection=crsKey?CRS_DEFINITIONS[crsKey]:null;
  if(!projection)return {name:basename(base),features:[],errors:[{code:'crs_required',message:'El Shapefile no trae .prj. Elegí el CRS de origen antes de importarlo.'}]};
  const cpg=byExt.cpg?strFromU8(byExt.cpg).trim().replace(/^['"]|['"]$/g,''):undefined;
  return import('shpjs').then(({default:shp})=>shp({shp:byExt.shp,shx:byExt.shx,dbf:byExt.dbf,prj:projection,cpg})).then(value=>{
    const collections=featureCollections(value);
    return {name:basename(base),features:collections.flatMap(x=>x.features),errors:[]};
  }).catch(error=>({name:basename(base),features:[],errors:[{code:'shapefile_parse',message:`No se pudo interpretar la capa ${basename(base)} ni transformar su CRS: ${error.message||'archivo inválido'}.` }]}));
}

/** Read an inventory file without publishing it. ZIP/KMZ may contain multiple layers. */
export async function inspectInventoryFiles(files,{crsKey=null,overrideCrs=false}={}) {
  const picked=Array.from(files||[]).filter(Boolean);
  if(!picked.length)throw new Error('Elegí un archivo KMZ/ZIP o los componentes del Shapefile.');
  if(picked.some(file=>file.size>MAX_UPLOAD_BYTES))throw new Error('Cada archivo debe pesar 25 MB o menos.');
  const allBytes=picked.reduce((sum,file)=>sum+file.size,0);
  if(allBytes>MAX_UPLOAD_BYTES)throw new Error('El conjunto de archivos supera 25 MB.');
  const extension=extOf(picked[0].webkitRelativePath||picked[0].name);
  if(picked.length===1&&extension==='kmz') {
    const entries=unzip(new Uint8Array(await picked[0].arrayBuffer())),kmls=Object.keys(entries).filter(name=>extOf(name)==='kml');
    if(kmls.length!==1)throw new Error('El KMZ debe incluir exactamente un archivo KML.');
    const doc=new DOMParser().parseFromString(strFromU8(entries[kmls[0]]),'text/xml');
    if(doc.querySelector('parsererror'))throw new Error('El KML del KMZ no contiene XML válido.');
    const parsed=parseKml(doc);
    return {format:'kmz',layers:featureCollections(parsed).map(x=>({...x,name:basename(kmls[0])})),originalFiles:picked};
  }
  if(picked.length===1&&extension==='zip') {
    const entries=unzip(new Uint8Array(await picked[0].arrayBuffer())),shapes=Object.keys(entries).filter(name=>extOf(name)==='shp');
    if(!shapes.length)throw new Error('El ZIP no contiene archivos .shp.');
    const layers=[];
    for(const path of shapes)layers.push(await shapefileLayer(entries,path,crsKey,overrideCrs));
    return {format:'shapefile-zip',layers,originalFiles:picked};
  }
  const paths=picked.map(file=>normPath(file.webkitRelativePath||file.name));
  const shapes=picked.filter(file=>extOf(file.webkitRelativePath||file.name)==='shp');
  if(!shapes.length)throw new Error('Seleccioná un .kmz, un Shapefile ZIP o componentes .shp/.shx/.dbf.');
  const layers=[];
  for(const shape of shapes) {
    const path=normPath(shape.webkitRelativePath||shape.name),base=baseOf(path),entries={};
    for(const ext of ['shp','shx','dbf','prj','cpg']) {
      const file=picked.find(candidate=>baseOf(candidate.webkitRelativePath||candidate.name).toLocaleLowerCase('en')===base.toLocaleLowerCase('en')&&extOf(candidate.webkitRelativePath||candidate.name)===ext);
      if(file)entries[`${base}.${ext}`]=new Uint8Array(await file.arrayBuffer());
    }
    layers.push(await shapefileLayer(entries,`${base}.shp`,crsKey,overrideCrs));
  }
  return {format:'shapefile-files',layers,originalFiles:picked,componentPaths:paths};
}

function geometryHectares(geometry) {
  if(!geometry||!['Polygon','MultiPolygon'].includes(geometry.type))throw new Error('El registro no es Polygon o MultiPolygon.');
  const polygons=geometry.type==='Polygon'?[geometry.coordinates]:geometry.coordinates;
  if(!Array.isArray(polygons)||!polygons.length)throw new Error('La geometría no contiene polígonos.');
  for(const polygon of polygons) {
    if(!Array.isArray(polygon)||!polygon.length)throw new Error('El polígono no contiene anillo exterior.');
    for(const ring of polygon) {
      if(!Array.isArray(ring)||ring.length<4)throw new Error('Cada anillo debe contener al menos cuatro coordenadas.');
      const first=ring[0],last=ring.at(-1);
      if(first?.[0]!==last?.[0]||first?.[1]!==last?.[1])throw new Error('Hay un anillo abierto; la última coordenada debe cerrar el polígono.');
      if(ring.some(point=>!Array.isArray(point)||point.length<2||!Number.isFinite(point[0])||!Number.isFinite(point[1])||Math.abs(point[0])>180||Math.abs(point[1])>90))
        throw new Error('Las coordenadas no están en WGS84 (longitud, latitud). Revisá el CRS del Shapefile.');
    }
  }
  if(!booleanValid({type:'Feature',properties:{},geometry}))throw new Error('La geometría es inválida: revisá anillos, cruces e islas.');
  const hectares=area(geometry)/10000;
  if(!Number.isFinite(hectares)||hectares<0.0001)throw new Error('El polígono tiene superficie nula o inválida.');
  return hectares;
}

/** Validate IDs and geometries while keeping one result per source row for review. */
export function validateInventoryLayer(layer,{idField=null}={}) {
  const sourceFeatures=layer?.features||[],properties=sourceFeatures.map(feature=>feature?.properties||{});
  const fields=[...new Set(properties.flatMap(value=>Object.keys(value)))];
  const resolved=idField||fields.find(field=>normalizeField(field)==='IDUNICO')||null;
  if(sourceFeatures.length>MAX_FEATURES) return {layerName:layer?.name||'Capa',idField:resolved,fields,rows:[],valid:false,validCount:0,errorCount:1,warningCount:0,globalErrors:[`La capa supera el límite de ${MAX_FEATURES} registros.`]};
  const rows=sourceFeatures.map((feature,index)=>{
    const errors=[],warnings=[],props=feature?.properties||{};
    if(!resolved)errors.push({code:'id_field_required',field:'ID_UNICO',message:'La capa no tiene un campo ID_UNICO; elegí explícitamente el campo que identifica al lote.'});
    const raw=resolved?props[resolved]:null;
    const idUnico=raw==null?'':String(raw).trim();
    if(!idUnico)errors.push({code:'empty_id',field:resolved||'ID_UNICO',message:'El ID_UNICO está vacío.'});
    if(typeof raw==='number')warnings.push({code:'numeric_id_format',field:resolved,message:'El ID se leyó como número. Si tenía ceros iniciales, el archivo ya pudo haberlos perdido.'});
    let areaHa=null;
    try{areaHa=geometryHectares(feature?.geometry);}catch(error){errors.push({code:'invalid_geometry',field:'geometry',message:error.message});}
    return {sourceIndex:index+1,id_unico:idUnico,geometry:feature?.geometry||null,attributes:{...props},area_ha:areaHa,errors,warnings};
  });
  const ids=new Map();
  for(const row of rows)if(row.id_unico){const existing=ids.get(row.id_unico)||[];existing.push(row.sourceIndex);ids.set(row.id_unico,existing);}
  for(const [id,indices] of ids)if(indices.length>1)for(const index of indices){
    const row=rows[index-1];row.errors.push({code:'duplicate_id',field:resolved||'ID_UNICO',message:`ID_UNICO duplicado (${id}); aparece en los registros ${indices.join(', ')}.`});
  }
  return {layerName:layer?.name||'Capa',idField:resolved,fields,rows,valid:rows.length>0&&rows.every(row=>row.errors.length===0),validCount:rows.filter(row=>!row.errors.length).length,errorCount:rows.reduce((n,row)=>n+row.errors.length,0),warningCount:rows.reduce((n,row)=>n+row.warnings.length,0)};
}

export function compareInventory(currentLots=[],draftRows=[]) {
  const existing=new Map(currentLots.map(row=>[String(row.id_unico||row.ID_UNICO||''),row]));
  const incoming=new Map(draftRows.filter(row=>row.id_unico).map(row=>[row.id_unico,row]));
  const added=[],changed=[],same=[],retired=[];
  for(const [id,row] of incoming) {
    const old=existing.get(id);
    if(!old){added.push(row);continue;}
    const prior=JSON.stringify([old.geometry,old.attributes||old.properties||{}]);
    const next=JSON.stringify([row.geometry,row.attributes||{}]);
    (prior===next?same:changed).push({current:old,draft:row});
  }
  for(const [id,row] of existing)if(!incoming.has(id))retired.push(row);
  return {added,changed,same,retired};
}

export async function zipOriginalFiles(files) {
  const entries={};
  for(const file of files||[])entries[normPath(file.webkitRelativePath||file.name)]=new Uint8Array(await file.arrayBuffer());
  if(!Object.keys(entries).length)throw new Error('No hay componentes originales para guardar.');
  return new File([zipSync(entries)],'shapefile-original.zip',{type:'application/zip'});
}

export const inventoryCrsOptions=Object.freeze([
  {key:'EPSG_4326',label:'WGS 84 (EPSG:4326)'},
  ...Array.from({length:7},(_,i)=>({key:`EPSG_2007_${i+1}`,label:`POSGAR 2007 / Argentina ${i+1} (EPSG:${5343+i})`})),
  ...Array.from({length:7},(_,i)=>({key:`EPSG_1994_${i+1}`,label:`POSGAR 94 / Argentina ${i+1} (EPSG:${22181+i})`})),
]);
