import { unzipSync, zipSync, strToU8, strFromU8 } from 'fflate';
import { kml as parseKml } from '@tmcw/togeojson';
import { validateGeometry } from './geometry.js';

function safeUnzip(bytes) {
  let total = 0;
  return unzipSync(bytes, { filter: entry => {
    total += entry.originalSize;
    if (total > 25 * 1024 * 1024) throw Error('El archivo descomprimido supera 25 MB.');
    return true;
  }});
}
const safeName = s => String(s ?? '').replace(/[<>:&"']/g, c => ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]));

export function gisFeatures(data) {
  const result = [];
  for (const fc of Array.isArray(data) ? data : [data]) {
    if (fc?.crs) throw Error('Convertí el GeoJSON a WGS84 antes de importar.');
    const features = fc?.type === 'FeatureCollection' ? fc.features : [fc?.type === 'Feature' ? fc : { type:'Feature', geometry:fc }];
    for (const feature of features || []) {
      const source = feature.geometry;
      if (!source?.coordinates) throw Error('El archivo no contiene geometrías válidas.');
      const parts = source.type === 'MultiPolygon' ? source.coordinates.map(coordinates => ({type:'Polygon', coordinates})) : [source];
      const props = feature.properties || {};
      const idUnicoEntry = Object.entries(props).find(([key]) => key.toLocaleUpperCase('en') === 'ID_UNICO');
      const description = Object.entries(props).filter(([key]) => !['name','nombre'].includes(key.toLowerCase()))
        .map(([key,value]) => `${key}: ${typeof value === 'object' ? JSON.stringify(value) : value ?? ''}`).join('\n');
      if (description.length > 3000) throw Error('Un elemento supera los 3000 caracteres de atributos.');
      for (const [index, part] of parts.entries()) {
        const coordinates = value => Array.isArray(value) && typeof value[0] === 'number' ? value.slice(0,2) : value.map(coordinates);
        const geometry = {...part, coordinates:coordinates(part.coordinates)};
        const area_ha = validateGeometry(geometry);
        const title = props.name || props.nombre || `Importado ${result.length + 1}`;
        result.push({id:crypto.randomUUID(),...(idUnicoEntry?.[1]!=null?{ID_UNICO:String(idUnicoEntry[1])}:{}),kind:geometry.type==='Point'?'point':'parcel',geometry,
          name:String(title).slice(0,110) + (parts.length > 1 ? ` · ${index+1}` : ''),description,area_ha,created_at:new Date().toISOString()});
        if (result.length > 100) throw Error('Importá hasta 100 elementos por archivo.');
      }
    }
  }
  if (!result.length) throw Error('El archivo no contiene geometrías para importar.');
  return result;
}

export async function importGisFile(file) {
  if (file.size > 10 * 1024 * 1024) throw Error('El archivo supera 10 MB.');
  const extension = file.name.split('.').at(-1).toLowerCase();
  if (['json','geojson'].includes(extension)) return gisFeatures(JSON.parse(await file.text()));
  if (extension === 'shp') throw Error('Comprimí el Shapefile en ZIP con .dbf, .shx y .prj.');
  let entries;
  if (['kmz','zip'].includes(extension)) entries = safeUnzip(new Uint8Array(await file.arrayBuffer()));
  if (extension === 'zip') {
    const names = Object.keys(entries), shapes = names.filter(name => /\.shp$/i.test(name));
    if (!shapes.length) throw Error('El ZIP no contiene Shapefile.');
    const {default:shp} = await import('shpjs'), collections = [];
    for (const name of shapes) {
      const base=name.slice(0,-4),get=ext=>entries[names.find(item=>item.toLowerCase()===`${base}.${ext}`.toLowerCase())];
      if (!get('dbf') || !get('shx') || !get('prj')) throw Error('Cada Shapefile necesita .shp, .dbf, .shx y .prj.');
      collections.push(await shp({shp:get('shp'),dbf:get('dbf'),prj:strFromU8(get('prj'))}));
    }
    return gisFeatures(collections);
  }
  if (!['kml','kmz'].includes(extension)) throw Error('Elegí GeoJSON, KML, KMZ o Shapefile ZIP.');
  let text;
  if (extension === 'kml') text = await file.text();
  else {
    const kmls=Object.keys(entries || {}).filter(name=>/\.kml$/i.test(name));
    if (kmls.length !== 1) throw Error('El KMZ debe contener un documento KML.');
    text = strFromU8(entries[kmls[0]]);
  }
  const doc = new DOMParser().parseFromString(text,'text/xml');
  if (doc.querySelector('parsererror')) throw Error('El KML no contiene XML válido.');
  return gisFeatures(parseKml(doc));
}

export function polygonKmz(feature) {
  const hectares=validateGeometry(feature.geometry);
  if (feature.geometry.type !== 'Polygon') throw Error('Elegí un polígono para compartir.');
  const rings=feature.geometry.coordinates.map((ring,index)=>`<${index?'inner':'outer'}BoundaryIs><LinearRing><coordinates>${ring.map(point=>`${point[0]},${point[1]},0`).join(' ')}</coordinates></LinearRing></${index?'inner':'outer'}BoundaryIs>`).join('');
  const title=`${feature.name} · ${hectares.toFixed(2)} ha`;
  const idUnico=feature.ID_UNICO==null?'':`<Data name="ID_UNICO"><value>${safeName(feature.ID_UNICO)}</value></Data>`;
  const kml=`<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${safeName(title)}</name><Placemark><name>${safeName(title)}</name><description>${safeName(feature.description)}</description><ExtendedData><Data name="Superficie (ha)"><value>${hectares.toFixed(4)}</value></Data>${idUnico}</ExtendedData><Polygon>${rings}</Polygon></Placemark></Document></kml>`;
  const bytes=zipSync({'doc.kml':strToU8(kml)});
  return new File([bytes],`${title.replace(/[<>:"/\\|?*\u0000-\u001f]/g,'-')}.kmz`,{type:'application/vnd.google-earth.kmz'});
}
export async function sharePolygon(feature) {
  const file=polygonKmz(feature);
  if (navigator.canShare?.({files:[file]}) && navigator.share) {
    try { await navigator.share({files:[file],title:file.name}); return 'shared'; }
    catch(error) { if(error.name==='AbortError') return 'cancelled'; throw error; }
  }
  const url=URL.createObjectURL(file),link=document.createElement('a');link.href=url;link.download=file.name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);return 'downloaded';
}
