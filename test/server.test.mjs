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
