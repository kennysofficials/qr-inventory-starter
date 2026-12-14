const dbName='qr-inventory-starter-queue';
const oldKey='inventory-starter-v1';
const revision=s=>(s?.ids?.length||0)+(s?.items?.length||0);

// A separate record for every event. All writes happen in IndexedDB
// transactions, so a stale tab never replaces another tab's pending events.
export async function openQueue(seed, dbFactory=globalThis.indexedDB, legacyStorage=globalThis.localStorage){
  const db=await new Promise((ok,fail)=>{
    const req=dbFactory.open(dbName,1);
    req.onupgradeneeded=()=>{
      const store=req.result.createObjectStore('events',{keyPath:'order',autoIncrement:true});
      store.createIndex('id','id',{unique:true});
      req.result.createObjectStore('meta');
    };
    req.onsuccess=()=>ok(req.result);
    req.onerror=()=>fail(req.error);
  });
  const transact=(mode,job)=>new Promise((ok,fail)=>{
    const t=db.transaction(['events','meta'],mode);
    let result;
    t.oncomplete=()=>ok(result?.());
    t.onabort=()=>fail(t.error||Error('Queue transaction aborted.'));
    try{result=job(t.objectStore('events'),t.objectStore('meta'));}
    catch(e){t.abort();fail(e);}
  });
  let legacy=null;
  try {legacy=JSON.parse(legacyStorage?.getItem(oldKey)||'null');}
  catch { /* Corrupt or unavailable legacy storage is not a usable migration source. */ }
  await transact('readwrite',(events,meta)=>{
    const check=meta.get('migrated');
    check.onsuccess=()=>{
      if(check.result)return;
      if(legacy?.state?.items && Array.isArray(legacy.state.ids) && Array.isArray(legacy.state.recent))
        meta.put(legacy.state,'state');
      const seen=new Set(legacy?.state?.ids||[]);
      for(const row of Array.isArray(legacy?.queue)?legacy.queue:[]){
        if(!row?.id||seen.has(row.id))continue;
        seen.add(row.id);
        events.add({id:row.id,sku:row.sku,delta:row.delta,...(row.bin?{bin:row.bin}:{}),...(row.reason?{reason:row.reason}:{}),...(row.undoOf?{undoOf:row.undoOf}:{}),...(row.error?{error:row.error}:{})});
      }
      meta.put(true,'migrated');
    };
  });
  try{legacyStorage?.removeItem(oldKey);}catch{/* Already copied in a committed transaction. */}
  return {
    add(event){return transact('readwrite',events=>{events.add(event);});},
    snapshot(){return transact('readonly',(events,meta)=>{
      const queue=events.getAll(),state=meta.get('state');
      return ()=>({state:state.result||seed,queue:queue.result});
    });},
    accept(remote){
      return transact('readwrite',(events,meta)=>{
        const cur=meta.get('state');
        cur.onsuccess=()=>{
          // API snapshots grow with persisted events/imports; do not let an
          // older in-flight response roll counts back in a second tab.
          if(!cur.result||revision(remote)>=revision(cur.result)) meta.put(remote,'state');
        };
        const ids=new Set(remote.ids),scan=events.openCursor();
        scan.onsuccess=()=>{const cursor=scan.result;if(!cursor)return;
          if(ids.has(cursor.value.id))cursor.delete();
          cursor.continue();
        };
      });
    },
    reject(id,error){
      return transact('readwrite',events=>{
        const req=events.index('id').get(id);
        req.onsuccess=()=>{if(req.result)events.put({...req.result,error});};
      });
    },
    remove(id){
      return transact('readwrite',events=>{
        const req=events.index('id').getKey(id);
        req.onsuccess=()=>{if(req.result!==undefined)events.delete(req.result);};
      });
    },
    close(){db.close();}
  };
}
