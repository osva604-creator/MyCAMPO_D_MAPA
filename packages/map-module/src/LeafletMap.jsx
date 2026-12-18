import {useEffect,useRef} from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
const INITIAL_CENTER=[-26.88712222222222,-64.99859444444445];
export default function LeafletMap({records,baseLayer,center,drawing,onMapClick,onSelect,onTilesUnavailable}) {
  const element=useRef(null),map=useRef(null),features=useRef(null),tiles=useRef({}),latest=useRef({});
  latest.current={onMapClick,onSelect,onTilesUnavailable};
  useEffect(()=>{
    const instance=L.map(element.current,{center:INITIAL_CENTER,zoom:12});map.current=instance;
    const attribution='Tiles © Esri, TomTom, Garmin, FAO, NOAA, USGS, EPA, NPS';
    tiles.current={
      satellite:L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',{maxZoom:19,attribution}),
      terrain:L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',{maxZoom:19,attribution}),
    };
    for(const layer of Object.values(tiles.current))layer.on('tileerror',()=>{element.current?.setAttribute('data-tiles-unavailable','true');latest.current.onTilesUnavailable?.(true);}).on('tileload',()=>{element.current?.removeAttribute('data-tiles-unavailable');latest.current.onTilesUnavailable?.(false);});
    tiles.current.satellite.addTo(instance);features.current=L.layerGroup().addTo(instance);L.control.scale({imperial:false,position:'bottomleft'}).addTo(instance);
    instance.on('click',event=>latest.current.onMapClick?.([event.latlng.lng,event.latlng.lat]));
    const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(()=>instance.invalidateSize());observer?.observe(element.current);
    return()=>{observer?.disconnect();instance.remove();map.current=null;features.current=null;tiles.current={};};
  },[]);
  useEffect(()=>{if(!map.current)return;for(const [name,layer] of Object.entries(tiles.current))name===baseLayer?layer.addTo(map.current):map.current.removeLayer(layer);},[baseLayer]);
  useEffect(()=>{if(center&&map.current)map.current.setView([center[1],center[0]],16);},[center]);
  useEffect(()=>{
    if(!features.current)return;const group=features.current;group.clearLayers();
    for(const record of records){
      if(record.kind==='track'){
        const color=record.status==='active'?'#2563eb':record.status==='paused'?'#b45309':'#78716c',segments=new Map();
        for(const sample of record.samples||[]){if(!segments.has(sample.segment))segments.set(sample.segment,[]);segments.get(sample.segment).push([sample.latitude,sample.longitude]);}
        for(const points of segments.values())if(points.length>1)L.polyline(points,{color,weight:4,dashArray:record.status==='paused'?'6 5':undefined}).on('click',event=>{L.DomEvent.stopPropagation(event);latest.current.onSelect?.(record);}).addTo(group);
        if(Number.isFinite(record.last_latitude)&&Number.isFinite(record.last_longitude))L.circleMarker([record.last_latitude,record.last_longitude],{radius:7,color,fillOpacity:.9}).on('click',event=>{L.DomEvent.stopPropagation(event);latest.current.onSelect?.(record);}).addTo(group);
        continue;
      }
      const geometry=record.geometry||record.result_geometry;
      if(!geometry)continue;
      L.geoJSON(geometry,{style:{color:record.color||'#15803d',fillOpacity:.18},pointToLayer:(_feature,position)=>L.circleMarker(position,{radius:8,color:record.color||'#15803d',fillOpacity:.85})}).on('click',event=>{L.DomEvent.stopPropagation(event);latest.current.onSelect?.(record);}).addTo(group);
    }
    if(drawing?.length){L.polyline(drawing.map(point=>[point[1],point[0]]),{color:'#d97706',weight:4}).addTo(group);drawing.forEach((point,index)=>L.circleMarker([point[1],point[0]],{radius:8,color:index===0?'#15803d':'#d97706',fillColor:index===0?'#dcfce7':'white',fillOpacity:1}).addTo(group));}
  },[records,drawing]);
  return <div ref={element} role="region" aria-label="Mapa interactivo de campo" className="campo-map"/>;
}
