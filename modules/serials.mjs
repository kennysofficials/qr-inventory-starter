const SERIAL=/^[A-Z0-9][A-Z0-9._:/-]{0,63}$/;
const SKU=/^[A-Z0-9][A-Z0-9._-]{0,23}$/;
const actions=new Set(['serial-register','serial-transition']);
const legal={
  available:{checkout:'checked_out',repair:'repair'},
  checked_out:{return:'available'},
  repair:{restore:'available',retire:'retired'},
  retired:{}
};
const transitionNames={checkout:'Checked out',return:'Returned',repair:'Sent to repair',restore:'Returned from repair',retire:'Retired'};
const fail=(status,error)=>({status,error});
const normalized=v=>typeof v==='string'?v.trim().toUpperCase():'';
function plain(v,max){
  return typeof v==='string'&&!/[\x00-\x1f\x7f]/.test(v)&&v.trim().length<=max?v.trim():null;
}
function find(map,id){
  return map instanceof Map?map.get(id):map&&Object.hasOwn(map,id)?map[id]:undefined;
}
export function checkSerials(action,body,ctx){
  if(!actions.has(action))return null;
  if(!body||typeof body!=='object'||Array.isArray(body))return fail(422,'Enter a serial record.');
  const serial=normalized(body.serial);
  if(!SERIAL.test(serial))return fail(422,'Enter 1–64 serial characters: A–Z, 0–9, period, underscore, colon, slash or hyphen.');
  const note=plain(body.note??'',120),reason=plain(body.reason??'',120);
  if(note===null||reason===null)return fail(422,'The note and reason must be plain text, up to 120 characters each.');
  const prior=find(ctx.ops?.serials,serial);
  if(action==='serial-register'){
    const sku=normalized(body.sku);
    if(!SKU.test(sku)||!ctx.items.some(item=>item.sku===sku))return fail(422,'Choose an existing inventory SKU.');
    if(body.bin!==undefined&&body.bin!=='')return fail(422,'Serial registration does not assign physical stock or bins.');
    if(prior)return fail(409,'This serial is already registered.');
    const value={serial,sku,status:'available',note,custodyNote:'',registeredAt:ctx.now,updatedAt:ctx.now,version:1,lastEventId:body.id};
    return {op:{title:'Registered serial '+serial,reason,effects:[],lines:[{serial,sku,from:null,to:'available',note}],writes:[{collection:'serials',key:serial,value}]}};
  }
  if(!prior)return fail(404,'Serial not found. Register it first.');
  if(body.sku!==undefined&&normalized(body.sku)!==prior.sku)return fail(409,'A serial cannot be moved to another SKU.');
  if(body.bin!==undefined&&body.bin!=='')return fail(422,'Serial tracking does not assign physical stock or bins.');
  if(!Number.isSafeInteger(body.expectedVersion)||body.expectedVersion<1)return fail(422,'Review the current serial state before confirming.');
  if(body.expectedVersion!==prior.version)return fail(409,'This serial changed after review. Refresh and review it again.');
  const transition=body.transition;
  const allowed=legal[prior.status];
  if(typeof transition!=='string'||!allowed||!Object.hasOwn(allowed,transition))return fail(409,'That transition is not available for the current serial status.');
  const status=allowed[transition],sku=prior.sku;
  const value={...prior,status,note,custodyNote:transition==='checkout'?note:'',updatedAt:ctx.now,version:prior.version+1,lastEventId:body.id};
  return {op:{title:transitionNames[transition]+' serial '+serial,reason,effects:[],lines:[{serial,sku,from:prior.status,to:status,note}],writes:[{collection:'serials',key:serial,value}]}};
}
