import {checkPicking} from './modules/picking.mjs';
import {checkHandling} from './modules/handling.mjs';
import {checkPurchasing} from './modules/purchasing.mjs';
import {checkPlanning} from './modules/planning.mjs';
import {checkSerials} from './modules/serials.mjs';

const handlers=[checkPicking,checkHandling,checkPurchasing,checkPlanning,checkSerials];
const LIMIT=9_999_999;
const KEY=/^[A-Z0-9][A-Z0-9._-]{0,23}$/;
export function reservedByBin(ops,sku,bin){
  let amount=0;
  for(const entry of Object.values(ops?.reservations||{})){
    if(entry.status!=='active')continue;
    for(const line of entry.lines||[])if(line.sku===sku&&line.bin===bin)amount+=line.quantity;
  }
  return amount;
}
export function identifyAvailability(model){
  for(const i of model.items){
    i.reserved=Object.keys(i.bins).reduce((n,bin)=>n+reservedByBin(model.ops,i.sku,bin),0);
    i.quarantined=i.bins.QUARANTINE||0;
    i.available=i.count-i.reserved-i.quarantined;
  }
  return model;
}
export function checkOperation(action,body,model,journal){
  if(typeof action!=='string'||action.length>48||!body||typeof body!=='object'||Array.isArray(body))
    return {status:422,error:'Invalid operation.'};
  const itemMap=new Map(model.items.map(i=>[i.sku,i]));
  const stock=(sku,bin='UNASSIGNED')=>itemMap.get(sku)?.bins?.[bin]||0;
  const ctx={...model,journal,now:new Date().toISOString(),stock,
    available:(sku,bin='UNASSIGNED')=>bin==='QUARANTINE'?0:stock(sku,bin)-reservedByBin(model.ops,sku,bin)};
  for(const check of handlers){const result=check(action,body,ctx);if(result)return result;}
  return {status:422,error:'Unknown inventory operation.'};
}
export function checkStockProjection(event,model){
  const items=new Map(model.items.map(i=>[i.sku,i]));
  const projected=new Map();
  const ops=Object.assign(Object.create(null),model.ops);
  let reservationsCopied=false;
  // Validate output from individual workflows even when some operations
  // intentionally combine existing reserved stock and outgoing quantities.
  for(const w of event.writes||[]){
    if(!w||typeof w.collection!=='string'||!/^[a-z][A-Za-z0-9]{0,31}$/.test(w.collection)||
       typeof w.key!=='string'||!w.key||w.key.length>250||w.value===undefined||
       !['reservations','kits','suppliers','supplierItems','purchaseOrders','cycleCounts','serials'].includes(w.collection))
      return 'Internal operation record is invalid.';
    if(w.collection==='reservations'){
      if(!reservationsCopied){ops.reservations=Object.assign(Object.create(null),ops.reservations);reservationsCopied=true;}
      if(w.value===null)delete ops.reservations[w.key];else ops.reservations[w.key]=w.value;
    }
  }
  let effects=event.effects;
  if(!effects){
    if(event.kind==='transfer')effects=[{sku:event.sku,bin:event.fromBin,delta:-event.quantity},{sku:event.sku,bin:event.toBin,delta:event.quantity}];
    else if(event.kind==='receive')effects=event.lines.map(r=>({sku:r.sku,bin:r.bin,delta:r.received}));
    else effects=typeof event.delta==='number'&&event.kind!=='operation'?[{sku:event.sku,bin:event.bin||'UNASSIGNED',delta:event.delta}]:[];
  }
  if(!Array.isArray(effects)||effects.length>200)return 'Too many changes in one operation.';
  for(const e of effects){
    const i=items.get(e?.sku);
    if(!i||typeof e.bin!=='string'||!KEY.test(e.bin)||!Number.isInteger(e.delta)||Math.abs(e.delta)>LIMIT)return 'Invalid SKU, bin, or quantity.';
    let next=projected.get(e.sku);
    if(!next){next={...i,bins:{...i.bins}};projected.set(e.sku,next);}
    next.count+=e.delta;next.bins[e.bin]=(next.bins[e.bin]||0)+e.delta;
  }
  for(const i of projected.values()){
    if(i.count<0||i.count>LIMIT||Object.values(i.bins).some(n=>n<0||n>LIMIT))return 'The operation would leave an invalid stock count.';
  }
  if(reservationsCopied){
    for(const r of Object.values(ops.reservations||{})){
      if(r.status!=='active')continue;
      for(const row of r.lines||[]){
        const i=projected.get(row.sku)||items.get(row.sku);
        if(!i||row.bin==='QUARANTINE'||(i.bins[row.bin]||0)<reservedByBin(ops,row.sku,row.bin))return 'Not enough available stock to reserve those units.';
      }
    }
  }else{
    for(const i of projected.values()){
      for(const [bin,count] of Object.entries(i.bins)){
        if(count<reservedByBin(ops,i.sku,bin))return 'Those units are reserved. Release or fulfill the reservation before changing this count.';
      }
    }
  }
  return null;
}
