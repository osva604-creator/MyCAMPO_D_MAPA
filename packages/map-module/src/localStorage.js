import { openDB } from 'idb';
let dbPromise;
const db=()=>dbPromise??=openDB('mycampo-mapa-pwa-v1',1,{upgrade(instance){instance.createObjectStore('records',{keyPath:'id'});}});
export function createLocalMapAdapter(){return {async list(){return (await(await db()).getAll('records')).sort((a,b)=>(b.updated_at||'').localeCompare(a.updated_at||''));},async save(record){await(await db()).put('records',{...record,updated_at:new Date().toISOString(),visibility:record.kind==='track'?'private':(record.visibility||'private'),pending:record.pending??false});},async remove(id){await(await db()).delete('records',id);}};}
