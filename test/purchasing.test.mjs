import test from 'node:test';
import assert from 'node:assert/strict';
import {checkPurchasing,packUnits} from '../modules/purchasing.mjs';
import {eurosToCents,previewUnits} from '../public/purchasing.js';
import {MAX_STOCK} from '../inventory.mjs';

const now='2026-07-01T01:02:03.000Z';
const makeCtx=()=>({items:[{sku:'DEMO-101',count:0,bins:{}}],now,journal:[],
  ops:{suppliers:{},supplierItems:{},purchaseOrders:{}},stock(){return 0;},available(){return 0;}});
function apply(ctx,action,body){
  const res=checkPurchasing(action,body,ctx);
  assert.ok(res?.op,res?.error);
  for(const w of res.op.writes)ctx.ops[w.collection][w.key]=w.value;
  return res.op;
}
function supplier(ctx,options={}){
  apply(ctx,'putSupplier',{supplierId:'north',name:'North Co'});
  return apply(ctx,'putSupplierItem',{supplierId:'north',sku:'DEMO-101',supplierSku:'Pallet-A',unitsPerPack:6,centsPerPack:1795,leadDays:4,...options});
}
function draft(ctx,options={}){
  return apply(ctx,'putPurchaseOrder',{orderId:'ORDER-1',supplierId:'north',lines:[{sku:'DEMO-101',packs:2,looseUnits:3}],...options});
}
test('integer pack conversion and exact EUR cents parser, no coercion',()=>{
  assert.equal(packUnits(3,2,12),38);
  assert.equal(packUnits(0,12,6),12);
  for(const params of [[0,0,6],[1.5,2,3],['1',2,3],[-1,0,1],[MAX_STOCK,10,8],[900000,900000,900000],[1,1,0]])assert.equal(packUnits(...params),null);
  assert.equal(previewUnits(3,2,12),38);
  assert.equal(previewUnits(0,0,5),0);
  assert.equal(previewUnits(0,0,null),null);
  assert.equal(eurosToCents('12,50'),1250);
  assert.equal(eurosToCents('0.01'),1);
  assert.equal(eurosToCents('7.1'),710);
  for(const input of ['1.001','1e2','-1','1,234.50','1000000.01',''])assert.equal(eurosToCents(input),null);
});
test('draft captures supplier pack, price and lead days; opening doesn’t move stock',()=>{
  const ctx=makeCtx();
  const write=supplier(ctx).writes[0];
  assert.deepEqual(write.value,{supplierId:'NORTH',sku:'DEMO-101',supplierSku:'Pallet-A',unitsPerPack:6,centsPerPack:1795,leadDays:4,updatedAt:now});
  const first=draft(ctx).writes[0].value;
  assert.equal(first.lines[0].ordered,15);
  assert.equal(first.lines[0].estimatedCents,4488);
  apply(ctx,'putSupplierItem',{supplierId:'north',sku:'DEMO-101',supplierSku:'NEW',unitsPerPack:10,centsPerPack:2444,leadDays:22});
  assert.equal(checkPurchasing('putPurchaseOrder',{orderId:'ORDER-1',supplierId:'north',expectedRevision:2,lines:[]},ctx).status,409);
  const updated=draft(ctx,{expectedRevision:1}).writes[0].value;
  assert.equal(updated.lines[0].unitsPerPack,6);
  assert.equal(updated.lines[0].leadDays,4);
  assert.equal(updated.lines[0].supplierSku,'Pallet-A');
  const op=apply(ctx,'openPurchaseOrder',{orderId:'ORDER-1',expectedRevision:2});
  assert.equal(op.writes[0].value.status,'open');
  assert.deepEqual(op.effects,[]);
  assert.equal(checkPurchasing('putPurchaseOrder',{orderId:'ORDER-1',supplierId:'north'},ctx).status,409);
});
test('partial receipts reconcile by inventory unit and destination without mutating old aggregate',()=>{
  const ctx=makeCtx();supplier(ctx);draft(ctx);
  apply(ctx,'openPurchaseOrder',{orderId:'ORDER-1',expectedRevision:1});
  const old=ctx.ops.purchaseOrders['ORDER-1'];
  Object.freeze(old.lines[0]);Object.freeze(old.lines);Object.freeze(old);
  const received=(lines)=>checkPurchasing('receivePurchaseOrder',{orderId:'ORDER-1',lines},ctx);
  const mixed=[{sku:'DEMO-101',packs:1,looseUnits:1,bin:' a-02 '},{sku:'DEMO-101',looseUnits:2,bin:'A-02'},{sku:'DEMO-101',looseUnits:1,bin:'B-01'}];
  const op=received(mixed).op;
  assert.deepEqual(op.effects,[{sku:'DEMO-101',bin:'A-02',delta:9},{sku:'DEMO-101',bin:'B-01',delta:1}]);
  assert.equal(op.lines[0].unitsPerPack,6);
  assert.equal(op.lines[0].packs,1);
  assert.equal(old.lines[0].received,0);
  const current=op.writes[0].value;
  assert.equal(current.lines[0].received,10);
  assert.equal(current.status,'open');
  ctx.ops.purchaseOrders['ORDER-1']=current;
  assert.equal(received([{sku:'DEMO-101',packs:1}]).status,409);
  assert.equal(received([{sku:'DEMO-101',looseUnits:3},{sku:'DEMO-101',looseUnits:3}]).status,409);
  assert.equal(received([{sku:'DEMO-101',looseUnits:5,bin:'invalid bin!'}]).status,422);
  const last=apply(ctx,'receivePurchaseOrder',{orderId:'ORDER-1',lines:[{sku:'DEMO-101',looseUnits:5}]});
  assert.equal(last.writes[0].value.status,'received');
  assert.equal(last.writes[0].value.lines[0].received,15);
  assert.deepEqual(last.effects,[{sku:'DEMO-101',bin:'UNASSIGNED',delta:5}]);
  assert.equal(received([{sku:'DEMO-101',looseUnits:1}]).status,409);
});
test('direct packs use current mapping, respect caps, require a valid existing SKU',()=>{
  const ctx=makeCtx();supplier(ctx);
  const input={supplierId:'north',sku:'DEMO-101',packs:1,looseUnits:1,bin:'SOUTH.2'};
  assert.deepEqual(checkPurchasing('receivePacks',input,ctx).op.effects,[{sku:'DEMO-101',bin:'SOUTH.2',delta:7}]);
  ctx.items[0].count=MAX_STOCK-6;
  assert.equal(checkPurchasing('receivePacks',input,ctx).status,409);
  ctx.items[0].count=0;ctx.stock=()=>MAX_STOCK-2;
  assert.equal(checkPurchasing('receivePacks',input,ctx).status,409);
  assert.equal(checkPurchasing('receivePacks',{...input,sku:'NOT-REAL'},ctx).status,422);
  assert.equal(checkPurchasing('transfer',{},ctx),null);
});

