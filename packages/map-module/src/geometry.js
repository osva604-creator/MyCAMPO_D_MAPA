import { area } from '@turf/area';
import booleanValid from '@turf/boolean-valid';
export const validCoordinate=(lng,lat)=>typeof lng==='number'&&typeof lat==='number'&&Number.isFinite(lng)&&Number.isFinite(lat)&&Math.abs(lng)<=180&&Math.abs(lat)<=90;
const same=(a,b)=>a[0]===b[0]&&a[1]===b[1];
export function validateGeometry(geometry){
  if(geometry?.type==='Point'){if(!Array.isArray(geometry.coordinates)||geometry.coordinates.length!==2||!validCoordinate(...geometry.coordinates))throw Error('Las coordenadas deben estar en WGS84: longitud, latitud.');return 0;}
  if(!geometry||!['Polygon','MultiPolygon'].includes(geometry.type))throw Error('Usá polígonos o multipolígonos en coordenadas WGS84.');
  const polygons=geometry.type==='Polygon'?[geometry.coordinates]:geometry.coordinates;
  if(!Array.isArray(polygons)||!polygons.length)throw Error('La geometría no contiene polígonos.');
  for(const polygon of polygons){
    if(!Array.isArray(polygon)||!polygon.length)throw Error('El polígono no contiene un anillo exterior.');
    for(const ring of polygon){
      if(!Array.isArray(ring)||ring.length<4||ring.length>50001)throw Error('Cada anillo debe tener entre 4 y 50.001 coordenadas.');
      const first=ring[0],last=ring.at(-1);
      if(first?.[0]!==last?.[0]||first?.[1]!==last?.[1])throw Error('El anillo del polígono debe estar cerrado.');
      if(ring.some(point=>!Array.isArray(point)||point.length<2||!validCoordinate(point[0],point[1])))throw Error('Las coordenadas deben estar en WGS84: longitud, latitud. Revisá el CRS del archivo.');
    }
  }
  if(!booleanValid({type:'Feature',properties:{},geometry}))throw Error('El polígono es inválido: revisá cruces, huecos e islas.');
  const hectares=area(geometry)/10000;if(!Number.isFinite(hectares)||hectares<0.0001)throw Error('El polígono tiene una superficie inválida.');return hectares;
}
export function distanceMeters(a,b){const rad=x=>x*Math.PI/180,h=Math.sin(rad(b.latitude-a.latitude)/2)**2+Math.cos(rad(a.latitude))*Math.cos(rad(b.latitude))*Math.sin(rad(b.longitude-a.longitude)/2)**2;return 12742017.6*Math.asin(Math.min(1,Math.sqrt(h)));}
export function acceptPosition(position,previous,segment,seq,now=Date.now()) {const {latitude,longitude,accuracy}=position.coords||{},time=position.timestamp;if(!Number.isFinite(latitude)||!Number.isFinite(longitude)||!Number.isFinite(accuracy)||accuracy<0||accuracy>50||!Number.isFinite(time)||time>now+5000||now-time>30000)return {error:'Esperando una posición reciente con precisión de 50 m o mejor.'};let drift=0;if(previous){const dt=(time-Date.parse(previous.recorded_at))/1000;if(dt<=0)return {error:'Se descartó una posición GPS repetida o fuera de orden.'};if(dt<2)return {skip:true};if(dt>120)segment=Math.max(segment,previous.segment+1);if(segment===previous.segment){const distance=distanceMeters(previous,{latitude,longitude});if(distance/dt>35)return {error:'Se descartó un salto de GPS. Esperando una señal estable.'};drift=Math.max(2,Math.sqrt(previous.accuracy**2+accuracy**2)*.7);if(distance<=drift)return {skip:true};}}return {sample:{id:crypto.randomUUID(),seq,segment,latitude,longitude,accuracy,recorded_at:new Date(time).toISOString(),distance_m:previous&&previous.segment===segment?Math.max(0,distanceMeters(previous,{latitude,longitude})-drift):0}};}
export function measurementResult(track,{closePerimeter=false}={}){
 const samples=[...(track.samples||[])].sort((a,b)=>a.seq-b.seq),distance_m=track.distance_m||0,duration_ms=(track.duration_ms||0)+(track.status==='active'&&track.active_since?Math.max(0,Date.now()-Date.parse(track.active_since)):0),gps_quality={sample_count:samples.length,segment_count:new Set(samples.map(p=>p.segment)).size,max_accuracy_m:samples.length?Math.max(...samples.map(p=>p.accuracy)):null,interrupted:Boolean(track.interrupted_at||track.interruption_reason),gap_count:Math.max(0,new Set(samples.map(p=>p.segment)).size-1)},common={measurement_type:track.measurement_type||'perimeter',distance_m,duration_ms,gps_quality};
 if(track.measurement_type==='labor'){const w=Number(track.implement_width_m);if(!Number.isFinite(w)||w<=0)throw Error('El ancho de labor debe ser mayor que cero.');return {...common,area_ha:distance_m*w/10000,area_kind:'gross_estimate',implement_width_m:w};}
 if(track.interrupted_at||track.interruption_reason||samples.length<4||samples.some((p,i)=>p.segment!==(samples[0]?.segment)||p.accuracy>20||(i&&Date.parse(p.recorded_at)-Date.parse(samples[i-1].recorded_at)>120000)))throw Error('Perímetro no confiable: se necesitan cuatro puntos precisos y un solo tramo continuo.');
 const first=samples[0],last=samples.at(-1),closure=distanceMeters(first,last);
 if(closure>Math.max(5,Math.max(...samples.map(p=>p.accuracy))*2)&&!closePerimeter)return {...common,closure_distance_m:closure,closure_required:true};
 if(closure>100)throw Error('El inicio y el final están demasiado lejos para cerrar el perímetro.');
 const ring=samples.map(p=>[p.longitude,p.latitude]);if(!same(ring[0],ring.at(-1)))ring.push([first.longitude,first.latitude]);const geometry={type:'Polygon',coordinates:[[...ring]]};return {...common,closure_distance_m:closure,geometry,area_ha:validateGeometry(geometry),area_kind:'enclosed'};
}
