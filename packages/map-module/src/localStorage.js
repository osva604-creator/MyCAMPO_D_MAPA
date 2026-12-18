import { openDB } from 'idb';

let dbPromise;
const localContext={user:{id:'local'},organization:null,teamId:null};
const scopeFor=context=>JSON.stringify([context?.user?.id||'local',context?.organization?.id||null,context?.teamId??null]);
const keyFor=(scope,id)=>JSON.stringify([scope,id]);

const db=()=>dbPromise??=openDB('mycampo-mapa-pwa-v1',2,{
 upgrade(instance,oldVersion,_newVersion,transaction){
  if(oldVersion<1)instance.createObjectStore('records',{keyPath:'id'});
  if(oldVersion<2){
   const scoped=instance.createObjectStore('scopedRecords',{keyPath:'storage_key'});
   const existing=transaction.objectStore('records').getAll();
   existing.onsuccess=()=>{
    const scope=scopeFor(localContext);
    for(const record of existing.result)scoped.put({...record,scope,storage_key:keyFor(scope,record.id)});
   };
  }
 }
});

export function createLocalMapAdapter(){
 return {
  async list(context=localContext){
   const scope=scopeFor(context),rows=await(await db()).getAll('scopedRecords');
   return rows.filter(row=>row.scope===scope).map(({storage_key,scope:_scope,...record})=>record).sort((a,b)=>(b.updated_at||'').localeCompare(a.updated_at||''));
  },
  async save(record,context=localContext){
   const scope=scopeFor(context),value={...record,updated_at:new Date().toISOString(),visibility:record.kind==='track'?'private':(record.visibility||'private'),pending:record.pending??false};
   await(await db()).put('scopedRecords',{...value,scope,storage_key:keyFor(scope,record.id)});
  },
  async remove(id,context=localContext){
   const scope=scopeFor(context);
   await(await db()).delete('scopedRecords',keyFor(scope,id));
  }
 };
}
