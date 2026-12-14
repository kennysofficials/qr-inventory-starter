import {openQueue} from './queue.js';
const el=id=>document.getElementById(id);
const demo=[['DEMO-101','Packing labels',24],['DEMO-202','Small cartons',16],['DEMO-303','Paper tape',8]].map(([sku,name,count])=>({sku,name,count}));
let state={items:demo,ids:[],recent:[],undone:[]}, queue=[], syncing=false, paused=false, camera, cameraToken=0, awaitingAdjustment=false, lastCode, lastSeen=0;
const reversing=new Set();
const selected=new Set();
const note=t=>el('status').textContent=t;
const disk=openQueue(state);
const channel=typeof BroadcastChannel==='function'?new BroadcastChannel('qr-inventory-starter-changes'):null;
let requested=0;
async function reloadQueue(notify=false){
  const gen=++requested;
  const fresh=await (await disk).snapshot();
  if(gen===requested){({state,queue}=fresh);render();}
  if(notify)channel?.postMessage('changed');
  return fresh;
}
if(channel)channel.onmessage=()=>void reloadQueue().catch(()=>{});
window.addEventListener('focus',()=>void reloadQueue().catch(()=>{}));
function row(parent,label,control){
  const li=document.createElement('li'), span=document.createElement('span');
  span.textContent=label; li.append(span);
  if(control) li.append(control);
  el(parent).append(li);
}
async function removeRejected(id){
  try{await (await disk).remove(id);await reloadQueue(true);void sync();}
  catch{note('Storage is unavailable. The adjustment was not cleared.');}
}
const signed=n=>n>0?'+'+n:'−'+Math.abs(n);
const deltaFor=sku=>queue.filter(e=>e.sku===sku&&!e.error&&!state.ids.includes(e.id)).reduce((sum,e)=>sum+e.delta,0);
function adjustPreview(){
  const q=Number(el('quantity').value), valid=Number.isInteger(q)&&q>=1&&q<=999;
  el('add-stock').textContent=valid?'Add '+q:'Add';
  el('remove-stock').textContent=valid?'Remove '+q:'Remove';
  const item=state.items.find(i=>i.sku===el('sku').value.trim().toUpperCase());
  if(!item){el('adjust-preview').textContent='Choose a SKU to see its stock count.';return;}
  const count=item.count+deltaFor(item.sku);
  el('adjust-preview').textContent=item.name+' · '+count+' in stock'
    +(valid?' · Add → '+(count+q)+' · Remove → '+(count-q>=0?count-q:'not enough stock'):'');
}
for(const id of ['quantity','sku'])el(id).addEventListener('input',adjustPreview);
async function undo(event){
  if(reversing.has(event.id)||queue.some(e=>e.undoOf===event.id&&!e.error))return;
  reversing.add(event.id);render();
  try{
    await (await disk).add({id:crypto.randomUUID(),sku:event.sku,delta:-event.delta,undoOf:event.id});
    await reloadQueue(true);note('Undo saved as a new adjustment.');void sync();
  }catch{note('Could not save this undo.');}
  finally{reversing.delete(event.id);render();}
}
function render(){
  for(const id of ['stock','queue','events']) el(id).replaceChildren();
  el('catalog').replaceChildren();
  for(const item of state.items){
    const option=document.createElement('option');option.value=item.sku;option.label=item.name;el('catalog').append(option);
    const queued=deltaFor(item.sku);
    const box=document.createElement('input');box.type='checkbox';box.className='label-select';box.checked=selected.has(item.sku);
    box.setAttribute('aria-label','Select QR label for '+item.sku);box.onchange=()=>box.checked?selected.add(item.sku):selected.delete(item.sku);
    row('stock',item.name+' · '+item.sku+' · '+(item.count+queued)+(queued?' (pending)':''),box);
  }
  el('pending').textContent='('+queue.length+')';
  for(const e of queue){
    let b;
    if(e.error){b=document.createElement('button');b.textContent='Dismiss';b.className='secondary';b.onclick=()=>removeRejected(e.id);}
    row('queue',e.sku+' · '+(e.undoOf?'Undo ':'')+signed(e.delta)+(e.error?' · '+e.error:' · waiting'),b);
  }
  if(!queue.length) row('queue','No pending adjustments.');
  for(const e of state.recent){
    const undone=(state.undone||[]).includes(e.id);
    let b;
    if(!e.undoOf&&!undone){
      b=document.createElement('button');b.textContent='Undo';b.className='secondary';
      b.setAttribute('aria-label','Undo '+signed(e.delta)+' for '+e.sku);
      b.disabled=reversing.has(e.id)||queue.some(x=>x.undoOf===e.id&&!x.error);
      b.onclick=()=>void undo(e);
    }
    row('events',e.sku+' · '+(e.undoOf?'Undo ':'')+signed(e.delta)+(undone?' · Undone':'')+' · '+new Date(e.at).toLocaleString(),b);
  }
  adjustPreview();
  if(!state.recent.length) row('events','No synced adjustments yet.');
}
const read=async(url,options)=>{
  const r=await fetch(url,{signal:AbortSignal.timeout(6000),...options});
  return [r,await r.json()];
};
async function sync(){
  if(syncing||paused)return;
  syncing=true;
  try {
    const store=await disk;
    const [r,remote]=await read('/api/state');
    if(!r.ok)throw Error();
    await store.accept(remote);
    let fresh=await reloadQueue(true);
    while(!paused){
      const e=fresh.queue.find(e=>!e.error);
      if(!e)break;
      const [reply,body]=await read('/api/events',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(e.undoOf?{id:e.id,undoOf:e.undoOf}:{id:e.id,sku:e.sku,delta:e.delta})});
      if(reply.ok)await store.accept(body);
      else if([409,422].includes(reply.status))await store.reject(e.id,body.error);
      else throw Error();
      fresh=await reloadQueue(true);
    }
    note(paused?'Sync paused.':fresh.queue.some(e=>e.error)?'Review the rejected adjustments below.':'Up to date.');
  } catch {note('Sync unavailable. Check your connection and browser storage.');}
  finally {syncing=false;}
}
el('adjust').addEventListener('submit',async event=>{
  event.preventDefault();
  const sku=el('sku').value.trim().toUpperCase(),q=Number(el('quantity').value),delta=q*Number(event.submitter?.value||1);
  if(!Number.isInteger(q)||q<1||q>999){note('Enter a quantity from 1 to 999.');return;}
  if(!state.items.some(i=>i.sku===sku)){note('Choose a SKU in the inventory.');return;}
  try{await (await disk).add({id:crypto.randomUUID(),sku,delta}); await reloadQueue(true);
    if(camera&&awaitingAdjustment){awaitingAdjustment=false;el('sku').value='';el('quantity').value='1';adjustPreview();}
    note('Adjustment saved to the local queue.');void sync();}
  catch{note('Could not save this adjustment in the browser.');}
});
el('sync').onclick=()=>{if(paused) note('Resume sync first.'); else void sync();};
el('hold').onclick=()=>{paused=!paused;el('hold').textContent=paused?'Resume sync':'Pause sync';el('hold').setAttribute('aria-pressed',String(paused));if(paused)note('Sync paused.');else void sync();};
window.addEventListener('online',sync);
function stopCamera(){++cameraToken;camera?.getTracks().forEach(t=>t.stop());camera=undefined;awaitingAdjustment=false;lastCode=undefined;lastSeen=0;el('camera').srcObject=null;el('camera').hidden=true;el('scan').textContent='Scan QR';}
function decode(image,w,h,limit){
  if(typeof window.jsQR!=='function') throw Error('Decoder not loaded.');
  const scale=Math.min(1,limit/Math.max(w,h)), c=document.createElement('canvas');
  c.width=Math.max(1,Math.round(w*scale)); c.height=Math.max(1,Math.round(h*scale));
  const ctx=c.getContext('2d',{willReadFrequently:true}); ctx.drawImage(image,0,0,c.width,c.height);
  return window.jsQR(ctx.getImageData(0,0,c.width,c.height).data,c.width,c.height)?.data;
}
function fillScan(value){
  const sku=value.trim().toUpperCase();
  if(!state.items.some(i=>i.sku===sku)){note('That QR code does not match an inventory SKU.');return false;}
  el('sku').value=sku;adjustPreview();note('SKU scanned. Choose a quantity, then Add or Remove.');return true;
}
el('scan-photo').onchange=async()=>{
  const file=el('scan-photo').files[0]; if(!file)return;
  if(file.size>15*1024*1024){note('Use a photo under 15 MB.');el('scan-photo').value='';return;}
  stopCamera();
  const url=URL.createObjectURL(file);
  try{
    const img=new Image();
    await new Promise((ok,fail)=>{img.onload=ok;img.onerror=fail;img.src=url;});
    const result=decode(img,img.naturalWidth,img.naturalHeight,1400);
    if(result)fillScan(result);else note('No QR code found. Try a closer photo or enter the SKU.');
  }catch{note('Could not read that photo. Try a JPEG or PNG.');}
  finally{URL.revokeObjectURL(url);el('scan-photo').value='';}
};
el('scan').onclick=async()=>{
  if(camera){stopCamera();return;}
  if(typeof window.jsQR!=='function'||!navigator.mediaDevices?.getUserMedia){note('Live scanning needs HTTPS or localhost and camera access. Try a photo or type the SKU.');return;}
  const token=++cameraToken;
  try{
    const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
    if(token!==cameraToken){stream.getTracks().forEach(t=>t.stop());return;}
    camera=stream;
    const video=el('camera');video.srcObject=camera;video.hidden=false;el('scan').textContent='Stop camera';await video.play();
    const sample=()=>{
      if(token!==cameraToken)return;
      try{
        const code=video.videoWidth&&video.readyState>=2&&decode(video,video.videoWidth,video.videoHeight,720);
        const now=Date.now();
        if(code){
          const same=code===lastCode&&now-lastSeen<850;
          lastCode=code; lastSeen=now;
          if(!awaitingAdjustment&&!same){
            if(!el('continuous').checked){stopCamera();fillScan(code);return;}
            awaitingAdjustment=fillScan(code);
          }
        }
        setTimeout(sample,210);
      }catch{if(token===cameraToken){stopCamera();note('Unable to decode QR here. Try a photo or type the SKU.');}}
    };sample();
  }catch{if(token===cameraToken){stopCamera();note('Camera unavailable. Try a photo or type the SKU.');}}
};
el('import-form').addEventListener('submit',async e=>{
  e.preventDefault();const file=el('csv-file').files[0];
  const report=t=>el('catalog-status').textContent=t;
  if(!file)return;
  if(file.size>110*1024){report('Choose a CSV under 110 KB.');return;}
  const button=e.submitter; if(button)button.disabled=true;
  try{
    const [r,body]=await read('/api/import',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({csv:await file.text()})});
    if(!r.ok){report(body.error||'Import failed.');return;}
    report('Added '+body.added+' SKU'+(body.added===1?'':'s')+'.');el('csv-file').value='';
    await (await disk).accept(body.state);await reloadQueue(true);void sync();
  }catch{report('Import unavailable. CSV import requires the running server.');}
  finally{if(button)button.disabled=false;}
});
el('print').onclick=async()=>{
  const report=t=>el('print-status').textContent=t;
  const items=state.items.filter(i=>selected.has(i.sku));
  if(!items.length||items.length>60){report('Select 1–60 SKUs first.');return;}
  const sheet=el('print-sheet');sheet.replaceChildren();
  try{
    await Promise.all(items.map(i=>{
      const figure=document.createElement('figure'), image=document.createElement('img'), label=document.createElement('figcaption');
      image.alt='QR code for '+i.sku;label.textContent=i.sku+' · '+i.name;
      figure.append(image,label);sheet.append(figure);
      return new Promise((ok,fail)=>{image.onload=ok;image.onerror=fail;image.src='/label/'+encodeURIComponent(i.sku);});
    }));
    report('Opening your print dialog.');window.print();
  }catch{report('Could not load labels. Check that the local server is running.');}
};
window.addEventListener('pagehide',stopCamera);
navigator.serviceWorker?.register('/sw.js').catch(()=>{});
render(); void reloadQueue().then(sync,()=>note('Browser storage is unavailable. Adjustments cannot be saved here.'));
