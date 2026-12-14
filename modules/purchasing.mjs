import { HOME_BIN, MAX_STOCK, normalizeBin } from '../inventory.mjs';

const actions = new Set(['putSupplier', 'putSupplierItem', 'putPurchaseOrder',
  'openPurchaseOrder', 'receivePurchaseOrder', 'receivePacks']);
const maxPrice = 100_000_000;
const own = (o,k) => Object.hasOwn(o ?? {}, k) ? o[k] : undefined;
const fail = (status,error) => ({status,error});
const clean = (v, max) => typeof v === 'string' && !/[\x00-\x1f\x7f]/.test(v) && v.trim().length <= max ? v.trim() : null;
const code = v => typeof v === 'string' && /^[A-Z0-9][A-Z0-9._-]{0,47}$/.test(v.trim().toUpperCase()) ? v.trim().toUpperCase() : null;
const int = (v, lo, hi) => Number.isSafeInteger(v) && v >= lo && v <= hi;
const consists = (parts, collection, key, value) => ({op:{effects:[],writes:[{collection,key,value}],title:parts}});
const supplierKey = (supplierId, sku) => JSON.stringify([supplierId,sku]);

// Reject coercion on the server. Loose units can exceed a pack (receipts are
// often counted already-open), and must always be recorded in inventory units.
export function packUnits(packs, looseUnits, unitsPerPack) {
  if (!int(packs,0,MAX_STOCK)||!int(looseUnits,0,MAX_STOCK)||!int(unitsPerPack,1,MAX_STOCK)) return null;
  const quantity = packs * unitsPerPack + looseUnits;
  return int(quantity,1,MAX_STOCK) ? quantity : null;
}
function lineEstimate(centsPerPack, quantity, unitsPerPack) {
  // Half-up rounding of the exact rational price at the order-line level.
  return Number((BigInt(centsPerPack) * BigInt(quantity) * 2n + BigInt(unitsPerPack)) / (BigInt(unitsPerPack)*2n));
}

