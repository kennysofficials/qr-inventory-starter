import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { makeServer } from '../server.mjs';
import { parseInventory,writeInventory } from '../csv.mjs';
import QRCode from 'qrcode';
import jsQR from 'jsqr';

test('CSV accepts BOM, CRLF and escaped commas/quotes, rejects formulas and conflicts',()=>{
  const text='\ufeffsku,name,count\r\nDemo-606,"Tax, ""small""",14\r\n';
  const items=[{sku:'DEMO-606',name:'Tax, "small"',count:14}];
  assert.deepEqual(parseInventory(text),items);
  assert.deepEqual(parseInventory(writeInventory(items)),items);
  for(const s of ['a,b,c','sku,name,count\na,"never closed,1','sku,name,count\na,=2+2,1','sku,name,count\na,Thing,-1','sku,name,count\na,Thing,0\nA,Duplicate,1']){
    assert.throws(()=>parseInventory(s));
  }
});
test('import is atomic, gives adjustable stock, and stays after restart; labels encode exact SKU',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'stock-v2-')), file=join(dir,'events.json');
  t.after(()=>rm(dir,{recursive:true,force:true}));
  async function run(fn){
    const server=await makeServer(file);
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    try{await fn('http://127.0.0.1:'+server.address().port);}
    finally{await new Promise(resolve=>server.close(resolve));}
  }
  const sku='DEMO-CABLES-404';
  await run(async url=>{
    const post=(route,body)=>fetch(url+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const csv='sku,name,count\n'+sku+',"Cable ties, small",50';
    assert.equal((await fetch(url+'/example.csv')).status,200);
    assert.equal((await fetch(url+'/qr-decoder.js')).status,200);
    assert.equal((await post('/api/import',{csv})).status,201);
    assert.equal((await post('/api/import',{csv:'sku,name,count\nDEMO-NEW,New,1\n'+sku+',Duplicate,2'})).status,409);
    assert.equal((await post('/api/events',{id:randomUUID(),sku,delta:-1})).status,201);
    assert.equal((await fetch(url+'/label/DEMO-NEW')).status,404);
    const label=await fetch(url+'/label/'+sku);
    assert.match(label.headers.get('Content-Type'),/^image\/svg\+xml/);
    const svg=await label.text();
    assert.equal(svg,await QRCode.toString(sku,{type:'svg',margin:4,errorCorrectionLevel:'M'}));
    const {modules}=QRCode.create(sku,{errorCorrectionLevel:'M'});
    const size=(modules.size+8)*5;
    const pixels=new Uint8ClampedArray(size*size*4).fill(255);
    for(let y=0;y<size;y++)for(let x=0;x<size;x++){
      const row=Math.floor(y/5)-4,col=Math.floor(x/5)-4;
      if(row>=0&&col>=0&&row<modules.size&&col<modules.size&&modules.get(row,col)){
        const pos=(y*size+x)*4;pixels[pos]=pixels[pos+1]=pixels[pos+2]=0;
      }
    }
    assert.equal(jsQR(pixels,size,size)?.data,sku);
  });
  await run(async url=>{
    const raw=await fetch(url+'/api/inventory.csv').then(r=>r.text());
    assert.deepEqual(parseInventory(raw).find(i=>i.sku===sku),{sku,name:'Cable ties, small',count:49});
  });
});
