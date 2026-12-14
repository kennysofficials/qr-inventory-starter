import {normalizeBarcode,normalizeBin,HOME_BIN,MAX_STOCK} from '../inventory.mjs';

const ACTIONS=new Set(['reserve','pick','fulfill','release']);
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const issue=(status,error)=>({status,error});
const safe=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const label=(v,max)=>typeof v==='string'&&v.trim().length<=max&&!/[\x00-\x1f\x7f]/.test(v)?v.trim():null;
const mapKey=(sku,bin)=>JSON.stringify([sku,bin]);
const planned=(sku,bin,quantity)=>({sku,bin,quantity,picked:0});

export function checkPicking(action,body,ctx){
  if(!ACTIONS.has(action))return null;
  if(!body||typeof body!=='object')return issue(422,'Missing pick-list details.');
  const id=body.reservationId??(action==='reserve'?body.id:null);
  if(typeof id!=='string'||!UUID.test(id))return issue(422,'Invalid reservation ID.');
  const records=ctx.ops?.reservations??{};
  const current=Object.hasOwn(records,id)?records[id]:null;
  const now=typeof ctx.now==='function'?ctx.now():ctx.now??new Date().toISOString();
  const reason=label(body.reason??'',120);
  if(reason===null)return issue(422,'Reason must be plain text, up to 120 characters.');
  function result(value,title,effects=[]){
    return {op:{effects,writes:[{collection:'reservations',key:id,value}],title,reason,lines:value.lines}};
  }
  if(action==='reserve'){
    if(current)return issue(409,'Reservation already exists.');
    const reference=label(body.reference??'',60);
    if(!reference)return issue(422,'Enter an order or pick-list reference, up to 60 characters.');
    if(!Array.isArray(body.lines)||body.lines.length<1||body.lines.length>50)return issue(422,'Enter 1–50 reservation lines.');
    const seen=new Set(), lines=[];
    for(const row of body.lines){
      const sku=row?.sku, bin=row?.bin==null||row.bin===''?HOME_BIN:normalizeBin(row.bin), quantity=row?.quantity;
      if(typeof sku!=='string'||!ctx.items.some(item=>item.sku===sku)||!bin||!safe(quantity,1,MAX_STOCK))return issue(422,'Each reservation line needs a valid SKU, bin, and positive quantity.');
      const key=mapKey(sku,bin);
      if(seen.has(key))return issue(422,'Combine duplicate SKU and bin lines before reserving.');
      seen.add(key);
      if(quantity>ctx.available(sku,bin))return issue(409,'Not enough available stock for '+sku+' in '+bin+'.');
      lines.push(planned(sku,bin,quantity));
    }
    return result({id,reference,status:'active',lines,createdAt:now,updatedAt:now},'Reserved '+reference);
  }
  if(!current)return issue(404,'Reservation not found.');
  if(current.status!=='active')return issue(409,'This reservation is already closed.');
  if(action==='release'){
    if(current.lines.some(l=>l.picked>0)&&!reason)return issue(422,'Enter a reason when releasing a list with picked stock.');
    return result({...current,status:'released',releaseReason:reason,lines:current.lines.map(l=>({...l,actual:0,released:l.quantity})),updatedAt:now,closedAt:now},'Released '+current.reference);
  }
  if(action==='pick'){
    const bin=normalizeBin(body.bin), sku=body.sku;
    const line=current.lines.find(l=>l.sku===sku&&l.bin===bin);
    if(!line)return issue(422,'Choose a line on this reservation.');
    const scan=typeof body.scan==='string'?body.scan.trim().toUpperCase():'';
    const direct=ctx.items.find(i=>i.sku===scan)?.sku;
    const barcode=normalizeBarcode(scan), match=direct??(barcode&&ctx.aliases?.[barcode]);
    if(match!==line.sku)return issue(422,'Scan or paste the SKU/barcode for the selected reserved line.');
    const picked=line.picked??0;
    if(picked!==body.expectedPicked)return issue(409,'The pick count has changed. Refresh and review it.');
    if(!safe(body.picked,0,line.quantity))return issue(422,'Pick count must be between zero and the reserved quantity.');
    if(body.picked===picked)return issue(422,'The picked count has not changed.');
    const lines=current.lines.map(l=>l===line?{...l,picked:body.picked,lastPickedAt:now}:l);
    return result({...current,lines,updatedAt:now},'Updated picks for '+current.reference);
  }
  if(!Array.isArray(body.lines)||body.lines.length!==current.lines.length)return issue(422,'Confirm the quantity leaving on each reserved line.');
  const lookup=new Map();
  for(const row of body.lines){
    const bin=normalizeBin(row?.bin);
    if(typeof row?.sku!=='string'||!bin)return issue(422,'Invalid departure line.');
    const key=mapKey(row.sku,bin);
    if(lookup.has(key))return issue(422,'Do not repeat departure lines.');
    lookup.set(key,row);
  }
  const lines=[], effects=[];
  for(const l of current.lines){
    const row=lookup.get(mapKey(l.sku,l.bin)), picked=l.picked??0;
    if(!row||!safe(row.actual,0,picked))return issue(422,'Actual quantity must be confirmed and cannot exceed what was picked.');
    if(row.expectedPicked!==picked)return issue(409,'A pick count changed. Refresh and review the departure.');
    if(row.actual>ctx.stock(l.sku,l.bin))return issue(409,'On-hand stock changed. Review the departure.');
    const shortage=l.quantity-row.actual;
    lines.push({...l,actual:row.actual,shortage,released:shortage});
    if(row.actual)effects.push({sku:l.sku,bin:l.bin,delta:-row.actual});
  }
  if(!effects.length)return issue(422,'No stock is leaving. Release this reservation instead.');
  return result({...current,status:'fulfilled',lines,fulfillmentReason:reason,closedAt:now,updatedAt:now},'Fulfilled '+current.reference,effects);
}
