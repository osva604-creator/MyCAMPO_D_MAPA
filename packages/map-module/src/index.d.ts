import type {ReactElement} from 'react';
export type MapPermissions={view:boolean;edit:boolean;manageParcels:boolean};
export type MapContext={user:{id:string;name?:string};organization?:{id:string;name?:string}|null;teamId?:string|null;permissions?:Partial<MapPermissions>};
export type MapRecord={id:string;kind:'parcel'|'point'|'track'|'draft';geometry?:{type:string;coordinates?:unknown}|null;name?:string;description?:string;visibility?:'private'|'shared';shared?:boolean;status?:'active'|'paused'|'finished';[key:string]:unknown};
export interface MapAdapters {storage?:{list(context:MapContext):Promise<MapRecord[]>;save(record:MapRecord,context:MapContext):Promise<void>;remove(id:string,context:MapContext):Promise<void>};location?:{getCurrentPosition(options?:PositionOptions):Promise<GeolocationPosition>;watchPosition(onPosition:(position:GeolocationPosition)=>void,onError:(error:GeolocationPositionError)=>void):number;clearWatch(id:number):void};sharing?:{share(file:File):Promise<'shared'|'downloaded'|'cancelled'>};sync?:{sync(input:{context:MapContext;records:MapRecord[]}):Promise<{records?:MapRecord[];pending?:number}>};}
export declare function MapModule(props:{context?:MapContext;adapters?:MapAdapters;onNavigate?:(path:string)=>void}):ReactElement;
export default MapModule;
