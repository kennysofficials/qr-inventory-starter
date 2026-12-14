import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { makeServer } from '../server.mjs';

async function start(file) {
  const server=await makeServer(file);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  return {server,url:'http://127.0.0.1:'+server.address().port};
}
const close=server=>new Promise(resolve=>server.close(resolve));
const post=(url,event)=>fetch(url+'/api/events',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(event)});
test('serves the real app and offline shell; persists idempotent serial adjustments',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'stock-demo-')), file=join(dir,'events.json');
  t.after(()=>rm(dir,{recursive:true,force:true}));
  let {url,server}=await start(file);
  try{
    const page=await fetch(url+'/');assert.equal(page.status,200);assert.match(await page.text(),/Stock adjustment/);
    const worker=await fetch(url+'/sw.js');assert.equal(worker.status,200);assert.match(await worker.text(),/caches.match/);
    assert.equal((await fetch(url+'/data/events.json')).status,404);
    assert.equal((await fetch(url+'/api/state').then(r=>r.json())).items[0].count,24);
    const e={id:randomUUID(),sku:'DEMO-101',delta:1};
    const replies=await Promise.all([post(url,e),post(url,e),post(url,{id:randomUUID(),sku:'DEMO-101',delta:1})]);
    assert.deepEqual(replies.map(r=>r.status).sort(),[200,201,201]);
    assert.equal((await post(url,{...e,delta:-1})).status,409);
    assert.equal((await post(url,{...e,id:randomUUID(),sku:'OTHER'})).status,422);
    assert.equal((await fetch(url+'/api/events',{method:'POST',body:'{}'})).status,415);
    assert.equal((await fetch(url+'/api/events',{method:'POST',headers:{'Content-Type':'application/json'},body:'{'})).status,400);
  }finally{await close(server);}
  ({url,server}=await start(file));
  try{
    const s=await fetch(url+'/api/state').then(r=>r.json());assert.equal(s.items[0].count,26);assert.equal(s.ids.length,2);
    for(let i=0;i<8;i++) assert.equal((await post(url,{id:randomUUID(),sku:'DEMO-303',delta:-1})).status,201);
    assert.equal((await post(url,{id:randomUUID(),sku:'DEMO-303',delta:-1})).status,422);
    assert.equal((await fetch(url+'/api/state').then(r=>r.json())).items[2].count,0);
  }finally{await close(server);}
});

test('quantities and Undo are bounded, idempotent and audit-preserving',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'stock-undo-')),file=join(dir,'events.json');
  t.after(()=>rm(dir,{recursive:true,force:true}));
  let {url,server}=await start(file);
  const original={id:randomUUID(),sku:'DEMO-101',delta:7};
  const reversal={id:randomUUID(),undoOf:original.id,sku:'DEMO-202',delta:999};
  try{
    assert.equal((await post(url,{id:randomUUID(),sku:'DEMO-101',delta:1000})).status,422);
    assert.equal((await post(url,{id:randomUUID(),sku:'DEMO-101',delta:1.5})).status,422);
    assert.equal((await post(url,original)).status,201);
    assert.equal((await post(url,reversal)).status,201);
    assert.equal((await post(url,{id:randomUUID(),undoOf:original.id})).status,409);
    assert.equal((await post(url,{id:randomUUID(),undoOf:reversal.id})).status,422);
    assert.equal((await post(url,{id:reversal.id,undoOf:original.id})).status,200);
    const s=await fetch(url+'/api/state').then(r=>r.json());
    assert.equal(s.items[0].count,24);
    assert.deepEqual(s.undone,[original.id]);
    assert.deepEqual(s.recent.map(e=>[e.sku,e.delta,e.undoOf]),[['DEMO-101',-7,original.id],['DEMO-101',7,undefined]]);
  }finally{await close(server);}
  ({url,server}=await start(file));
  try{
    assert.equal((await post(url,{id:randomUUID(),undoOf:original.id})).status,409);
    const x={id:randomUUID(),sku:'DEMO-303',delta:8};
    assert.equal((await post(url,x)).status,201);
    assert.equal((await post(url,{id:randomUUID(),sku:x.sku,delta:-16})).status,201);
    assert.equal((await post(url,{id:randomUUID(),undoOf:x.id})).status,422);
  }finally{await close(server);}
});
