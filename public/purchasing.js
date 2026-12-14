const maxStock = 9_999_999;
const currency = new Intl.NumberFormat(undefined,{style:'currency',currency:'EUR'});
const money = cents => {
  const total=BigInt(cents);
  const fraction=(total%100n).toString().padStart(2,'0');
  return currency.formatToParts(total/100n).map(p=>p.type==='fraction'?fraction:p.value).join('');
};
const values = record => Object.values(record ?? {});
const binOptions = state => [...new Set(['UNASSIGNED',...state.items.flatMap(i=>Object.keys(i.bins??{}))])].sort();
export function eurosToCents(v) {
  if (!/^\d{1,7}(?:[.,]\d{1,2})?$/.test(v)) return null;
  const [whole,cents='']=v.split(/[.,]/);
  const number=Number(whole)*100+Number(cents.padEnd(2,'0'));
  return number<=100_000_000?number:null;
}
export function previewUnits(packs,loose,size) {
  if (![packs,loose,size].every(Number.isSafeInteger)||packs<0||loose<0||size<1) return null;
  const total=packs*size+loose;
  return total>=0&&total<=maxStock?total:null;
}
export function initPurchasing({getState,send}) {
  const root=document.getElementById('purchasing');
  if (!root) return {refresh(){}};
  const e=(tag,t,attrs={})=>{
    const n=document.createElement(tag); if (t!=null) n.textContent=t;
    for(const [k,v] of Object.entries(attrs)) n.setAttribute(k,v);
    return n;
  };
  const button=(label,type='button',secondary=false)=>e('button',label,{type,...(secondary?{class:'secondary'}:{})});
  const label=(title,field)=>{
    const l=e('label',title);
    l.append(field); return l;
  };
  const input=(required=true,attrs={})=>e('input',null,{autocomplete:'off',...(required?{required:''}:{}),...attrs});
  const number=(max=maxStock,min=0)=>input(true,{type:'number',inputmode:'numeric',min,max,step:'1',value:String(min)});
  const select=()=>e('select',null,{required:''});
  const dom=(getState()?.ops ?? getState()?.operations ?? getState() ?? {});
  let ops=dom, itemOptions=[], supplierOptions=[], bins=['UNASSIGNED'], editing=null, ordersSignature='';
  const status=e('p','',{role:'status','aria-live':'polite'});
  const binList=e('datalist',null,{id:'purchasing-bins'});
  const binField=()=>input(false,{list:binList.id,value:'UNASSIGNED',maxlength:'24'});
  const destination=field=>field.value.trim().toUpperCase()||'UNASSIGNED';
  const supplierList=e('ul'); const orderList=e('div');
  const skuOptionsFor=id=>values(ops.supplierItems).filter(m=>m.supplierId===id)
    .map(m=>[m.sku,itemOptions.find(([s])=>s===m.sku)?.[1]??m.sku]);
  const mapping=(id,sku)=>values(ops.supplierItems).find(m=>m.supplierId===id&&m.sku===sku);
  const supplierEl=e('section');
  const orderEl=e('section');
  const immediateEl=e('section');
  root.append(e('h2','Purchasing and pack sizes'),e('p','Orders stay in this app. Opening an order does not contact a supplier.',{class:'hint'}),
    status,binList,supplierEl,orderEl,immediateEl);

  function options(target,list,prompt) {
    const current=target.value;
    target.replaceChildren(e('option',prompt,{value:''}),...list.map(([val,caption])=>e('option',caption,{value:val})));
    if (list.some(([val])=>val===current)) target.value=current;
  }
  function report(t){status.textContent=t;}
  // The host gives the same object identity the same operation ID. Keep that
  // identity if a response was uncertain and the user retries the same form.
  const retries = new WeakMap();
  async function save(form, action, body) {
    const key=JSON.stringify([action,body]);
    const prior=retries.get(form);
    const stable=prior?.key===key?prior.body:body;
    retries.set(form,{key,body:stable});
    const result=await send(action,stable);
    retries.delete(form);
    return result;
  }
  function submit(form,work) {
    form.addEventListener('submit',async ev=>{
      ev.preventDefault(); const b=ev.submitter??form.querySelector('button[type="submit"]');
      if (b?.disabled) return;
      if (b) b.disabled=true;
      report('');
      try { await work();refresh(); }
      catch (err) { report(err?.message||'Purchasing change could not be saved.'); }
      finally {if (b) b.disabled=false;}
    });
  }
  function preview(node,a,b,size) {
    const n=previewUnits(a.valueAsNumber,b.valueAsNumber,size);
    node.textContent=n===null ? 'Choose a configured item and enter whole quantities.' : n.toLocaleString()+' inventory units ('+size+' per pack)';
  }
  const sf=e('form'), id=input(true,{maxlength:'48',placeholder:'e.g. NORTH-TRADE'}), name=input(true,{maxlength:'100'});
  sf.append(label('Supplier code',id),label('Supplier name',name),button('Save supplier','submit'));
  submit(sf,async()=>{
    await save(sf,'putSupplier',{supplierId:id.value,name:name.value});
    sf.reset(); report('Supplier saved.');
  });

  const mf=e('form'), ms=select(), mk=select(), msSku=input(true,{maxlength:'100'}), msize=number(maxStock,1), mc=input(true,{inputmode:'decimal',placeholder:'e.g. 12.50'}), md=number(3650);
  mf.append(label('Supplier',ms),label('Inventory SKU',mk),label('Supplier’s SKU',msSku),label('Units per pack',msize),
    label('EUR price per pack',mc),label('Lead time in days',md),button('Save supplier item','submit'));
  const loadMapping=()=>{
    const m=mapping(ms.value,mk.value);
    msSku.value=m?.supplierSku??'';
    msize.value=m?.unitsPerPack??1;
    mc.value=m?(m.centsPerPack/100).toFixed(2):'';
    md.value=m?.leadDays??0;
  };
  ms.addEventListener('change',loadMapping);mk.addEventListener('change',loadMapping);
  submit(mf,async()=>{
    const cents=eurosToCents(mc.value.trim());
    if (cents===null) throw new Error('Enter a nonnegative EUR amount with up to two decimals.');
    await save(mf,'putSupplierItem',{supplierId:ms.value,sku:mk.value,supplierSku:msSku.value,unitsPerPack:msize.valueAsNumber,centsPerPack:cents,leadDays:md.valueAsNumber});
    report('Supplier item saved. Existing order snapshots were kept.');
  });
  const supplierEditor=e('details');supplierEditor.append(e('summary','Add or edit a supplier'),sf);
  const mappingEditor=e('details');mappingEditor.append(e('summary','Set supplier SKU, price, pack size and lead time'),mf);
  supplierEl.append(e('h3','Suppliers'),supplierEditor,mappingEditor,supplierList);

  const po=e('form'), poId=input(true,{maxlength:'48',placeholder:'e.g. PO-1042'}), ps=select(), rows=e('div');
  const orderDetails=e('details'), orderHeadline=e('summary','Draft purchase order');
  orderDetails.append(orderHeadline,po);
  const clear=button('New draft',undefined,true);
  const add=button('Add order line',undefined,true);
  const lines=[];
  function makeLine(data){
    const row=e('fieldset'), sku=select(), packs=number(), loose=number(), hint=e('p','',{class:'hint','aria-live':'polite'});
    const remove=button('Remove line','button',true);
    row.append(e('legend','Purchase order line'),label('Inventory SKU',sku),label('Packs',packs),label('Loose units',loose),hint,remove);
    rows.append(row);
    const line={row,sku,packs,loose,hint}; lines.push(line);
    options(sku,skuOptionsFor(ps.value),'Choose a supplier item first');
    if(data){sku.value=data.sku; packs.value=data.packs; loose.value=data.looseUnits;}
    for(const v of [sku,packs,loose])v.addEventListener('input',()=>previewLine(line));
    remove.addEventListener('click',()=>{if(lines.length>1){lines.splice(lines.indexOf(line),1);row.remove();}});
    previewLine(line);
  }
  function previewLine({sku,packs,loose,hint}){
    const old=editing?.supplierId===ps.value && editing.lines.find(l=>l.sku===sku.value);
    const m=old||mapping(ps.value,sku.value);
    preview(hint,packs,loose,m?.unitsPerPack);
    if(m) hint.textContent+=' · '+money(m.centsPerPack)+' per pack';
  }
  function loadDraft(order=null){
    editing=order;
    poId.value=order?.orderId??'';poId.readOnly=!!order;
    ps.value=order?.supplierId??'';
    orderHeadline.textContent=order?'Editing '+order.orderId:'Draft purchase order';
    rows.replaceChildren();lines.length=0;
    for(const line of order?.lines??[null])makeLine(line);
    if(order){orderDetails.open=true;ps.focus();}
  }
  ps.addEventListener('change',()=>{for(const l of lines){options(l.sku,skuOptionsFor(ps.value),'Choose item');previewLine(l);}});
  add.addEventListener('click',()=>{if(lines.length<50)makeLine();else report('An order can have up to 50 lines.');});
  clear.addEventListener('click',()=>loadDraft());
  po.append(label('Purchase order code',poId),label('Supplier',ps),rows,e('p','Price and pack size are recorded on each order line.',{class:'hint'}),add,button('Save draft','submit'),clear);
  submit(po,async()=>{
    const payload={orderId:poId.value,supplierId:ps.value,lines:lines.map(({sku,packs,loose})=>({sku:sku.value,packs:packs.valueAsNumber,looseUnits:loose.valueAsNumber})),
      ...(editing?{expectedRevision:editing.revision}:{})};
    await save(po,'putPurchaseOrder',payload);
    report('Draft saved. Open it when you’re ready to receive.');
    loadDraft();
  });
  orderEl.append(e('h3','Purchase orders'),orderDetails,orderList);

  const direct=e('form'), ds=select(), dk=select(), dp=number(), dl=number(), db=binField(), dh=e('p','',{class:'hint','aria-live':'polite'});
  direct.append(label('Supplier',ds),label('Inventory SKU',dk),label('Packs',dp),label('Loose units',dl),
    label('Destination bin',db),dh,button('Receive units','submit'));
  const directPreview=()=>preview(dh,dp,dl,mapping(ds.value,dk.value)?.unitsPerPack);
  ds.addEventListener('change',()=>{options(dk,skuOptionsFor(ds.value),'Choose item');directPreview();});
  for(const a of [dk,dp,dl])a.addEventListener('input',directPreview);
  submit(direct,async()=>{
    await save(direct,'receivePacks',{supplierId:ds.value,sku:dk.value,packs:dp.valueAsNumber,looseUnits:dl.valueAsNumber,bin:destination(db)});
    dp.value=0;dl.value=0;directPreview();report('Units received into '+destination(db)+'.');
  });
  const dd=e('details');dd.append(e('summary','Receive packs without an order'),direct);immediateEl.append(dd);
  function renderOrders(orders) {
    if(!orders.length){orderList.replaceChildren(e('p','No purchase orders yet.',{class:'hint'}));return;}
    orderList.replaceChildren(...orders.map(order=>{
      const card=e('article');card.dataset.dashKey=order.orderId;
      const statusText=order.status==='received'?'Fully received':order.status==='open'?(order.lines.some(l=>l.received>0)?'Partly received':'Open'):'Draft';
      card.append(e('h4',order.orderId+' · '+order.supplierName+' · '+statusText),
        e('p','Estimated total: '+money(order.lines.reduce((a,l)=>a+BigInt(l.estimatedCents),0n)),{class:'hint'}));
      if(order.status==='draft'){
        const edt=button('Edit draft','button',true);
        edt.addEventListener('click',()=>loadDraft(order));
        const of=e('form');of.append(button('Open order','submit',true));
        submit(of,async()=>{
          await save(of,'openPurchaseOrder',{orderId:order.orderId,expectedRevision:order.revision});
          if(editing?.orderId===order.orderId)loadDraft();
          report('Order opened locally. Nothing was sent to the supplier.');
        });
        card.append(edt,of);
      }
      for(const line of order.lines){
        const left=line.ordered-line.received;
        card.append(e('p',line.sku+' ('+line.supplierSku+') · '+line.ordered+' ordered · '+line.received+' received · '+left+' remaining'),
          e('p',line.unitsPerPack+' units per pack · '+money(line.centsPerPack)+' per pack · '+line.leadDays+' lead days',{class:'hint'}));
        if(order.status!=='open'||left===0)continue;
        const rf=e('form'), rp=number(), rl=number(), rb=binField(), rh=e('p','',{class:'hint','aria-live':'polite'});
        const update=()=>preview(rh,rp,rl,line.unitsPerPack);
        for(const v of [rp,rl])v.addEventListener('input',update);update();
        rf.append(label('Packs for '+line.sku,rp),label('Loose units for '+line.sku,rl),label('Destination bin',rb),rh,button('Receive this line','submit',true));
        submit(rf,async()=>{
          const qty=previewUnits(rp.valueAsNumber,rl.valueAsNumber,line.unitsPerPack);
          if(qty===null||qty<1||qty>left)throw new Error('Enter between 1 and '+left+' of the remaining units.');
          await save(rf,'receivePurchaseOrder',{orderId:order.orderId,lines:[{sku:line.sku,packs:rp.valueAsNumber,looseUnits:rl.valueAsNumber,bin:destination(rb)}]});
          report(qty+' units received into '+destination(rb)+'.');
        });
        card.append(rf);
      }
      return card;
    }));
  }
  function refresh(){
    const state=getState()??{};
    ops=state.ops??state.operations??state;
    const items=state.items??[];
    itemOptions=items.map(i=>[i.sku,i.sku+' · '+i.name]);
    bins=binOptions({items});
    const suppliers=values(ops.suppliers).sort((a,b)=>a.name.localeCompare(b.name));
    supplierOptions=suppliers.map(s=>[s.supplierId,s.name+' ('+s.supplierId+')']);
    supplierList.replaceChildren(...suppliers.map(s=>e('li',s.name+' ('+s.supplierId+') · '+values(ops.supplierItems).filter(m=>m.supplierId===s.supplierId).length+' configured items')));
    for(const target of [ms,ps,ds])options(target,supplierOptions,'Choose supplier');
    options(mk,itemOptions,'Choose item');
    options(dk,skuOptionsFor(ds.value),'Choose item');
    binList.replaceChildren(...bins.map(b=>e('option',null,{value:b})));
    for(const line of lines){options(line.sku,skuOptionsFor(ps.value),'Choose item');previewLine(line);}
    directPreview();
    const orders=values(ops.purchaseOrders).sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt)));
    const newSignature=JSON.stringify(orders);
    if(newSignature!==ordersSignature){ordersSignature=newSignature;renderOrders(orders);}
  }
  makeLine();refresh();
  return {refresh};
}
