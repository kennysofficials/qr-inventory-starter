import {initDashboard} from './dashboard.js';
import {openQueue} from './queue.js';
import {initWorkflows} from './workflows.js';
import {initInsights} from './insights.js';
import {initLabels} from './labels.js';
import {createDecoder} from './barcodes.js';
import {initPicking} from './picking.js';
import {initHandling} from './handling.js';
import {initPurchasing} from './purchasing.js';
import {initPlanning} from './planning.js';
import {initSerials} from './serials.js';
import {initImportMap} from './import-map.js';
const el=id=>document.getElementById(id);
const demo=[['DEMO-101','Packing labels',24],['DEMO-202','Small cartons',16],['DEMO-303','Paper tape',8]].map(([sku,name,count])=>({sku,name,count,bins:{UNASSIGNED:count},binVersions:{UNASSIGNED:0},minimum:0,aliases:[]}));
let state={items:demo,ids:[],recent:[],undone:[]}, queue=[], syncing=false, paused=false, camera, cameraToken=0, awaitingAdjustment=false, lastCode, lastSeen=0;
let dashboard,lastSync,syncProblem=false;
const reversing=new Set();
const selected=new Set();
const HOME='UNASSIGNED';
const decode=createDecoder();
const identifiers=new WeakMap();
let refreshWorkflows,refreshInsights,historyRevision,historyRefresh;
const operationViews=[], operationWrappers=new WeakMap();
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
const deltaFor=(sku,bin)=>queue.filter(e=>e.sku===sku&&(!bin||(e.bin||HOME)===bin)&&!e.error&&!state.ids.includes(e.id)).reduce((sum,e)=>sum+e.delta,0);
const binCount=(i,bin)=>i.bins?.[bin]??(bin===HOME?i.count:0);
const getSKU=()=>el('sku').value.trim().toUpperCase();
function skuFor(raw){
  const code=String(raw).trim().toUpperCase();
  if(state.items.some(i=>i.sku===code))return code;
  return /^\d{8,14}$/.test(code)?state.aliases?.[code.padStart(14,'0')]:undefined;
}
function adjustPreview(){
  const q=Number(el('quantity').value), valid=Number.isInteger(q)&&q>=1&&q<=999;
  el('add-stock').textContent=valid?'Add '+q:'Add';
  el('remove-stock').textContent=valid?'Remove '+q:'Remove';
  const item=state.items.find(i=>i.sku===skuFor(getSKU()));
  const binSelect=el('adjust-bin'), previous=binSelect.value;
  const bins=[...new Set([HOME,...Object.keys(item?.bins??{})])];
  if([...binSelect.options].map(o=>o.value).join('|')!==bins.join('|')){
    binSelect.replaceChildren(...bins.map(bin=>{const o=document.createElement('option');o.value=bin;o.textContent=bin;return o;}));
    if(bins.includes(previous))binSelect.value=previous;
  }
  refreshWorkflows?.();
  if(!item){el('adjust-preview').textContent='Choose a SKU to see its stock count.';return;}
  const bin=binSelect.value||HOME, count=binCount(item,bin)+deltaFor(item.sku,bin);
  el('adjust-preview').textContent=item.name+' · '+count+' in '+bin
    +(valid?' · Add → '+(count+q)+' · Remove → '+(count-q>=0?count-q:'not enough stock'):'');
}
for(const id of ['quantity','sku','adjust-bin'])el(id).addEventListener('input',adjustPreview);
async function undo(event){
  if(reversing.has(event.id)||queue.some(e=>e.undoOf===event.id&&!e.error))return;
  reversing.add(event.id);render();
  try{
    await (await disk).add({id:crypto.randomUUID(),sku:event.sku,delta:-event.delta,bin:event.bin||HOME,undoOf:event.id});
    await reloadQueue(true);note('Undo saved as a new adjustment.');void sync();
  }catch{note('Could not save this undo.');}
  finally{reversing.delete(event.id);render();}
}
function render(){
  for(const id of ['stock','queue','events','alias-list']) el(id).replaceChildren();
  el('catalog').replaceChildren();
  for(const item of state.items){
    const option=document.createElement('option');option.value=item.sku;option.label=item.name;el('catalog').append(option);
    const queued=deltaFor(item.sku);
    const box=document.createElement('input');box.type='checkbox';box.className='label-select';box.checked=selected.has(item.sku);
    box.setAttribute('aria-label','Select QR label for '+item.sku);box.onchange=()=>box.checked?selected.add(item.sku):selected.delete(item.sku);
    const bins=Object.entries(item.bins||{}).filter(([b,n])=>n&&b!==HOME);
    const holds=(item.reserved||item.quarantined)?' · '+(item.available??item.count)+' available · '+(item.reserved||0)+' reserved'+(item.quarantined?' · '+item.quarantined+' quarantined':''):'';
    row('stock',item.name+' · '+item.sku+' · '+(item.count+queued)+(queued?' (pending)':'')+(bins.length?' · '+bins.map(([b,n])=>b+': '+n).join(', '):'')+holds,box);
    el('stock').lastElementChild.dataset.dashKey=item.sku;
    for(const alias of item.aliases||[])row('alias-list',alias+' → '+item.sku+' · '+item.name);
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
    if(!e.undoOf&&!undone&&e.delta!==0&&['adjust','stocktake'].includes(e.kind||'adjust')){
      b=document.createElement('button');b.textContent='Undo';b.className='secondary';
      b.setAttribute('aria-label','Undo '+signed(e.delta)+' for '+e.sku);
      b.disabled=reversing.has(e.id)||queue.some(x=>x.undoOf===e.id&&!x.error);
      b.onclick=()=>void undo(e);
    }
    row('events',e.sku+' · '+(e.undoOf?'Undo ':'')+signed(e.delta)+(undone?' · Undone':'')+' · '+new Date(e.at).toLocaleString(),b);
  }
  adjustPreview();
  paintDash();
  for(const view of operationViews)view.refresh?.();
  const version=state.ids.length+state.items.length;
  if(refreshInsights&&historyRevision!==version){historyRevision=version;clearTimeout(historyRefresh);historyRefresh=setTimeout(()=>void refreshInsights().catch(()=>{historyRevision=undefined;}),80);}
  if(!state.recent.length) row('events','No synced adjustments yet.');
}
function paintDash(refresh=false){
  dashboard?.({state,queue,lastSync:lastSync||state.dashCheckedAt,problem:syncProblem,paused,ready:!!state.dashCheckedAt||!!lastSync,refresh});
}
async function acceptState(remote){
  const at=Date.now();
  await (await disk).accept({...remote,dashCheckedAt:at});
  lastSync=at;syncProblem=false;
}
const read=async(url,options)=>{
  const r=await fetch(url,{signal:AbortSignal.timeout(6000),...options});
  return [r,await r.json()];
};
async function sendOperation(payload){
  let id=identifiers.get(payload);
  if(!id){id=crypto.randomUUID();identifiers.set(payload,id);}
  let r,body;
  try {[r,body]=await read('/api/events',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,id})});}
  catch {throw Error('Could not confirm the change. Retry the same reviewed operation when connected.');}
  if(!r.ok) {
    if(r.status===409){const [latest,remote]=await read('/api/state').catch(()=>[]);if(latest?.ok){await acceptState(remote);await reloadQueue(true);}}
    throw Error(body.error||'Inventory change was not saved.');
  }
  await acceptState(body);await reloadQueue(true);
  return body;
}
const send=(action,body)=>{
  let payload=operationWrappers.get(body);
  if(!payload){payload={kind:'operation',action,body};operationWrappers.set(body,payload);}
  return sendOperation(payload);
};
const acceptImport=async remote=>{await acceptState(remote);await reloadQueue(true);void sync();};
async function sync(){
  if(syncing||paused)return;
  syncing=true;
  try {
    const store=await disk;
    const [r,remote]=await read('/api/state');
    if(!r.ok)throw Error();
    await acceptState(remote);
    let fresh=await reloadQueue(true);
    while(!paused){
      const e=fresh.queue.find(e=>!e.error);
      if(!e)break;
      const [reply,body]=await read('/api/events',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(e.undoOf?{id:e.id,undoOf:e.undoOf}:{id:e.id,sku:e.sku,delta:e.delta,bin:e.bin,reason:e.reason})});
      if(reply.ok)await acceptState(body);
      else if([409,422].includes(reply.status))await store.reject(e.id,body.error);
      else throw Error();
      fresh=await reloadQueue(true);
    }
    note(paused?'Sync paused.':fresh.queue.some(e=>e.error)?'Review the rejected adjustments below.':'Up to date.');
  } catch {syncProblem=true;note('Sync unavailable. Check your connection and browser storage.');}
  finally {syncing=false;paintDash();}
}
el('adjust').addEventListener('submit',async event=>{
  event.preventDefault();
  const sku=skuFor(getSKU()),q=Number(el('quantity').value),delta=q*Number(event.submitter?.value||1),bin=el('adjust-bin').value||HOME,reason=el('adjust-reason').value.trim();
  if(!Number.isInteger(q)||q<1||q>999){note('Enter a quantity from 1 to 999.');return;}
  if(!state.items.some(i=>i.sku===sku)){note('Choose a SKU in the inventory.');return;}
  try{await (await disk).add({id:crypto.randomUUID(),sku,delta,bin,reason}); await reloadQueue(true);
    if(camera&&awaitingAdjustment){awaitingAdjustment=false;el('sku').value='';el('quantity').value='1';el('adjust-reason').value='';adjustPreview();}
    note('Adjustment saved to the local queue.');void sync();}
  catch{note('Could not save this adjustment in the browser.');}
});
el('sync').onclick=()=>{if(paused) note('Resume sync first.'); else void sync();};
el('hold').onclick=()=>{paused=!paused;el('hold').textContent=paused?'Resume sync':'Pause sync';el('hold').setAttribute('aria-pressed',String(paused));if(paused)note('Sync paused.');else void sync();paintDash();};
window.addEventListener('online',()=>{historyRevision=undefined;paintDash(true);void sync();});
window.addEventListener('offline',()=>paintDash());
function stopCamera(){++cameraToken;camera?.getTracks().forEach(t=>t.stop());camera=undefined;awaitingAdjustment=false;lastCode=undefined;lastSeen=0;el('camera').srcObject=null;el('camera').hidden=true;el('scan').textContent='Scan QR';}
function fillScan(value){
  el('picking')?.dispatchEvent(new CustomEvent('picking:scan',{detail:String(value),bubbles:true}));
  const sku=skuFor(value);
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
    const result=await decode(img,img.naturalWidth,img.naturalHeight,1400);
    if(result)fillScan(result);else note('No QR code found. Try a closer photo or enter the SKU.');
  }catch{note('Could not read that photo. Try a JPEG or PNG.');}
  finally{URL.revokeObjectURL(url);el('scan-photo').value='';}
};
el('scan').onclick=async()=>{
  if(camera){stopCamera();return;}
  if(!navigator.mediaDevices?.getUserMedia){note('Live scanning needs HTTPS or localhost and camera access. Try a photo or type the SKU.');return;}
  const token=++cameraToken;
  try{
    const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
    if(token!==cameraToken){stream.getTracks().forEach(t=>t.stop());return;}
    camera=stream;
    const video=el('camera');video.srcObject=camera;video.hidden=false;el('scan').textContent='Stop camera';await video.play();
    const sample=async()=>{
      if(token!==cameraToken)return;
      try{
        const code=video.videoWidth&&video.readyState>=2&&await decode(video,video.videoWidth,video.videoHeight,960);
        if(token!==cameraToken)return;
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
let aliasDraft;
el('alias-form').addEventListener('submit',async e=>{
  e.preventDefault();
  const payload={kind:'alias',sku:el('alias-sku').value.trim().toUpperCase(),barcode:el('alias-code').value.trim(),remove:e.submitter?.value==='remove'};
  const key=JSON.stringify(payload);if(aliasDraft?.key!==key)aliasDraft={key,payload};
  const b=e.submitter;if(b)b.disabled=true;
  try{await sendOperation(aliasDraft.payload);el('alias-status').textContent=payload.remove?'Barcode link removed.':'Barcode linked.';el('alias-code').value='';aliasDraft=undefined;}
  catch(err){el('alias-status').textContent=err.message;}
  finally{if(b)b.disabled=false;}
});
refreshWorkflows=initWorkflows({getState:()=>state,send:sendOperation,getSKU:()=>skuFor(getSKU())||''}).refresh;
refreshInsights=initInsights({read,getState:()=>state,configure:sendOperation});
initLabels({selected,getItems:()=>state.items});
const operationUI={getState:()=>state,send,read};
for(const init of [initPicking,initHandling,initPurchasing,initPlanning,initSerials])operationViews.push(init(operationUI));
const importView=initImportMap({getState:()=>state,read,onSuccess:acceptImport});
el('open-import').onclick=()=>{el('import-map').closest('details').open=true;};
if(importView)operationViews.push(importView);
function goFromDashboard(section,key){
  const host=section==='scan'?el('scan'):section==='receiving'?document.querySelector('[data-dash-target="receiving"]'):el(section);
  if(!host)return;
  for(let parent=host;parent;parent=parent.parentElement)if(parent.localName==='details')parent.open=true;
  const target=(key&&[...host.querySelectorAll('[data-dash-key]')].find(node=>node.dataset.dashKey===key))||host;
  if(section==='handling'&&key){
    const select=host.querySelector('[data-dash-target="quarantine-sku"]');
    const operation=host.querySelector('[data-dash-target="quarantine-op"]');
    if(select&&operation&&!select.value){operation.value='restock';operation.dispatchEvent(new Event('input',{bubbles:true}));select.value=key;select.dispatchEvent(new Event('input',{bubbles:true}));}
  }
  const focus=target.localName==='details'?target.querySelector('summary'):target;
  if(focus){if(!focus.matches('button,summary,input,select,a'))focus.tabIndex=-1;focus.focus({preventScroll:true});}
  target.scrollIntoView({block:'start'});
  if(section==='scan')host.click();
}
dashboard=initDashboard({go:goFromDashboard,read});
window.addEventListener('pagehide',stopCamera);
navigator.serviceWorker?.register('/sw.js').catch(()=>{});
render(); void reloadQueue().then(sync,()=>note('Browser storage is unavailable. Adjustments cannot be saved here.'));