test('purchasing HTTP preserves exact receipt idempotency and reconciles across restart',async t=>{
  const [{makeServer},{mkdtemp,rm},{tmpdir},{join},{randomUUID}]=await Promise.all([
    import('../server.mjs'),import('node:fs/promises'),import('node:os'),import('node:path'),import('node:crypto')
  ]);
  const dir=await mkdtemp(join(tmpdir(),'stock-purchasing-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,'events.json');
  async function start(){
    const server=await makeServer(file);
    await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok)});
    return {server,url:'http://127.0.0.1:'+server.address().port};
  }
  const close=server=>new Promise(resolve=>server.close(resolve));
  let {url,server}=await start();
  const post=(action,body,id=randomUUID())=>fetch(url+'/api/events',{method:'POST',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({kind:'operation',action,body,id})});
  const sku='DEMO-101', supplierId='CENTRAL', orderId='P-10';
  const poReceipt={orderId,lines:[{sku,packs:1,looseUnits:1,bin:'A-1'}]}, id=randomUUID();
  try{
    assert.equal((await fetch(url+'/purchasing.js')).status,200);
    assert.equal((await post('putSupplier',{supplierId,name:'Central Tools'})).status,201);
    assert.equal((await post('putSupplierItem',{supplierId,sku,supplierSku:'AA',unitsPerPack:6,centsPerPack:3100,leadDays:4})).status,201);
    assert.equal((await post('putPurchaseOrder',{orderId,supplierId,lines:[{sku,packs:2}]})).status,201);
    assert.equal((await post('openPurchaseOrder',{orderId,expectedRevision:1})).status,201);
    assert.equal((await post('receivePurchaseOrder',poReceipt,id)).status,201);
    assert.equal((await post('receivePurchaseOrder',poReceipt,id)).status,200);
    assert.equal((await post('receivePurchaseOrder',{orderId,lines:[{sku,packs:1,bin:'A-1'}]})).status,409);
  }finally{await close(server);}
  ({url,server}=await start());
  try{
    let state=await fetch(url+'/api/state').then(r=>r.json());
    assert.equal(state.items.find(i=>i.sku===sku).bins['A-1'],7);
    assert.equal(state.ops.purchaseOrders[orderId].lines[0].received,7);
    assert.equal((await post('receivePurchaseOrder',{orderId,lines:[{sku,looseUnits:5,bin:'B-1'}]})).status,201);
    state=await fetch(url+'/api/state').then(r=>r.json());
    assert.equal(state.items.find(i=>i.sku===sku).bins['B-1'],5);
    assert.equal(state.ops.purchaseOrders[orderId].status,'received');
  }finally{await close(server);}
});
