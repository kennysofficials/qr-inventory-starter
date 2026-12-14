const MAX_STOCK=9_999_999;
const MAX_SCHEDULES=2000;
const DAY=864e5;
const ACTIONS=new Set(['cycle.schedule','cycle.start','cycle.review','cycle.commit','cycle.reset']);
const fail=(status,error)=>({status,error});
const own=(bag,key)=>Object.hasOwn(bag || {},key) ? bag[key] : undefined;
const int=(n,lo,hi)=>Number.isInteger(n) && n>=lo && n<=hi;
const code=v=>typeof v==='string' ? v.trim().toUpperCase() : '';
function validDay(v){
  if(typeof v!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || v<'2000-01-01' || v>'9999-12-31') return false;
  const d=new Date(v+'T00:00:00Z');
  return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0,10)===v;
}
const dayNumber=d=>Date.parse(d+'T00:00:00Z')/DAY;
const dayString=n=>new Date(n*DAY).toISOString().slice(0,10);
function nextDue(due,today,step){
  if(!step) return null;
  const begin=dayNumber(due), now=dayNumber(today);
  const next=dayString(begin+Math.max(1,Math.floor((now-begin)/step)+1)*step);
  return validDay(next) ? next : null;
}

function touches(event,sku,bin){
  const effects=event.op?.effects || event.effects;
  if(Array.isArray(effects)) return effects.some(e=>e.sku===sku && e.bin===bin && Number(e.delta)!==0);
  if(event.kind==='receive') return (event.lines || []).some(r=>r.sku===sku && r.bin===bin && r.received>0);
  if(event.sku!==sku) return false;
  if(event.kind==='transfer') return (event.fromBin===bin || event.toBin===bin) && event.quantity>0;
  return (event.bin || 'UNASSIGNED')===bin && typeof event.delta==='number' && event.delta!==0;
}

export function binVersion(journal,sku,bin){
  // Event count advances for every change in this bin, even if later changes cancel it.
  return (journal || []).reduce((n,event)=>n+Number(touches(event,sku,bin)),0);
}

const row=(bag,id)=>Array.isArray(bag) ? bag.find(r=>r.id===id) : own(bag,id);
function verdict(title,key,value,{effects=[],lines=[]}={}) {
  return {op:{title,writes:[{collection:'cycleCounts',key,value}],effects,lines}};
}

export function checkPlanning(action,body,ctx){
  if(!ACTIONS.has(action)) return null;
  if(!body || typeof body!=='object') return fail(422,'Enter cycle count details.');
  const bag=ctx.ops?.cycleCounts || {};
  const time=new Date(ctx.now ?? Date.now());
  const today=time.toISOString().slice(0,10);
  if(action==='cycle.schedule'){
    const sku=code(body.sku), bin=code(body.bin), due=body.due, cadence=body.cadence;
    if(!ctx.items.some(item=>item.sku===sku) || !/^[A-Z0-9][A-Z0-9._-]{0,23}$/.test(bin) || !validDay(due) || !int(cadence,0,365))
      return fail(422,'Choose an inventory SKU, a valid bin and due date, and a cadence of 0–365 days.');
    const id=sku+'|'+bin;
    if(row(bag,id)) return fail(409,'This SKU and bin already have a cycle schedule.');
    if(Object.keys(bag).length>=MAX_SCHEDULES) return fail(422,'Schedule limit reached.');
    const value={id,sku,bin,due,cadence,status:'scheduled'};
    return verdict('Cycle count scheduled',id,value,{lines:[{sku,bin}]});
  }
  const id=body.cycleId;
  const current=typeof id==='string' ? row(bag,id) : undefined;
  if(!current) return fail(404,'Cycle schedule not found.');
  const {sku,bin}=current;
  const version=binVersion(ctx.journal,sku,bin);
  if(action==='cycle.start'){
    if(current.status!=='scheduled' || !current.due) return fail(409,'This cycle is not waiting to start.');
    return verdict('Blind cycle count started',id,{...current,status:'counting',version,startedAt:time.toISOString()},{lines:[{sku,bin}]});
  }
  if(action==='cycle.reset') {
    if(!['counting','review'].includes(current.status)) return fail(409,'There is no count to restart.');
    const {version:removedVersion,expected,count,reviewToken,startedAt,...schedule}=current;
    return verdict('Cycle count reset',id,{...schedule,status:'scheduled'},{lines:[{sku,bin}]});
  }
  const stale=()=>fail(409,'Stock changed in this bin. Reset the count and count again before committing.');
  if(action==='cycle.review'){
    if(current.status!=='counting') return fail(409,'Start the blind count first.');
    if(current.version!==version) return stale();
    if(!int(body.count,0,MAX_STOCK)) return fail(422,'Enter a whole physical count from 0 to 9,999,999.');
    const expected=ctx.stock(sku,bin);
    const count=body.count;
    const reviewToken=current.startedAt+'|'+version+'|'+count;
    return verdict('Cycle count entered for review',id,{...current,status:'review',expected,count,reviewToken},
      {lines:[{sku,bin,count,expected}]});
  }
  if(current.status!=='review' || current.reviewToken!==body.reviewToken) return fail(409,'Review this blind count before committing.');
  if(current.version!==version || current.expected!==ctx.stock(sku,bin)) return stale();
  const delta=current.count-current.expected;
  const item=ctx.items.find(i=>i.sku===sku);
  if(!item || item.count+delta>MAX_STOCK) return fail(422,'The count would take total stock above 9,999,999 units.');
  if(delta<0 && typeof ctx.available==='function' && -delta>ctx.available(sku,bin)) return fail(409,'This correction would remove reserved or quarantined units. Resolve those before committing.');
  const next=nextDue(current.due,today,current.cadence);
  const {version:oldVersion,expected,count,reviewToken,startedAt,...schedule}=current;
  const value={...schedule,status:next?'scheduled':'completed',due:next,last:{at:time.toISOString(),expected,count,delta}};
  return verdict('Cycle count committed',id,value,{effects:delta?[{sku,bin,delta}]:[],lines:[{sku,bin,count,expected,delta}]});
}