export function checkPurchasing(action, body, ctx) {
  if (!actions.has(action)) return null;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(422,'Missing purchasing details.');
  const {items, ops={}, now, stock} = ctx;
  const known = sku => typeof sku === 'string' && items.find(i=>i.sku===sku);
  const supplierId = code(body.supplierId);
  const supplier = supplierId && own(ops.suppliers,supplierId);
  const getMapping = (id,sku) => own(ops.supplierItems,supplierKey(id,sku));
  const resolveBin = input => input === undefined || input === '' ? HOME_BIN : normalizeBin(input);
  const orderId = code(body.orderId);
  const order = orderId && own(ops.purchaseOrders,orderId);
  function checkedEffects(lines) {
    // Aggregate the whole operation before checking the per-item and per-bin caps.
    const all = new Map(), totals = new Map();
    for (const {sku,bin,quantity} of lines) {
      const key=JSON.stringify([sku,bin]), previous=all.get(key);
      all.set(key,{sku,bin,delta:quantity+(previous?.delta??0)});
      totals.set(sku,(totals.get(sku)??0)+quantity);
    }
    for (const [sku,qty] of totals) if (known(sku).count + qty > MAX_STOCK) return null;
    const effects=[...all.values()];
    return effects.some(e=>stock(e.sku,e.bin)+e.delta>MAX_STOCK)?null:effects;
  }
  if (action === 'putSupplier') {
    const name=clean(body.name,100);
    if (!supplierId || !name) return fail(422,'Enter a supplier code (letters, numbers, . _ -) and name.');
    return consists(supplier?'Update supplier':'Add supplier','suppliers',supplierId,{supplierId,name,updatedAt:now});
  }
  if (action === 'putSupplierItem') {
    if (!supplier) return fail(422,'Choose an existing supplier.');
    if (!known(body.sku)) return fail(422,'Choose an existing inventory SKU.');
    const supplierSku=clean(body.supplierSku,100);
    const {unitsPerPack,centsPerPack,leadDays}=body;
    if (!supplierSku||!int(unitsPerPack,1,MAX_STOCK)||!int(centsPerPack,0,maxPrice)||!int(leadDays,0,3650))
      return fail(422,'Enter a supplier SKU, a whole pack size, a EUR pack price in cents, and whole lead days (0–3650).');
    const sku=body.sku;
    return consists('Save supplier item','supplierItems',supplierKey(supplierId,sku),{supplierId,sku,supplierSku,unitsPerPack,centsPerPack,leadDays,updatedAt:now});
  }
  if (action === 'putPurchaseOrder') {
    if (!orderId) return fail(422,'Enter a purchase order code.');
    if (!supplier) return fail(422,'Choose an existing supplier.');
    if (order && order.status !== 'draft') return fail(409,'Only draft purchase orders can be edited.');
    if (order && body.expectedRevision !== order.revision) return fail(409,'This draft changed. Reload it before saving.');
    if (!order && body.expectedRevision !== undefined) return fail(409,'This draft no longer exists.');
    if (!Array.isArray(body.lines)||body.lines.length<1||body.lines.length>50) return fail(422,'Enter 1–50 order lines.');
    const lines=[], seen=new Set(), before=new Map((order?.lines??[]).map(l=>[l.sku,l]));
    for (const input of body.lines) {
      const sku=input?.sku;
      if (!known(sku)||seen.has(sku)) return fail(422,'Order lines must use unique inventory SKUs.');
      seen.add(sku);
      const old = order?.supplierId===supplierId && before.get(sku);
      const mapping = old || getMapping(supplierId,sku);
      if (!mapping) return fail(422,'Configure a supplier pack and price for each order SKU first.');
      const packs=input.packs??0, looseUnits=input.looseUnits??0;
      const {supplierSku,unitsPerPack,centsPerPack,leadDays}=mapping;
      const ordered=packUnits(packs,looseUnits,unitsPerPack);
      if (ordered===null) return fail(422,'Each order line needs a positive whole quantity within the inventory limit.');
      lines.push({sku,supplierSku,unitsPerPack,centsPerPack,leadDays,packs,looseUnits,ordered,received:0,
        estimatedCents:lineEstimate(centsPerPack,ordered,unitsPerPack)});
    }
    return consists(order?'Update purchase order draft':'Draft purchase order','purchaseOrders',orderId,
      {orderId,supplierId,supplierName:order?.supplierId===supplierId?order.supplierName:supplier.name,status:'draft',
        revision:(order?.revision??0)+1,createdAt:order?.createdAt??now,updatedAt:now,lines});
  }
  if (action === 'openPurchaseOrder') {
    if (!order) return fail(404,'Purchase order not found.');
    if (order.status !== 'draft') return fail(409,'This purchase order is no longer a draft.');
    if (body.expectedRevision !== order.revision) return fail(409,'This draft changed. Reload it before opening.');
    return consists('Open purchase order','purchaseOrders',orderId,
      {...order,status:'open',revision:order.revision+1,openedAt:now,updatedAt:now});
  }
  if (action === 'receivePurchaseOrder') {
    if (!order) return fail(404,'Purchase order not found.');
    if (order.status!=='open') return fail(409,'Receive against an open purchase order.');
    if (!Array.isArray(body.lines)||body.lines.length<1||body.lines.length>50) return fail(422,'Enter 1–50 receipt lines.');
    const receipt=[], totals=new Map();
    const old = new Map(order.lines.map(l=>[l.sku,l]));
    for (const input of body.lines) {
      const sku=input?.sku, line=old.get(sku), bin=resolveBin(input?.bin);
      if (!line || !known(sku) || !bin) return fail(422,'Use a SKU on the order and a valid destination bin.');
      const quantity=packUnits(input.packs??0,input.looseUnits??0,line.unitsPerPack);
      if (quantity===null) return fail(422,'Enter a positive quantity of whole packs and/or loose units.');
      const accepted=(totals.get(sku)??0)+quantity;
      if (line.received+accepted>line.ordered) return fail(409,'A receipt cannot exceed the remaining order units.');
      totals.set(sku,accepted);
      receipt.push({sku,bin,quantity,packs:input.packs??0,looseUnits:input.looseUnits??0,unitsPerPack:line.unitsPerPack});
    }
    const effects=checkedEffects(receipt);
    if (!effects) return fail(409,'This receipt would exceed the inventory count limit.');
    const lines=order.lines.map(line=>({...line,received:line.received+(totals.get(line.sku)??0)}));
    const completed=lines.every(line=>line.received===line.ordered);
    const value={...order,lines,status:completed?'received':'open',revision:order.revision+1,updatedAt:now,
      ...(completed?{completedAt:now}:{})};
    return {op:{effects,writes:[{collection:'purchaseOrders',key:orderId,value}],
      title:'Receive purchase order',reason:'Purchase order '+orderId,lines:receipt.map(({quantity,...entry})=>({...entry,delta:quantity,received:quantity}))}};
  }
  // Direct receiving from a supplier setup, without inventing a purchase order.
  const sku=body.sku, mapping=supplier && getMapping(supplierId,sku), bin=resolveBin(body.bin);
  if (!known(sku)||!mapping||!bin) return fail(422,'Choose a configured supplier item and a valid destination bin.');
  const quantity=packUnits(body.packs??0,body.looseUnits??0,mapping.unitsPerPack);
  if (quantity===null) return fail(422,'Enter a positive quantity of whole packs and/or loose units.');
  const effects=checkedEffects([{sku,bin,quantity}]);
  if (!effects) return fail(409,'This receipt would exceed the inventory count limit.');
  return {op:{effects,writes:[],title:'Receive packs without an order',reason:'Supplier '+supplierId,
    lines:[{sku,bin,delta:quantity,received:quantity,packs:body.packs??0,looseUnits:body.looseUnits??0,unitsPerPack:mapping.unitsPerPack}]}};
}
