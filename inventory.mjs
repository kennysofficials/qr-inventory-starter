const ID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const HOME_BIN='UNASSIGNED';
export const MAX_STOCK=9_999_999;
const MAX_LINES=50;
export const normalizeBin=v=>typeof v==='string'&&/^[A-Z0-9][A-Z0-9._-]{0,23}$/.test(v.trim().toUpperCase())?v.trim().toUpperCase():null;
export function normalizeBarcode(v){
  if(typeof v!=='string')return null;
  const code=v.trim();
  if(!/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(code)||/^0+$/.test(code))return null;
  const digits=Array.from(code,Number), check=digits.pop();
  const sum=digits.reverse().reduce((s,d,i)=>s+d*(i%2?1:3),0);
  return (10-sum%10)%10===check?code.padStart(14,'0'):null;
}
const fail=(status,error)=>({status,error});
const safeInteger=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
const label=(v,max=120)=>typeof v==='string'&&v.trim().length<=max&&!/[\x00-\x1f\x7f]/.test(v)?v.trim():null;
const own=(o,k)=>Object.hasOwn(o,k)?o[k]:0;
const lookup=(items,sku)=>typeof sku==='string'?items.find(i=>i.sku===sku):undefined;
const rowBin=(v,fallback=HOME_BIN)=>v===undefined||v===''?fallback:normalizeBin(v);
const sortObject=rows=>Object.fromEntries(rows);
const sortKey=(o)=>JSON.stringify(o,(_key,v)=>v&&typeof v==='object'&&!Array.isArray(v)?sortObject(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);

export function materialize(seed,imported,journal){
  const items=new Map([...seed,...imported].map(i=>[i.sku,{...i,minimum:0,bins:{[HOME_BIN]:i.count},binVersions:{[HOME_BIN]:0},aliases:[]}]));
  const aliases=new Map();
  const ops=Object.fromEntries(['reservations','kits','suppliers','supplierItems','purchaseOrders','cycleCounts','serials'].map(k=>[k,Object.create(null)]));
  function change(sku,bin,delta){
    const i=items.get(sku);
    i.bins[bin]=own(i.bins,bin)+delta;
    i.binVersions[bin]=own(i.binVersions,bin)+1;
    i.count+=delta;
  }
  for(const e of journal){
    if(e.kind==='operation'){
      for(const x of e.effects||[])if(x.delta)change(x.sku,x.bin,x.delta);
      for(const w of e.writes||[]){
        const collection=ops[w.collection];
        if(!collection)continue;
        if(w.value===null)delete collection[w.key];else collection[w.key]=w.value;
      }
      continue;
    }
    if(e.kind==='minimum'){items.get(e.sku).minimum=e.minimum;continue;}
    if(e.kind==='alias'){
      if(e.remove)aliases.delete(e.barcode);else aliases.set(e.barcode,{sku:e.sku,barcode:e.display});
      continue;
    }
    if(e.kind==='transfer'){
      change(e.sku,e.fromBin,-e.quantity);change(e.sku,e.toBin,e.quantity);continue;
    }
    if(e.kind==='receive'){
      for(const row of e.lines)if(row.received)change(row.sku,row.bin,row.received);
      continue;
    }
    if(typeof e.delta==='number'&&e.delta!==0)change(e.sku,e.bin||HOME_BIN,e.delta);
  }
  for(const {sku,barcode} of aliases.values())items.get(sku).aliases.push(barcode);
  return {items:[...items.values()],ops, aliases:Object.fromEntries([...aliases].map(([key,v])=>[key,v.sku]))};
}

export function checkInventoryEvent(input,{items,aliases},journal){
  if(!input||typeof input.id!=='string'||!ID.test(input.id))return fail(422,'Invalid event ID.');
  const kind=input.kind??(input.undoOf!==undefined?'undo':'adjust');
  if(!['adjust','undo','stocktake','transfer','receive','minimum','alias'].includes(kind))return fail(422,'Unknown inventory operation.');
  const reason=label(input.reason??'');
  if(reason===null)return fail(422,'Reason must be plain text, up to 120 characters.');
  const request={kind,reason};
  switch(kind){
    case 'adjust':Object.assign(request,{sku:input.sku,delta:input.delta,bin:rowBin(input.bin)});break;
    case 'undo':Object.assign(request,{undoOf:input.undoOf});break;
    case 'stocktake':Object.assign(request,{sku:input.sku,bin:rowBin(input.bin),count:input.count,expectedCount:input.expectedCount,expectedVersion:input.expectedVersion});break;
    case 'transfer':Object.assign(request,{sku:input.sku,fromBin:normalizeBin(input.fromBin),toBin:normalizeBin(input.toBin),quantity:input.quantity});break;
    case 'receive':{
      if(!Array.isArray(input.lines)||input.lines.length<1||input.lines.length>MAX_LINES)return fail(422,'Enter 1–50 receiving lines.');
      const reference=label(input.reference??'',60);
      if(reference===null)return fail(422,'Reference must be plain text, up to 60 characters.');
      request.reference=reference;request.lines=input.lines.map(v=>({sku:v?.sku,bin:rowBin(v?.bin),expected:v?.expected,received:v?.received}));break;
    }
    case 'minimum':Object.assign(request,{sku:input.sku,minimum:input.minimum});break;
    case 'alias':Object.assign(request,{sku:input.sku,barcode:normalizeBarcode(input.barcode),display:typeof input.barcode==='string'?input.barcode.trim():null,remove:input.remove===true});break;
  }
  const existing=journal.find(e=>e.id===input.id);
  if(existing){
    const legacy={kind:existing.undoOf?'undo':'adjust',reason:'',...(existing.undoOf?{undoOf:existing.undoOf}:{sku:existing.sku,delta:existing.delta,bin:existing.bin||HOME_BIN})};
    return sortKey(request)===sortKey(existing.request??legacy)?{status:200}:fail(409,'This event ID belongs to another operation.');
  }
  const item=lookup(items,request.sku);
  const event={id:input.id,kind,reason,request};
  if(kind==='adjust'||kind==='undo'||kind==='stocktake'){
    let sku=request.sku,bin=request.bin,delta=request.delta;
    if(kind==='undo'){
      if(typeof request.undoOf!=='string'||!ID.test(request.undoOf))return fail(422,'Invalid original adjustment ID.');
      const original=journal.find(e=>e.id===request.undoOf);
      if(!original||original.undoOf||!['adjust','stocktake'].includes(original.kind||'adjust')||!original.delta)return fail(422,'Only an original synced stock adjustment can be undone.');
      if(journal.some(e=>e.undoOf===request.undoOf))return fail(409,'That adjustment was already undone.');
      ({sku,delta}=original);delta=-delta;bin=original.bin||HOME_BIN;event.undoOf=request.undoOf;
    }
    const current=lookup(items,sku);
    if(!current||!bin)return fail(422,'Choose an inventory SKU and valid bin.');
    const before=own(current.bins,bin);
    if(kind==='stocktake'){
      if(!safeInteger(request.count,0,MAX_STOCK)||!safeInteger(request.expectedCount,0,MAX_STOCK)||!safeInteger(request.expectedVersion,0,Number.MAX_SAFE_INTEGER))return fail(422,'Enter a valid count and review it before confirming.');
      if(before!==request.expectedCount||own(current.binVersions,bin)!==request.expectedVersion)return fail(409,'Stock changed after you reviewed it. Review the current count and confirm again.');
      delta=request.count-before;event.count=request.count;event.expectedCount=before;
    }
    if(kind==='adjust'&&(!safeInteger(delta,-999,999)||!delta))return fail(422,'Choose a quantity from 1 to 999.');
    if(before+delta<0||current.count+delta<0)return fail(422,'This adjustment would make stock negative in that bin.');
    if(current.count+delta>MAX_STOCK)return fail(422,'This adjustment would exceed 9,999,999 units.');
    return {status:201,event:{...event,sku,bin,delta}};
  }
  if(kind==='transfer'){
    const {fromBin,toBin,quantity}=request;
    if(!item||!fromBin||!toBin||fromBin===toBin||!safeInteger(quantity,1,MAX_STOCK))return fail(422,'Choose different bins and a positive quantity.');
    if(own(item.bins,fromBin)<quantity)return fail(422,'Not enough stock in the source bin.');
    return {status:201,event:{...event,sku:item.sku,fromBin,toBin,quantity,delta:0}};
  }
  if(kind==='minimum'){
    if(!item||!safeInteger(request.minimum,0,MAX_STOCK))return fail(422,'Enter a reorder minimum from 0 to 9,999,999.');
    return {status:201,event:{...event,sku:item.sku,minimum:request.minimum}};
  }
  if(kind==='alias'){
    if(!item||!request.barcode)return fail(422,'Enter a valid EAN-8, UPC-A, EAN-13, or GTIN-14 barcode.');
    if(request.remove&&aliases[request.barcode]!==item.sku)return fail(404,'No matching alias for this SKU.');
    if(!request.remove&&((aliases[request.barcode]&&aliases[request.barcode]!==item.sku)||items.some(i=>i.sku!==item.sku&&normalizeBarcode(i.sku)===request.barcode)))return fail(409,'This barcode already identifies another SKU.');
    return {status:201,event:{...event,sku:item.sku,barcode:request.barcode,display:request.display,remove:request.remove}};
  }
  const seen=new Set(), totals=new Map();
  for(const r of request.lines){
    const rowItem=lookup(items,r.sku);
    if(!rowItem||!r.bin||!safeInteger(r.expected,0,MAX_STOCK)||!safeInteger(r.received,0,MAX_STOCK)||(!r.expected&&!r.received))return fail(422,'Each line needs a valid SKU, bin, and expected or received quantity.');
    const rowKey=r.sku+'|'+r.bin;
    if(seen.has(rowKey))return fail(422,'Combine duplicate SKU/bin receiving lines.');
    seen.add(rowKey);totals.set(r.sku,(totals.get(r.sku)||0)+r.received);
    if(rowItem.count+totals.get(r.sku)>MAX_STOCK)return fail(422,'Receiving would exceed 9,999,999 units for '+r.sku+'.');
  }
  return {status:201,event:{...event,reference:request.reference,lines:request.lines}};
}
