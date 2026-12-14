const el=(tag,props={})=>Object.assign(document.createElement(tag),props);
const field=(title,control)=>{const label=el('label',{textContent:title});label.append(control);return label;};
const button=(text,fn,secondary=false)=>el('button',{type:'button',textContent:text,onclick:fn,className:secondary?'secondary':''});
const own=(o,k)=>o&&Object.hasOwn(o,k)?o[k]:0;

export function initPicking({getState,send}){
  const mount=document.getElementById('picking');
  if(!mount)return {refresh(){}};
  const get=()=>getState()||{};
  const items=()=>get().items||[];
  const reservations=()=>{
    const r=get().ops?.reservations??get().reservations??{};
    return Array.isArray(r)?r:Object.values(r);
  };
  const draft=el('div'), lists=el('div'), status=el('p',{className:'hint'});
  status.setAttribute('role','status');
  const reference=el('input',{maxLength:60,placeholder:'e.g. Order 104'});
  const rows=el('div');let busy=false,fingerprint='',draftFingerprint='',lastScan;
  const retry=new Map();
  const report=t=>{status.textContent=t;};
  const activeFor=(sku,bin)=>reservations().filter(r=>r.status==='active').flatMap(r=>r.lines).reduce((s,l)=>s+(l.sku===sku&&l.bin===bin?l.quantity:0),0);
  const describe=(sku,bin)=>{
    const i=items().find(v=>v.sku===sku);
    return Math.max(0,Number(own(i?.bins,bin))-activeFor(sku,bin));
  };
  async function act(action,body,ok){
    if(busy)return;
    const initiating=document.activeElement, canDisable=initiating?.tagName==='BUTTON';
    if(canDisable)initiating.disabled=true;
    busy=true;report('Saving…');
    const key=action+JSON.stringify(body);if(!retry.has(key))retry.set(key,body);
    try{await send(action,retry.get(key));retry.delete(key);if(ok)ok();refresh();report('Saved.');}
    catch(e){report(e?.message||'Could not save. Check the connection and try again.');}
    finally{busy=false;if(canDisable)initiating.disabled=false;}
  }
  function fill(row){
    const select=row.sku, bin=row.bin;
    const s=select.value||row.chosenSku, b=bin.value||row.chosenBin;
    select.replaceChildren(el('option',{value:'',textContent:'Choose a SKU'}));
    for(const i of items())select.append(el('option',{value:i.sku,textContent:i.sku+' · '+i.name}));
    if(s)select.value=s;
    bin.replaceChildren(el('option',{value:'',textContent:'Choose a bin'}));
    const i=items().find(v=>v.sku===select.value);
    for(const key of Object.keys(i?.bins??{}).filter(key=>key!=='QUARANTINE').sort())bin.append(el('option',{value:key,textContent:key+' · '+describe(i.sku,key)+' available'}));
    if(b&&[...bin.options].some(o=>o.value===b))bin.value=b;
    else if(bin.options.length===2)bin.selectedIndex=1;
  }
  const builders=[];
  function addRow(){
    if(builders.length>=50)return;
    const wrapper=el('fieldset'), sku=el('select'), bin=el('select'), qty=el('input',{type:'number',inputMode:'numeric',min:1,max:9999999,value:'1'});
    const row={wrapper,sku,bin,qty};
    const remove=button('Remove line',()=>{if(builders.length===1)return;builders.splice(builders.indexOf(row),1);wrapper.remove();},true);
    wrapper.append(el('legend',{textContent:'Reservation line'}),field('SKU',sku),field('Bin',bin),field('Quantity to reserve',qty),remove);
    sku.onchange=()=>fill(row);rows.append(wrapper);builders.push(row);fill(row);
  }
  const reserve=button('Reserve stock',()=>{
    if(!reference.value.trim())return report('Enter a reservation reference.');
    if(builders.some(b=>!b.sku.value||!b.bin.value||!b.qty.value||!Number.isInteger(Number(b.qty.value))||Number(b.qty.value)<1))return report('Choose a SKU, bin, and positive whole quantity on each line.');
    const body={reference:reference.value,lines:builders.map(b=>({sku:b.sku.value,bin:b.bin.value,quantity:Number(b.qty.value)}))};
    void act('reserve',body,()=>{reference.value='';rows.replaceChildren();builders.length=0;addRow();});
  });
  draft.append(el('h3',{textContent:'New reservation'}),field('Order or pick-list reference',reference),rows,button('Add reservation line',addRow,true),reserve);
  function open(r){
    const block=el('article');block.dataset.dashKey=r.id;
    block.append(el('h3',{textContent:r.reference||'Reservation'}));
    block.append(el('p',{className:'hint',textContent:(r.status==='active'?'Active • quantities are reserved until fulfilled or released.':r.status==='fulfilled'?'Fulfilled • unshipped remainder returned to available stock.':'Released • no stock departed.')}));
    if(r.status!=='active'){
      const ul=el('ul');
      for(const row of r.lines)ul.append(el('li',{textContent:row.sku+' · '+row.bin+' · '+row.quantity+' reserved / '+(row.actual??0)+' shipped / '+(row.released??row.shortage??0)+' released'}));
      block.append(ul);
      return block;
    }
    const lines=[];
    for(const row of r.lines){
      const picked=row.picked??0, section=el('fieldset');
      const scan=el('input',{type:'text',placeholder:'Scan or paste SKU/barcode',autocapitalize:'off',autocomplete:'off'});
      scan.addEventListener('focus',()=>{lastScan=scan;});
      const arm=button('Use next camera scan for this line',()=>{lastScan=scan;report('Next camera scan will fill this line. Open Scan QR above.');},true);
      const pick=el('input',{type:'number',inputMode:'numeric',min:0,max:row.quantity,value:String(picked)});
      const actual=el('input',{type:'number',inputMode:'numeric',min:0,max:picked,value:String(picked)});
      const commit=button('Save picked quantity',()=>{
        if(!scan.value.trim()||pick.value==='')return report('Scan or paste the code for this line and enter the picked quantity.');
        void act('pick',{reservationId:r.id,sku:row.sku,bin:row.bin,scan:scan.value,picked:Number(pick.value),expectedPicked:picked});
      },true);
      section.append(el('legend',{textContent:row.sku+' · '+row.bin+' ('+picked+'/'+row.quantity+' picked)'}),field('Scanned SKU or barcode',scan),arm,field('Total picked',pick),commit,field('Actual units leaving',actual));
      block.append(section);lines.push({row,actual,picked});
    }
    const reason=el('input',{maxLength:120,placeholder:'Required when releasing picked stock'});
    block.append(field('Note / release reason',reason),button('Confirm departure',()=>{
      if(lines.some(l=>l.actual.value===''||!Number.isInteger(Number(l.actual.value))||Number(l.actual.value)<0||Number(l.actual.value)>l.picked))return report('Confirm an actual quantity from zero to the picked count for every line.');
      const total=lines.reduce((n,l)=>n+Number(l.actual.value),0), remainder=lines.reduce((n,l)=>n+l.row.quantity-Number(l.actual.value),0);
      if(!total)return report('No stock is leaving. Release the reservation instead.');
      if(!window.confirm('Confirm '+total+' units leaving and release '+remainder+' unshipped reserved units?'))return;
      void act('fulfill',{reservationId:r.id,reason:reason.value,lines:lines.map(({row,actual,picked})=>({sku:row.sku,bin:row.bin,actual:Number(actual.value),expectedPicked:picked}))});
    }),button('Release reservation',()=>{
      if(!window.confirm('Release this reservation without recording a departure?'))return;
      void act('release',{reservationId:r.id,reason:reason.value});
    },true));
    return block;
  }
  function refresh(){
    const current=reservations().slice().sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
    const newDraft=JSON.stringify([items().map(i=>[i.sku,i.name,i.bins]),current.filter(r=>r.status==='active').map(r=>r.lines.map(l=>[l.sku,l.bin,l.quantity]))]);
    if(newDraft!==draftFingerprint){draftFingerprint=newDraft;builders.forEach(fill);}
    const next=JSON.stringify(current);
    if(next===fingerprint)return;
    fingerprint=next;
    const active=current.filter(r=>r.status==='active'), closed=current.filter(r=>r.status!=='active');
    lists.replaceChildren(el('h3',{textContent:'Active pick lists'}));
    if(!active.length)lists.append(el('p',{className:'hint',textContent:'No active reservations.'}));
    for(const r of active)lists.append(open(r));
    if(closed.length){
      const archive=el('details');archive.append(el('summary',{textContent:'Closed reservations ('+closed.length+')'}));
      for(const r of closed)archive.append(open(r));
      lists.append(archive);
    }
  }
  mount.addEventListener('picking:scan',e=>{
    if(lastScan?.isConnected&&typeof e.detail==='string'){
      lastScan.value=e.detail;lastScan=undefined;report('Scan captured. Check the line and save the picked quantity.');
    }
  });
  mount.append(el('h2',{textContent:'Reservations & picking'}),el('p',{className:'hint',textContent:'Online only. Reserving and picking never change on-hand stock; only a confirmed departure does.'}),status,draft,lists);
  addRow();refresh();
  return {refresh};
}
