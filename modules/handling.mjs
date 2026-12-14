import {HOME_BIN,MAX_STOCK,normalizeBin} from '../inventory.mjs';
export const QUARANTINE_BIN='QUARANTINE';
const known=new Set(['return','damage','writeoff','restock','kit_recipe','kit_assemble','kit_disassemble']);
const fail=(status,error)=>({status,error});
const positive=n=>Number.isSafeInteger(n)&&n>=1&&n<=MAX_STOCK;
const own=(o,k)=>o&&Object.hasOwn(o,k)?o[k]:undefined;
export function checkHandling(action,body,ctx){
  if(!known.has(action))return null;
  if(!body||typeof body!=='object'||Array.isArray(body))return fail(422,'Enter operation details.');
  const find=id=>ctx.items.find(row=>row.sku===id);
  const item=find(body.sku);
  if(!item)return fail(422,'Choose an existing SKU.');
  const sku=item.sku, hold=QUARANTINE_BIN, kits=ctx.ops?.kits??{}, kit=own(kits,sku);
  if(body.reason!==undefined&&(typeof body.reason!=='string'||body.reason.trim().length>120||/[\x00-\x1f\x7f]/.test(body.reason)))return fail(422,'Reason must be plain text, up to 120 characters.');
  const reason=body.reason?.trim(), n=body.quantity;
  const bin=body.bin===undefined||body.bin===''?HOME_BIN:normalizeBin(body.bin);
  const effect=(bin,delta,id=sku)=>({sku:id,bin,delta});
  const done=(title,effects,writes=[])=>{
    const totals=new Map();
    for(const entry of effects){
      const next=ctx.stock(entry.sku,entry.bin)+entry.delta;
      if(next<0||next>MAX_STOCK)return fail(409,'Stock limit exceeded for '+entry.sku+' in '+entry.bin+'.');
      totals.set(entry.sku,(totals.get(entry.sku)??0)+entry.delta);
    }
    for(const [id,delta] of totals){
      const next=find(id).count+delta;
      if(next<0||next>MAX_STOCK)return fail(409,'Total stock limit exceeded for '+id+'.');
    }
    return {op:{title:title+' · '+sku,effects,writes,...(reason?{reason}:{})}};
  };
  const write=value=>[{collection:'kits',key:sku,value}];
  if(action==='kit_recipe'){
    if(kit?.frozen)return fail(409,'This recipe is locked after assembly. Use a new kit SKU for a different recipe.');
    if(item.count!==0)return fail(409,'Use a kit SKU with zero starting stock to define or change a recipe.');
    if(Object.values(kits).some(record=>record.components.some(c=>c.sku===sku)))return fail(422,'This SKU is used as a component and cannot become a kit.');
    if(!Array.isArray(body.components)||body.components.length<1||body.components.length>20)return fail(422,'Enter 1–20 different components.');
    const components=[], seen=new Set();
    for(const row of body.components){
      if(!find(row?.sku)||!positive(row.quantity))return fail(422,'Each component needs an existing SKU and a positive quantity.');
      if(row.sku===sku||own(kits,row.sku))return fail(422,'Kits cannot contain themselves or other kits.');
      if(seen.has(row.sku))return fail(422,'Combine repeated component SKUs into one line.');
      seen.add(row.sku);components.push({sku:row.sku,quantity:row.quantity});
    }
    return done('Kit recipe',[],write({sku,components,balance:0,frozen:false}));
  }
  if(!positive(n))return fail(422,'Enter a whole quantity from 1 to 9,999,999.');
  if(action==='return'&&body.disposition==='inspect')return done('Return to inspection',[effect(hold,n)]);
  if(!bin)return fail(422,'Enter a valid bin name.');
  const free=ctx.available(sku,bin);
  if(action==='return'){
    if(body.disposition!=='sellable'||bin===hold)return fail(422,'Choose a sellable bin or the inspection option.');
    return done('Sellable return',[effect(bin,n)]);
  }
  if(action==='damage'){
    if(bin===hold)return fail(422,'Damaged stock must start in a sellable bin.');
    return free<n?fail(409,'Not enough unreserved sellable stock.'):done('Damage moved to quarantine',[effect(bin,-n),effect(hold,n)]);
  }
  if(action==='writeoff')return (bin===hold?ctx.stock(sku,bin):free)<n?fail(409,'Not enough unreserved stock to write off.'):done('Stock written off',[effect(bin,-n)]);
  if(action==='restock'){
    if(bin===hold)return fail(422,'Choose a sellable destination for released stock.');
    return ctx.stock(sku,hold)<n?fail(409,'Not enough stock in quarantine to release.'):done('Released from quarantine',[effect(hold,-n),effect(bin,n)]);
  }
  if(!kit)return fail(422,'Save a recipe for this kit first.');
  if(bin===hold)return fail(422,'Use a sellable bin for assembly or disassembly.');
  const building=action==='kit_assemble';
  if(!building&&(free<n||kit.balance<n))return fail(409,'Disassembly needs unreserved kit stock in this bin and enough previously assembled units.');
  const effects=[effect(bin,building?n:-n)];
  for(const part of kit.components){
    const quantity=part.quantity*n;
    if(!positive(quantity))return fail(422,'Quantity exceeds the limit for '+part.sku+'.');
    if(building&&ctx.available(part.sku,bin)<quantity)return fail(409,'Not enough unreserved '+part.sku+' in '+bin+' (need '+quantity+').');
    effects.push(effect(bin,building?-quantity:quantity,part.sku));
  }
  const balance=kit.balance+(building?n:-n);
  if(balance>MAX_STOCK)return fail(409,'The assembly balance exceeds the stock limit.');
  return done(building?'Kits assembled':'Kits disassembled',effects,write({...kit,balance,frozen:true}));
}
