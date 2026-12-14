import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { makeServer } from '../server.mjs';

test('bins, guarded stocktake, atomic receiving, reorder settings and aliases survive restart',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'stock-v04-')),file=join(dir,'events.json');
  t.after(()=>rm(dir,{recursive:true,force:true}));
  async function run(fn){
    const server=await makeServer(file);
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    try{await fn('http://127.0.0.1:'+server.address().port);}
    finally{await new Promise(resolve=>server.close(resolve));}
  }
  const sku='DEMO-101', other='DEMO-202';
  const transfer={id:randomUUID(),kind:'transfer',sku,fromBin:'unassigned',toBin:'a-01',quantity:6};
  const adjustment={id:randomUUID(),sku,bin:'A-01',delta:1,reason:'Opened carton'};
  const stocktake={id:randomUUID(),kind:'stocktake',sku,bin:'A-01',count:4,expectedCount:7,expectedVersion:2,reason:'Physical count'};
  const receive={id:randomUUID(),kind:'receive',reference:'DEMO-SH-11',lines:[{sku,bin:'A-02',expected:10,received:8},{sku:other,bin:'A-02',expected:2,received:3}]};
  const minimum={id:randomUUID(),kind:'minimum',sku,minimum:30};
  const alias={id:randomUUID(),kind:'alias',sku,barcode:'036000291452'};
  await run(async url=>{
    const post=payload=>fetch(url+'/api/events',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
    for(const asset of ['workflows.js','barcodes.js','labels.js','labels.css','insights.js','insights.css'])assert.equal((await fetch(url+'/'+asset)).status,200);
    let r=await post(transfer);assert.equal(r.status,201);let s=await r.json();assert.equal(s.items[0].count,24);assert.equal(s.items[0].bins['A-01'],6);
    assert.equal((await post({...transfer,id:randomUUID(),quantity:99})).status,422);
    assert.equal((await post(adjustment)).status,201);
    assert.equal((await post({id:randomUUID(),sku,bin:'A-01',delta:-1})).status,201);
    assert.equal((await post({...stocktake,expectedCount:6,expectedVersion:1})).status,409);
    r=await post({...stocktake,expectedCount:6,expectedVersion:3});assert.equal(r.status,201);s=await r.json();assert.equal(s.items[0].count,22);
    assert.equal((await post({...receive,lines:[...receive.lines,{sku:'UNKNOWN',bin:'A-02',expected:1,received:1}]})).status,422);
    s=await fetch(url+'/api/state').then(r=>r.json());assert.equal(s.items[0].bins['A-02'],undefined);
    assert.equal((await post(receive)).status,201);assert.equal((await post(receive)).status,200);
    assert.equal((await post(minimum)).status,201);
    assert.equal((await post(alias)).status,201);
    assert.equal((await post({...alias,id:randomUUID(),sku:other,barcode:'0036000291452'})).status,409);
    assert.equal((await post({...alias,id:randomUUID(),barcode:'036000291453'})).status,422);
  });
  await run(async url=>{
    const s=await fetch(url+'/api/state').then(r=>r.json());
    const i=s.items.find(x=>x.sku===sku),j=s.items.find(x=>x.sku===other);
    assert.deepEqual(i.bins,{UNASSIGNED:18,'A-01':4,'A-02':8});
    assert.equal(i.count,30);assert.equal(i.minimum,30);assert.equal(j.count,19);
    assert.equal(s.aliases['00036000291452'],sku);
    assert.deepEqual(i.aliases,['036000291452']);
    const {entries}=await fetch(url+'/api/history').then(r=>r.json());
    assert.equal(entries.length,7);
    assert.equal(entries.find(e=>e.id===adjustment.id).reason,'Opened carton');
    assert.deepEqual(entries.find(e=>e.id===receive.id).lines.map(x=>x.received-x.expected),[-2,1]);
    assert.ok(!entries.some(e=>'request' in e));
  });
});
