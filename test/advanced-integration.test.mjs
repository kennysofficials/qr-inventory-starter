import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {makeServer} from '../server.mjs';

test('reservations constrain all stock operations; shipment, quarantine, PO receipt, serials and cycle counts persist',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'stock-v05-')), file=join(dir,'events.json');
  t.after(()=>rm(dir,{recursive:true,force:true}));
  async function run(fn){
    const server=await makeServer(file);
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const url='http://127.0.0.1:'+server.address().port;
    const event=async e=>{
      const r=await fetch(url+'/api/events',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(e)});
      return {code:r.status,body:await r.json()};
    };
    const op=(action,body,id=randomUUID())=>event({id,kind:'operation',action,body});
    const get=path=>fetch(url+path).then(r=>r.json());
    try{await fn({op,get,event});}finally{await new Promise(resolve=>server.close(resolve));}
  }
  const sku='DEMO-101',other='DEMO-202',bin='UNASSIGNED',rid=randomUUID();
  await run(async ({op,get,event})=>{
    const make=async(action,body,id)=>{const a=await op(action,body,id);assert.equal(a.code,201,JSON.stringify(a));return a.body;};
    let s=await make('reserve',{reference:'TEST PICK',lines:[{sku,bin,quantity:8}]},rid);
    assert.deepEqual([s.items[0].count,s.items[0].reserved,s.items[0].available],[24,8,16]);
    const removal=await event({id:randomUUID(),sku,delta:-17});
    assert.equal(removal.code,409);assert.match(removal.body.error,/reserved/);
    const wrong=await op('pick',{reservationId:rid,sku,bin,scan:other,picked:5,expectedPicked:0});assert.equal(wrong.code,422);
    await make('pick',{reservationId:rid,sku,bin,scan:sku,picked:5,expectedPicked:0});
    const fulfill={reservationId:rid,lines:[{sku,bin,actual:4,expectedPicked:5}]},fid=randomUUID();
    s=await make('fulfill',fulfill,fid);
    assert.equal((await op('fulfill',fulfill,fid)).code,200);
    assert.deepEqual([s.items[0].count,s.items[0].reserved,s.items[0].available],[20,0,20]);
    assert.equal(s.ops.reservations[rid].lines[0].shortage,4);
    s=await make('return',{sku,quantity:2,disposition:'inspect',reason:'Check condition'});
    assert.deepEqual([s.items[0].count,s.items[0].quarantined,s.items[0].available],[22,2,20]);
    assert.equal((await op('reserve',{reference:'BAD',lines:[{sku,bin:'QUARANTINE',quantity:1}]})).code,409);
    s=await make('restock',{sku,bin,quantity:1,reason:'Inspected'});
    assert.deepEqual([s.items[0].count,s.items[0].quarantined,s.items[0].available],[22,1,21]);
    await make('putSupplier',{supplierId:'VENDOR-1',name:'Demo vendor'});
    await make('putSupplierItem',{supplierId:'VENDOR-1',sku,supplierSku:'ABC',unitsPerPack:12,centsPerPack:480,leadDays:4});
    s=await make('putPurchaseOrder',{supplierId:'VENDOR-1',orderId:'ORDER-A',lines:[{sku,packs:2,looseUnits:1}]});
    assert.equal(s.ops.purchaseOrders['ORDER-A'].lines[0].ordered,25);
    await make('openPurchaseOrder',{orderId:'ORDER-A',expectedRevision:1});
    s=await make('receivePurchaseOrder',{orderId:'ORDER-A',lines:[{sku,bin:'SHELF-A',packs:1,looseUnits:2}]});
    assert.equal(s.ops.purchaseOrders['ORDER-A'].lines[0].received,14);
    assert.equal(s.items[0].bins['SHELF-A'],14);
    assert.equal((await op('receivePurchaseOrder',{orderId:'ORDER-A',lines:[{sku,packs:1}]})).code,409);
    s=await make('serial-register',{sku:other,serial:'TEST-501'});
    assert.equal(s.ops.serials['TEST-501'].status,'available');
    s=await make('serial-transition',{serial:'TEST-501',transition:'checkout',expectedVersion:1,note:'Test bench'});
    assert.equal(s.ops.serials['TEST-501'].status,'checked_out');
    assert.equal(s.items[1].count,16);
    const cycleId=sku+'|SHELF-A';
    await make('cycle.schedule',{sku,bin:'SHELF-A',due:'2026-12-14',cadence:7});
    s=await make('cycle.start',{cycleId});assert.equal(s.ops.cycleCounts[cycleId].expected,undefined);
    s=await make('cycle.review',{cycleId,count:13});assert.equal(s.ops.cycleCounts[cycleId].expected,14);
    const token=s.ops.cycleCounts[cycleId].reviewToken;
    await event({id:randomUUID(),sku,bin:'SHELF-A',delta:1});
    await event({id:randomUUID(),sku,bin:'SHELF-A',delta:-1});
    const rejected=await op('cycle.commit',{cycleId,reviewToken:token});assert.equal(rejected.code,409);
    assert.equal((await get('/api/history')).entries.find(r=>r.id===fid).effects[0].delta,-4);
  });
  await run(async ({get})=>{
    const s=await get('/api/state');
    assert.equal(s.items[0].bins['SHELF-A'],14);
    assert.equal(s.ops.purchaseOrders['ORDER-A'].status,'open');
    assert.equal(s.ops.serials['TEST-501'].status,'checked_out');
    assert.equal(s.ops.reservations[rid].status,'fulfilled');
  });
});
