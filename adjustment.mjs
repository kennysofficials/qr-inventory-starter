const eventId=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const error=(status,error)=>({status,error});
export function checkAdjustment(input,items,records,journal) {
  if(!input||typeof input.id!=='string'||!eventId.test(input.id))return error(422,'Invalid adjustment ID.');
  const undoOf=input.undoOf;
  if(undoOf!==undefined&&(typeof undoOf!=='string'||!eventId.test(undoOf)))return error(422,'Invalid original adjustment ID.');
  const existing=records.get(input.id);
  if(existing){
    const same=undoOf!==undefined?existing.undoOf===undoOf:
      !existing.undoOf&&existing.sku===input.sku&&existing.delta===input.delta;
    return same?{status:200}:error(409,'This event ID belongs to another adjustment.');
  }
  let {sku,delta}=input;
  if(undoOf!==undefined){
    const original=records.get(undoOf);
    if(!original||original.undoOf)return error(422,'Only an original synced adjustment can be undone.');
    if(journal.some(e=>e.undoOf===undoOf))return error(409,'That adjustment was already undone.');
    ({sku,delta}=original);delta=-delta;
  }
  const item=items.find(i=>i.sku===sku);
  if(!item||!Number.isInteger(delta)||delta===0||Math.abs(delta)>999)return error(422,'Choose an inventory SKU and a quantity from 1 to 999.');
  if(item.count+delta<0)return error(422,'This adjustment would make stock negative.');
  if(item.count+delta>9999999)return error(422,'This adjustment would exceed 9,999,999 units.');
  return {status:201,event:{id:input.id,sku,delta,...(undoOf?{undoOf}:{})}};
}
