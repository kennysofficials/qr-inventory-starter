import http from 'node:http';
import QRCode from 'qrcode';
import { createRequire } from 'node:module';
import { identifyAvailability, checkOperation, checkStockProjection } from './operations.mjs';
import { materialize, checkInventoryEvent, normalizeBarcode } from './inventory.mjs';
import { parseInventory, writeInventory, skuPattern } from './csv.mjs';
const require=createRequire(import.meta.url);
const decoderPath=require.resolve('jsqr');
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const seed = Object.freeze({ 'DEMO-101': ['Packing labels', 24], 'DEMO-202': ['Small cartons', 16], 'DEMO-303': ['Paper tape', 8] });
const seedItems=Object.entries(seed).map(([sku,[name,count]])=>({sku,name,count}));
const modules=['workflows.js','insights.js','labels.js','barcodes.js','picking.js','handling.js','purchasing.js','planning.js','serials.js','import-map.js','dashboard.js'];
const sheets=['insights.css','labels.css','operations.css','dashboard.css'];
const assets = new Map([
  ...modules.map(name=>['/'+name,[name,'text/javascript']]),
  ...sheets.map(name=>['/'+name,[name,'text/css']]),
  ['/', ['index.html', 'text/html']], ['/style.css', ['style.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']], ['/queue.js', ['queue.js', 'text/javascript']], ['/sw.js', ['sw.js', 'text/javascript']], ['/example.csv', ['example.csv', 'text/csv']]
]);

const canonical = value => JSON.stringify(value,(_key,v)=>v&&typeof v==='object'&&!Array.isArray(v)
  ? Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))) : v);
export async function makeServer(dataFile) {
  let journal = [], imported=[];
  try {
    const data=JSON.parse(await readFile(dataFile, 'utf8'));
    journal=Array.isArray(data)?data:data.journal;
    imported=Array.isArray(data)?[]:data.imported;
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  let tail = Promise.resolve();
  function model(){return identifyAvailability(materialize(seedItems,imported,journal));}
  function ledger() {
    const m=model();
    const history=journal.filter(e=>typeof e.delta==='number'&&!['transfer','minimum','alias'].includes(e.kind));
    return {...m,ids:journal.map(e=>e.id),undone:journal.filter(e=>e.undoOf).map(e=>e.undoOf),recent:history.slice(-15).reverse()};
  }
  async function save(nextJournal,nextImported){
    await mkdir(dirname(dataFile),{recursive:true});
    await writeFile(dataFile+'.tmp',JSON.stringify({journal:nextJournal,imported:nextImported}),{mode:0o600});
    await rename(dataFile+'.tmp',dataFile);
  }
  async function addItems(csv){
    let rows;try{rows=parseInventory(csv);}catch(e){return [422,{error:e.message}];}
    const current=model(), existing=new Set(current.items.map(i=>i.sku));
    const duplicate=rows.find(i=>existing.has(i.sku));
    if(duplicate)return [409,{error:'SKU already exists: '+duplicate.sku+'. No items imported.'}];
    const conflicting=rows.find(i=>current.aliases[normalizeBarcode(i.sku)]);
    if(conflicting)return [409,{error:'SKU conflicts with a supplier barcode: '+conflicting.sku+'. No items imported.'}];
    if(existing.size+rows.length>2000)return [422,{error:'This starter supports at most 2,000 SKUs.'}];
    const next=[...imported,...rows];await save(journal,next);imported=next;
    return [201,{added:rows.length,state:ledger()}];
  }
  function operation(e,current){
    if(typeof e.id!=='string'||!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(e.id))return {status:422,error:'Invalid operation ID.'};
    if(!e.body||typeof e.body!=='object'||Array.isArray(e.body))return {status:422,error:'Operation details are required.'};
    const request={action:e.action,body:e.body};
    const before=journal.find(x=>x.id===e.id);
    if(before)return before.kind==='operation'&&canonical(before.request)===canonical(request)?{status:200}:{status:409,error:'This event ID belongs to another operation.'};
    const result=checkOperation(e.action,e.body&&{...e.body,id:e.id},current,journal);
    if(result.error)return result;
    return {status:201,event:{...result.op,id:e.id,kind:'operation',action:e.action,request}};
  }
  async function add(e) {
    const current=model();
    const verdict=e?.kind==='operation'?operation(e,current):checkInventoryEvent(e,current,journal);
    if(verdict.error)return [verdict.status,{error:verdict.error}];
    if(!verdict.event)return [200,ledger()];
    const conflict=checkStockProjection(verdict.event,current);
    if(conflict)return [409,{error:conflict}];
    const saved={...verdict.event,at:new Date().toISOString()};
    const next=[...journal,saved];
    await save(next,imported);
    journal=next;
    return [201,ledger()];
  }
  return http.createServer(async (req,res)=>{
    const send=(status,body,type='application/json')=>{
      res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
      'Content-Security-Policy':"default-src 'self'; img-src 'self' blob:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"});
      res.end(type==='application/json'?JSON.stringify(body):body);
    };
    try {
      if (req.url==='/api/state' && req.method==='GET') return send(200,ledger());
      if(req.method==='GET' && req.url==='/api/history'){
        const entries=journal.slice().reverse().map(({request,writes,...event})=>event);
        return send(200,{entries});
      }
      if(req.method==='GET' && req.url==='/qr-decoder.js') return send(200,await readFile(decoderPath),'text/javascript');
      if(req.method==='GET' && req.url==='/api/inventory.csv'){
        res.setHeader('Content-Disposition','attachment; filename=inventory.csv');
        return send(200,writeInventory(ledger().items),'text/csv');
      }
      if(req.method==='GET' && req.url?.startsWith('/label/')){
        const sku=req.url.slice(7);
        if(!skuPattern.test(sku)||!ledger().items.some(i=>i.sku===sku))return send(404,{error:'Unknown SKU.'});
        return send(200,await QRCode.toString(sku,{type:'svg',margin:4,errorCorrectionLevel:'M'}),'image/svg+xml');
      }
      if (['/api/events','/api/import'].includes(req.url) && req.method==='POST') {
        if (req.headers['sec-fetch-site']==='cross-site' || !/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')) return send(415,{error:'Expected same-site JSON.'});
        let body='';
        for await (const chunk of req) {
          body+=chunk;
          if (Buffer.byteLength(body)>(req.url==='/api/import'?128*1024:64*1024)) return send(413,{error:'Request too large.'});
        }
        let event;
        try {event=JSON.parse(body);} catch {return send(400,{error:'Invalid JSON.'});}
        const task=tail.then(()=>req.url==='/api/import'?addItems(event?.csv):add(event));
        tail=task.catch(()=>{});
        return send(...await task);
      }
      const asset=assets.get(req.url);
      if (req.method==='GET' && asset) return send(200,await readFile(new URL('./public/'+asset[0],import.meta.url)),asset[1]);
      return send(404,{error:'Not found.'});
    } catch {return send(500,{error:'Unable to complete that request.'});}
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url)===resolve(process.argv[1])) {
  const port=Number(process.env.PORT||3000);
  (await makeServer(resolve('data/events.json'))).listen(port,'127.0.0.1',()=>console.log('QR Inventory Starter: http://localhost:'+port));
}
