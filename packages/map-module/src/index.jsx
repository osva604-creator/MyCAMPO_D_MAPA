import React,{useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {MapPinned,LocateFixed,Upload,Plus,Trash2,Download,Play,Square,RotateCcw} from 'lucide-react';
import {importGisFile,polygonKmz} from './gis.js';
import {validateGeometry,measurementResult,acceptPosition} from './geometry.js';
import {createLocalMapAdapter} from './localStorage.js';
import {createBrowserLocationAdapter,shareFile} from './browserAdapters.js';
import {canAcceptTrackPosition} from './tracking.js';
import LeafletMap from './LeafletMap.jsx';

const local=createLocalMapAdapter();
const geo=createBrowserLocationAdapter();
const direct={id:'local',name:'Dispositivo local'};
const argentinaDate=value=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Argentina/Buenos_Aires',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));

/** Public map module: no router, auth client, environment variables, or service worker ownership. */
export function MapModule({context={user:direct,organization:null,permissions:{view:true,edit:true,manageParcels:true}},adapters={},onNavigate}){
 const scopeKey=JSON.stringify([context.user?.id,context.organization?.id,context.teamId??null,context.permissions]);
 return <MapModuleInstance key={scopeKey} context={context} adapters={adapters} onNavigate={onNavigate}/>;
}

function MapModuleInstance({context,adapters}){
 const storage=adapters.storage||local;
 const contextKey=JSON.stringify(context);
 const mapStorage=useMemo(()=>({
  list:()=>storage.list(context),
  save:record=>{if(!context.permissions?.edit)throw new Error('No tenés permiso para modificar este mapa.');return storage.save(record,context);},
  remove:id=>{if(!context.permissions?.edit)throw new Error('No tenés permiso para modificar este mapa.');return storage.remove(id,context);},
 }),[storage,contextKey]);
 const location=adapters.location||geo;
 const sharing=adapters.sharing||{share:shareFile};
 const permissions={view:true,edit:false,manageParcels:false,...context.permissions};
 const [records,setRecords]=useState([]),[base,setBase]=useState('satellite');
 const [layers,setLayers]=useState({parcel:true,point:true,track:true});
 const [historyDate,setHistoryDate]=useState(()=>argentinaDate(Date.now()));
 const [selected,setSelected]=useState(null),[message,setMessage]=useState(''),[error,setError]=useState('');
 const [busy,setBusy]=useState(false),[drawing,setDrawing]=useState(null),[draft,setDraft]=useState(null);
 const [track,setTrack]=useState(null),[type,setType]=useState('perimeter'),[width,setWidth]=useState('');
 const [gpsConsent,setGpsConsent]=useState(false),[tilesUnavailable,setTilesUnavailable]=useState(false);
 const [laborHistory,setLaborHistory]=useState([]),[laborHistoryError,setLaborHistoryError]=useState('');
 const [online,setOnline]=useState(navigator.onLine),[center,setCenter]=useState(null),[ready,setReady]=useState(false);
 const [placingPoint,setPlacingPoint]=useState(false);
 const watch=useRef(null),watchGeneration=useRef(0),trackRef=useRef(null),trackWrites=useRef(Promise.resolve()),restored=useRef(false);

 const updateTrack=next=>{
  const value=typeof next==='function'?next(trackRef.current):next;
  trackRef.current=value;
  setTrack(value);
  return value;
 };
 const stopWatching=()=>{
  watchGeneration.current++;
  if(watch.current!==null){location.clearWatch(watch.current);watch.current=null;}
 };
 const saveTrack=record=>{
  const write=trackWrites.current.catch(()=>{}).then(()=>mapStorage.save(record));
  trackWrites.current=write;
  return write;
 };
 const refresh=useCallback(async()=>{
  const rows=await mapStorage.list();
  setRecords(rows.filter(row=>!['draft','consent'].includes(row.kind)));
  if(restored.current)return;
  restored.current=true;
  const interrupted=rows.find(row=>row.kind==='track'&&row.status==='active');
  if(interrupted){
   const paused={...interrupted,status:'paused',active_since:null,interrupted_at:new Date().toISOString(),interruption_reason:'La app se cerró o perdió el proceso; se recuperó sin asumir continuidad GPS.'};
   if(permissions.edit)await mapStorage.save(paused);
   updateTrack(paused);
  }
  const savedDraft=rows.find(row=>row.id==='__map-editor-draft__');
  if(savedDraft){setDraft(savedDraft.draft||null);setDrawing(savedDraft.drawing||null);setMessage('Borrador del mapa recuperado en este dispositivo.');}
  setGpsConsent(Boolean(rows.find(row=>row.id==='__gps-location-consent__')?.accepted));
  setReady(true);
 },[mapStorage]);

 useEffect(()=>{
  refresh().catch(reason=>setError(reason.message));
  const onlineHandler=()=>setOnline(true),offlineHandler=()=>setOnline(false);
  window.addEventListener('online',onlineHandler);window.addEventListener('offline',offlineHandler);
  return()=>{window.removeEventListener('online',onlineHandler);window.removeEventListener('offline',offlineHandler);stopWatching();};
 },[refresh,location]);

 useEffect(()=>{
  if(!ready||!permissions.edit)return;
  const persist=async()=>{
   if(draft||drawing)await mapStorage.save({id:'__map-editor-draft__',kind:'draft',draft,drawing,visibility:'private'});
   else await mapStorage.remove('__map-editor-draft__');
  };
  persist().catch(reason=>setError(reason.message));
 },[ready,draft,drawing,mapStorage,permissions.edit]);

 useEffect(()=>{
  if(track?.status!=='active'||watch.current!==null||!permissions.edit)return;
  const trackId=track.id,generation=++watchGeneration.current;
  try{
   watch.current=location.watchPosition(position=>{
    const previous=trackRef.current;
    if(!canAcceptTrackPosition(previous,trackId,watchGeneration.current,generation))return;
    const accepted=acceptPosition(position,previous.samples.at(-1),previous.segment,previous.samples.length);
    if(accepted.error){setError(accepted.error);return;}
    if(accepted.skip)return;
    const point=accepted.sample,next={...previous,segment:point.segment,samples:[...previous.samples,point],distance_m:previous.distance_m+point.distance_m,last_latitude:point.latitude,last_longitude:point.longitude,last_accuracy:point.accuracy,last_fix_at:point.recorded_at};
    updateTrack(next);
    saveTrack(next).then(refresh).catch(reason=>setError(reason.message));
   },reason=>{
    if(!canAcceptTrackPosition(trackRef.current,trackId,watchGeneration.current,generation))return;
    setError(reason.code===1?'Permiso GPS denegado. Habilitá la ubicación en ajustes.':'Sin señal GPS. El recorrido se conserva hasta una posición válida.');
    if(reason.code!==1)return;
    stopWatching();
    const previous=trackRef.current;
    if(!previous||previous.id!==trackId||previous.status!=='active')return;
    const now=Date.now(),paused={...previous,status:'paused',active_since:null,duration_ms:(previous.duration_ms||0)+(previous.active_since?Math.max(0,now-Date.parse(previous.active_since)):0),interrupted_at:new Date().toISOString(),interruption_reason:'Permiso GPS denegado'};
    updateTrack(paused);
    saveTrack(paused).catch(failure=>setError(failure.message));
   });
  }catch(reason){setError(reason.message);}
  return()=>{if(watchGeneration.current===generation)stopWatching();};
 },[track?.id,track?.status,location,mapStorage,refresh,permissions.edit]);

 useEffect(()=>{
  const current=trackRef.current;
  if(permissions.edit||current?.status!=='active')return;
  stopWatching();
  updateTrack({...current,status:'paused',active_since:null,interrupted_at:new Date().toISOString(),interruption_reason:'Permiso de edición retirado'});
 },[permissions.edit]);

 const doAction=async(action,requiresEdit=false)=>{
  if(requiresEdit&&!permissions.edit){setError('No tenés permiso para modificar este mapa.');return;}
  setBusy(true);setError('');
  try{await action();}catch(reason){setError(reason.message||'No se pudo completar.');}
  finally{setBusy(false);}
 };
 const importFile=file=>file&&doAction(async()=>{
  const items=await importGisFile(file);
  setDraft({name:'Lotes importados',items});
  setMessage(`${items.length} entidades listas para importar.`);
 },true);
 const beginDrawing=()=>{
  if(!permissions.manageParcels)return;
  setDraft({name:'',items:[]});setPlacingPoint(false);setDrawing([]);
  setMessage('Tocá el mapa para agregar vértices.');
 };
 const closeDrawing=()=>{
  const geometry={type:'Polygon',coordinates:[[...drawing,drawing[0]]]};
  const area_ha=validateGeometry(geometry);
  setDraft({name:'',items:[{id:crypto.randomUUID(),kind:'parcel',geometry,area_ha,description:'',color:'#15803d'}]});
  setDrawing(null);
 };
 const startTrack=async()=>{
  if(!permissions.edit)throw Error('No tenés permiso para iniciar una medición.');
  const started=new Date().toISOString();
  const next={id:crypto.randomUUID(),kind:'track',status:'active',shared:false,visibility:'private',user_id:context.user?.id||'local',team_id:context.teamId||'local',measurement_type:type,implement_width_m:type==='labor'?Number(width):null,started_at:started,active_since:started,duration_ms:0,distance_m:0,samples:[],segment:0};
  await saveTrack(next);updateTrack(next);
 };
 const finishTrack=async(close=false)=>{
  const current=trackRef.current;
  if(!current)return;
  stopWatching();
  const stopped={...current,status:'paused',active_since:null,duration_ms:(current.duration_ms||0)+(current.status==='active'&&current.active_since?Math.max(0,Date.now()-Date.parse(current.active_since)):0)};
  updateTrack(stopped);await saveTrack(stopped);
  const result=measurementResult(stopped,{closePerimeter:close});
  if(result.closure_required){setMessage(`¿Cerrar perímetro? Distancia entre extremos: ${result.closure_distance_m.toFixed(1)} m.`);return;}
  const {geometry,area_ha,...fields}=result;
  const saved={...stopped,...fields,status:'finished',ended_at:new Date().toISOString(),result_geometry:geometry??null,result_area_ha:area_ha??null};
  await saveTrack(saved);updateTrack(null);await refresh();setSelected(saved);
  setMessage(`Medición guardada · ${(result.area_ha||0).toFixed(2)} ha estimadas.`);
 };
 const pauseTrack=async()=>{
  const current=trackRef.current;if(!current)return;
  stopWatching();
  const at=Date.now(),paused={...current,status:'paused',active_since:null,duration_ms:(current.duration_ms||0)+(current.active_since?Math.max(0,at-Date.parse(current.active_since)):0),interruption_reason:'Pausado por usuario'};
  updateTrack(paused);await saveTrack(paused);
 };
 const resumeTrack=async()=>{
  const current=trackRef.current;
  if(!permissions.edit)throw Error('No tenés permiso para reanudar este recorrido.');
  if(!gpsConsent)throw Error('Confirmá el aviso de ubicación antes de reanudar.');
  if(!current||current.status!=='paused')return;
  const active={...current,status:'active',active_since:new Date().toISOString(),segment:(current.segment||0)+1};
  await saveTrack(active);updateTrack(active);
 };
 const locate=()=>doAction(async()=>{
  try{const position=await location.getCurrentPosition();setCenter([position.coords.longitude,position.coords.latitude]);}
  catch(reason){throw Error(reason.code===1?'Permiso GPS denegado. Habilitá la ubicación en ajustes.':'No se pudo obtener una ubicación actual.');}
 });
 const saveDraft=async()=>{
  if(!permissions.edit)throw Error('No tenés permiso para guardar cambios.');
  if(!draft?.items?.length)return;
  for(const item of draft.items)await mapStorage.save({...item,name:item.name||draft.name,description:draft.description??item.description??'',crop:draft.crop??item.crop,season:draft.season??item.season,visibility:item.visibility||'private'});
  setDraft(null);setDrawing(null);await refresh();setMessage('Registro guardado solo en este dispositivo.');
 };
 const createPointAt=coords=>{
  setDraft({name:'',items:[{id:crypto.randomUUID(),kind:'point',geometry:{type:'Point',coordinates:coords},visibility:'private',created_at:new Date().toISOString()}]});
  setPlacingPoint(false);setMessage('Punto agregado en la ubicación seleccionada. Completá los datos y guardalo.');
 };
 const onMapClick=coords=>{
  if(!permissions.edit)return;
  if(drawing){setDrawing(points=>points.length<500?[...points,coords]:points);return;}
  if(placingPoint&&permissions.edit)createPointAt(coords);
 };
 const exportBackup=async()=>{
  const exportedAt=new Date(),rows=(await mapStorage.list()).filter(record=>!['draft','consent'].includes(record.kind)).map(record=>record.kind==='track'?{...record,visibility:'private',shared:false}:record);
  const backup={format:'mycampo-mapa-backup',version:1,exported_at:exportedAt.toISOString(),scope:{user_id:context.user?.id||'local',organization_id:context.organization?.id||null,team_id:context.teamId||null},records:rows};
  const file=new Blob([JSON.stringify(backup,null,2)],{type:'application/json;charset=utf-8'}),url=URL.createObjectURL(file),anchor=document.createElement('a');
  anchor.href=url;anchor.download=`mycampo-mapa-respaldo-${argentinaDate(exportedAt)}.json`;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  setMessage(`Respaldo JSON descargado · ${rows.length} registros.`);
 };
 const historyRecords=useMemo(()=>records.filter(record=>record.kind!=='track'||argentinaDate(record.started_at)===historyDate),[records,historyDate]);
 useEffect(()=>{
  let current=true;setLaborHistory([]);setLaborHistoryError('');
  if(selected?.kind==='parcel'&&selected.ID_UNICO&&adapters.history?.listByLot){
   adapters.history.listByLot(selected.ID_UNICO,context).then(rows=>{if(current)setLaborHistory(rows||[]);}).catch(reason=>{if(current)setLaborHistoryError(reason.message||'No se pudo consultar el historial de labores.');});
  }
  return()=>{current=false;};
 },[selected?.id,selected?.ID_UNICO,adapters.history,contextKey]);
 const activeRecords=useMemo(()=>historyRecords.filter(record=>layers[record.kind]!==false),[historyRecords,layers]);
 if(!permissions.view)return <section className="panel"><h1>Mapa</h1><p>No tenés permiso para ver este mapa.</p></section>;

 return <main className="map-shell">
  <header className="map-header"><div><h1><MapPinned size={25}/> Mapa</h1><p>{context.organization?.name||'Dispositivo local'} · {context.user?.name||'Cuenta local'}</p></div><span className="local-pill">{context.organization?'Modo de integración':'Modo local · privado'}</span></header>
  <div className="map-status" role="status">{online?'Con conexión':'Sin conexión'} · {records.length} registros cargados · {records.filter(record=>record.pending).length} pendientes locales {adapters.sync?.sync&&<button className="sync-link" disabled={!online||busy||!permissions.edit} onClick={()=>doAction(async()=>{const result=await adapters.sync.sync({context,records});for(const row of result.records||[])await mapStorage.save(row);await refresh();setMessage(`${result.pending??0} operaciones pendientes de sincronización.`);},true)}>· Sincronizar</button>}</div>
  <div className="tool-row"><button className="btn-secondary" disabled={busy} onClick={()=>doAction(exportBackup)}><Download size={16}/> Descargar respaldo JSON</button></div>
  {(!online||tilesUnavailable)&&<p className="offline-note">El mapa base necesita internet. Podés seguir midiendo y consultar los registros guardados.</p>}
  {error&&<p role="alert" className="notice error">{error}</p>}{message&&<p role="status" className="notice success">{message}</p>}
  <section className="tools panel">
   <div className="tool-row">
    <button className="btn-secondary" onClick={()=>locate()}><LocateFixed size={17}/> Mi ubicación</button>
    <label className="btn-secondary"> <Upload size={17}/> Importar GIS<input type="file" accept=".geojson,.json,.kml,.kmz,.zip" className="sr-only" disabled={!permissions.edit||busy} onChange={event=>{const file=event.target.files?.[0];event.target.value='';importFile(file);}}/></label>
    <button className="btn-secondary" disabled={!permissions.manageParcels||busy} onClick={beginDrawing}>＋ Dibujar lote</button>
    {!placingPoint?<button className="btn-secondary" disabled={!permissions.edit||busy} onClick={()=>{setDrawing(null);setDraft(null);setPlacingPoint(true);setMessage('Tocá el mapa para elegir dónde agregar el punto.');}}><Plus size={17}/> Agregar punto</button>:<button className="btn-secondary" onClick={()=>setPlacingPoint(false)}>Cancelar punto</button>}
   </div>
   <div className="tool-row"><label className="form-label compact">Tipo<select className="form-input" value={type} onChange={event=>setType(event.target.value)}><option value="perimeter">Perímetro</option><option value="labor">Labor</option></select></label>{type==='labor'&&<label className="form-label compact">Ancho (m)<input className="form-input" type="number" value={width} onChange={event=>setWidth(event.target.value)} min="0.01"/></label>}{!track?<button className="btn-primary" disabled={!permissions.edit||!gpsConsent||type==='labor'&&Number(width)<=0||busy} onClick={()=>doAction(startTrack,true)}><Play size={16}/> Iniciar GPS</button>:<><button className="btn-secondary" disabled={!permissions.edit||busy} onClick={()=>doAction(pauseTrack,true)}>Pausar</button>{track.status==='paused'&&<button className="btn-primary" disabled={!permissions.edit||busy} onClick={()=>doAction(resumeTrack,true)}><RotateCcw size={16}/> Reanudar</button>}<button className="btn-primary" disabled={!permissions.edit||busy} onClick={()=>doAction(()=>finishTrack(),true)}><Square size={16}/> Detener</button></>}</div>
   <label className="gps-consent"><input type="checkbox" checked={gpsConsent} disabled={!permissions.edit||track?.status==='active'} onChange={event=>{if(!permissions.edit)return;setGpsConsent(event.target.checked);mapStorage.save({id:'__gps-location-consent__',kind:'consent',accepted:event.target.checked,visibility:'private'}).catch(reason=>setError(reason.message));}}/> Acepto registrar mi ubicación mientras la medición esté activa. Los recorridos quedan privados en este dispositivo.</label>
   {track&&<p role="status">GPS {track.status==='active'?'activo':'pausado'} · {track.samples.length} posiciones · {track.distance_m.toFixed(1)} m · Precisión {track.last_accuracy?`±${Math.round(track.last_accuracy)} m`:'esperando GPS'} · Los recorridos son privados.</p>}
   {drawing&&<div className="tool-row"><button className="btn-primary" disabled={drawing.length<3||busy} onClick={()=>doAction(closeDrawing,true)}>Cerrar polígono y calcular ha ({drawing.length} vértices)</button><button className="btn-secondary" disabled={busy} onClick={()=>setDrawing(points=>points.slice(0,-1))}>Deshacer</button></div>}
   {draft&&<div className="draft-editor"><label className="form-label">Nombre<input className="form-input" value={draft.name||''} onChange={event=>setDraft({...draft,name:event.target.value})}/></label>{draft.items?.[0]?.kind==='parcel'&&<><label className="form-label">Cultivo<input className="form-input" maxLength="120" value={draft.crop||draft.items[0].crop||''} onChange={event=>setDraft({...draft,crop:event.target.value})}/></label><label className="form-label">Campaña<input className="form-input" maxLength="80" value={draft.season||draft.items[0].season||''} onChange={event=>setDraft({...draft,season:event.target.value})}/></label></>}<label className="form-label">Descripción<textarea className="form-input" maxLength="3000" value={draft.description||draft.items?.[0]?.description||''} onChange={event=>setDraft({...draft,description:event.target.value})}/></label><p>{draft.items.length} entidad(es) · {draft.items[0]?.area_ha?`${draft.items[0].area_ha.toFixed(2)} ha`:''}</p><button className="btn-primary" disabled={!permissions.edit||busy} onClick={()=>doAction(saveDraft,true)}>Guardar en este dispositivo</button><button className="btn-secondary" disabled={busy} onClick={()=>{setDraft(null);setDrawing(null);}}>Cancelar</button></div>}
  </section>
  <div className="map-workspace"><div className="map-layer-picker"><label>Mapa base<select value={base} onChange={event=>setBase(event.target.value)}><option value="satellite">Satélite</option><option value="terrain">Calles y relieve</option></select></label><details><summary>Capas visibles</summary>{[['parcel','Lotes'],['point','Puntos'],['track','Recorridos']].map(([key,label])=><label key={key} className="layer-check"><input type="checkbox" checked={layers[key]} onChange={event=>setLayers(value=>({...value,[key]:event.target.checked}))}/>{label}</label>)}</details></div><LeafletMap records={[...activeRecords,...(draft?.items||[])]} baseLayer={base} center={center} drawing={drawing} onMapClick={onMapClick} onSelect={setSelected} onTilesUnavailable={setTilesUnavailable}/></div>
  <section className="panel"><div className="history-heading"><h2>Registros e historial</h2><label className="form-label">Fecha de recorridos<input className="form-input" type="date" value={historyDate} onChange={event=>event.target.value&&setHistoryDate(event.target.value)}/></label></div>{!records.length&&<p>Aún no hay registros. Importá una capa o iniciá una medición.</p>}<ul className="record-list">{historyRecords.map(record=><li key={record.id}><button onClick={()=>setSelected(record)}><strong>{record.name||`Recorrido ${new Date(record.started_at||record.created_at).toLocaleDateString('es-AR')}`}</strong><span>{record.kind==='track'?`Recorrido ${record.status} · ${record.measurement_type==='labor'?'labor':'perímetro'} · ${record.samples?.length||0} posiciones`:record.kind==='parcel'?`Lote · ${(record.area_ha||validateGeometry(record.geometry)).toFixed(2)} ha`:'Punto'} · {record.kind==='track'?'privado':record.visibility||'privado'}</span></button></li>)}</ul></section>
  {selected&&<aside className="map-feature-popup"><div className="popup-head"><div><h2>{selected.name||'Recorrido'}</h2><p>{selected.kind} · {selected.visibility||'privado'}</p></div><button className="map-popup-close" onClick={()=>setSelected(null)} aria-label="Cerrar">×</button></div>{selected.geometry&&selected.kind==='parcel'&&<p>Superficie: {(selected.area_ha||validateGeometry(selected.geometry)).toFixed(2)} ha</p>}{selected.crop&&<p>Cultivo: {selected.crop}</p>}{selected.season&&<p>Campaña: {selected.season}</p>}{selected.description&&<pre>{selected.description}</pre>}{selected.ID_UNICO&&<><p>ID_UNICO: {selected.ID_UNICO}</p><h3>Historial de labores</h3>{laborHistoryError&&<p role="alert">{laborHistoryError}</p>}{adapters.history?.listByLot&&(laborHistory.length?laborHistory.map(event=><p key={event.id}>{event.occurred_on} · {event.labor_type} · {event.executed_area_ha==null?'sin superficie ejecutada comparable':`${event.executed_area_ha} ha`}</p>):!laborHistoryError&&<p>Sin labores importadas para este lote.</p>)}</>}{selected.kind==='track'&&<><p>{selected.samples?.length||0} posiciones · {(selected.distance_m||0).toFixed(1)} m · {selected.measurement_type}</p>{selected.result_area_ha!=null&&<p>Área estimada: {selected.result_area_ha.toFixed(2)} ha</p>}{selected.status==='finished'&&selected.result_geometry&&permissions.manageParcels&&<button className="btn-secondary" onClick={()=>{setDraft({name:selected.name||'Lote medido',items:[{id:crypto.randomUUID(),kind:'parcel',geometry:selected.result_geometry,area_ha:selected.result_area_ha,team_id:context.teamId,visibility:'private'}]});setSelected(null);}}>Guardar perímetro como lote</button>}</>}{selected.kind==='parcel'&&<button className="btn-secondary" onClick={()=>doAction(async()=>{const file=polygonKmz(selected);const result=await sharing.share(file);if(result==='downloaded')setMessage('KMZ descargado. Adjuntalo como documento en WhatsApp.');})}><Download size={16}/> Compartir KMZ</button>}{selected.kind!=='track'&&<button className="btn-secondary" disabled={!permissions.edit||selected.official} onClick={()=>{setDraft({name:selected.name||'',description:selected.description||'',crop:selected.crop||'',season:selected.season||'',items:[{...selected,name:''}]});setSelected(null);}}>Editar</button>}{!selected.official&&<button className="btn-secondary" disabled={!permissions.edit||busy} onClick={()=>doAction(async()=>{await mapStorage.remove(selected.id);setSelected(null);await refresh();},true)}><Trash2 size={16}/> Eliminar local</button>}</aside>}
 </main>;
}

export default MapModule;
