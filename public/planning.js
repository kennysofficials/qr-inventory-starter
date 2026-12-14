const DAY=864e5;
const rows=bag=>Array.isArray(bag)?bag:Object.values(bag || {});
const text=v=>String(v ?? '');
const omittedReasons=/\b(?:adjustment|correction|recount|stock[ -]?take|cycle[ -]?count|damage[ds]?|spoil\w*|waste|expired|shrink\w*|lost|loss|theft|scrap\w*|quarantine\w*|transfer\w*|reclass\w*|return\w*|sample\w*|test\w*)\b/i;

export function usageTrends(items, entries, {windowDays=30, leadDays=14, supplierItems={}, purchaseOrders={}, now=Date.now()}={}) {
  const end=new Date(now).getTime(), start=end-windowDays*DAY;
  const undone=new Set(entries.filter(e=>new Date(e.at).getTime()<=end && e.undoOf).map(e=>e.undoOf));
  const usage=new Map();
  for(const event of entries) {
    const at=new Date(event.at).getTime();
    if(!(at>start && at<=end) || undone.has(event.id) || event.undoOf) continue;
    // Confirmed picking fulfillment is actual outbound demand; other operations are not.
    const outbound=event.kind==='operation' && event.action==='fulfill' ? (event.effects || []) :
      [undefined,'adjust'].includes(event.kind) && !omittedReasons.test(text(event.reason)) ? [event] : [];
    for(const entry of outbound){
      if(Number.isInteger(entry.delta) && entry.delta<0) usage.set(entry.sku,(usage.get(entry.sku) || 0)-entry.delta);
    }
  }
  const options=rows(supplierItems), inbound=new Map();
  for(const order of rows(purchaseOrders)){
    if(order.status!=='open') continue;
    for(const line of order.lines || []) {
      if(Number.isInteger(line.ordered) && Number.isInteger(line.received))
        inbound.set(line.sku,(inbound.get(line.sku)||0)+Math.max(0,line.ordered-line.received));
    }
  }
  return items.map(item=>{
    const candidates=options.filter(s=>s.sku===item.sku && Number.isInteger(s.leadDays) && s.leadDays>=0 && s.leadDays<=3650)
      .sort((a,b)=>a.leadDays-b.leadDays);
    const lead=candidates.find(s=>s.preferred===true)?.leadDays ?? candidates[0]?.leadDays ?? leadDays;
    const units=usage.get(item.sku) || 0;
    const daily=units/windowDays;
    const target=Math.max(Math.ceil(daily*lead),Number(item.minimum)||0);
    const available=Number.isInteger(item.available) ? item.available : item.count;
    const inboundUnits=inbound.get(item.sku)||0;
    return {sku:item.sku,name:item.name,count:item.count,available,inbound:inboundUnits,units,daily,lead,target,
      leadSource:candidates.length?'supplier':'fallback',suggestion:Math.max(0,target-available-inboundUnits)};
  }).sort((a,b)=>b.suggestion-a.suggestion || b.units-a.units || text(a.sku).localeCompare(text(b.sku)));
}

export function initPlanning({getState,send,read}){
  const root=document.getElementById('planning');
  if(!root) return {refresh(){}};
  const el=(tag,copy)=>{
    const node=document.createElement(tag);if(copy!=null) node.textContent=text(copy);return node;
  };
  const make=(label,type,value,min,max)=>{
    const wrap=el('label',label), input=el('input'); input.type=type;
    if(min!=null) input.min=text(min); if(max!=null) input.max=text(max);
    if(value!=null) input.value=text(value);wrap.append(input);return {wrap,input};
  };
  const button=(label,fn)=>{
    const b=el('button',label); b.type='button'; b.className='secondary'; b.addEventListener('click',fn);return b;
  };
  const live=()=>{
    const s=el('p'); s.className='hint';s.setAttribute('role','status');return s;
  };
  const panel=label=>{const s=el('section');s.append(el('h2',label));return s;};
  const act=(form,label)=>{
    const b=el('button',label); b.type='submit'; form.append(b); return b;
  };
  const list=()=>el('ul');
  const cycle=panel('Scheduled blind cycle counts'), form=el('form'), scheduleStatus=live(), cycles=list();
  form.className='actions';
  const sku=make('SKU','search'), bin=make('Bin','text','UNASSIGNED'), due=make('Due date (UTC)','date',new Date().toISOString().slice(0,10));
  const cadence=make('Repeat every (days)','number',0,0,365);
  const allSkus=el('datalist'); allSkus.id='planning-skus';sku.input.setAttribute('list',allSkus.id);
  for(const x of [sku,bin,due,cadence]) {x.input.required=true;form.append(x.wrap);}
  const makeSchedule=act(form,'Schedule count');
  cycle.append(el('p','Start a count without seeing the expected quantity here. Enter the physical quantity to review the difference before applying it. Set cadence to 0 for a one-time count.'),form,allSkus,scheduleStatus,cycles);

  const usage=panel('Usage trends and reorder suggestions'), usageFilters=el('div'), window=make('Usage window (days)','number',30,1,365), fallback=make('Fallback lead time (days)','number',14,0,365);
  usageFilters.className='actions';usageFilters.append(window.wrap,fallback.wrap,button('Refresh trends',()=>{void loadUsage();}));
  const usageStatus=live(), trendRows=list();
  usage.append(el('p','Estimate from fulfilled picks and ordinary outgoing adjustments. It excludes transfers, identifiable corrections, returns, losses, and undone events. It is not a sales report.'),usageFilters,
    el('p','Target = the greater of minimum stock or rounded-up lead-time usage. Suggestions subtract available stock (after reservations and quarantine) and unreceived units on open orders. Check arrival timing before you order.'),usageStatus,trendRows);
  root.replaceChildren(cycle,usage);
  const pending=new Set(), drafts=new Map();
  let events, historyProblem='', latestRead=0, fetched=false, journalKey;
  const state=()=>getState() || {};
  function call(action,body,key){
    pending.add(key); scheduleStatus.textContent='Saving…'; renderCycles();
    return Promise.resolve().then(()=>send(action,body)).then(result=>{
      if(result===false || result?.ok===false) throw new Error('Count change could not be saved.');
      if(action==='cycle.review' || action==='cycle.reset') drafts.delete(body.cycleId);
      scheduleStatus.textContent='Cycle count updated.';
      return true;
    }).catch(err=>{
      scheduleStatus.textContent=err?.message || 'Count change could not be saved.';
      return false;
    }).finally(()=>{pending.delete(key);renderCycles();renderUsage();});
  }
  form.addEventListener('submit',async e=>{
    e.preventDefault();
    if(pending.has('new'))return;
    if(await call('cycle.schedule',{sku:sku.input.value,bin:bin.input.value,due:due.input.value,cadence:cadence.input.valueAsNumber},'new')) sku.input.value='';
  });
  function renderCycles(){
    const items=state().items || [], schedules=rows(state().ops?.cycleCounts);
    allSkus.replaceChildren(...items.map(i=>{const n=el('option',i.name);n.value=i.sku;return n;}));
    makeSchedule.disabled=pending.has('new');
    const today=new Date().toISOString().slice(0,10);
    cycles.replaceChildren(...schedules.sort((a,b)=>text(a.due || '9999').localeCompare(text(b.due || '9999'))).map(c=>{
      const li=el('li'), card=el('div');card.dataset.dashKey=c.id;li.append(card);
      const headline=el('div');headline.append(el('strong',c.sku+' · '+c.bin));
      const info=[c.due?(c.due<=today?'Due ':'Scheduled for ')+c.due:'Completed',
        c.cadence?'every '+c.cadence+' days':'one-time'];
      card.append(headline,el('p',info.join(' · ')));
      const bar=el('div');bar.className='actions';
      const run=(label,action,extra={})=>{
        const b=button(label,()=>{if(!pending.has(c.id))void call(action,{cycleId:c.id,...extra},c.id);});
        b.disabled=pending.has(c.id);bar.append(b);
      };
      if(c.status==='scheduled') run('Start blind count','cycle.start');
      if(c.status==='counting'){
        const count=make('Physical quantity','number',drafts.get(c.id) ?? '',0,9999999);count.input.required=true;
        const f=el('form'); f.append(count.wrap);
        const reveal=act(f,'Review difference');reveal.disabled=pending.has(c.id);
        count.input.addEventListener('input',()=>drafts.set(c.id,count.input.value));
        f.addEventListener('submit',e=>{e.preventDefault();if(!pending.has(c.id))void call('cycle.review',{cycleId:c.id,count:count.input.valueAsNumber},c.id);});
        card.append(f);run('Reset count','cycle.reset');
      }
      if(c.status==='review'){
        const delta=c.count-c.expected;
        card.append(el('p','Expected '+c.expected+' · Counted '+c.count+' · Difference '+(delta>0?'+':'')+delta));
        run('Commit reviewed count','cycle.commit',{reviewToken:c.reviewToken});
        run('Reset count','cycle.reset');
      }
      if(c.last && c.status==='completed') card.append(el('p','Last count completed '+text(c.last.at).slice(0,10)+'.'));
      card.append(bar);return li;
    }));
    if(!schedules.length) cycles.append(el('li','No counts scheduled.'));
  }
  function renderUsage(){
    if(!events){usageStatus.textContent=historyProblem || 'Loading movement history…';return;}
    if(!window.input.validity.valid || !fallback.input.validity.valid || window.input.value==='' || fallback.input.value===''){
      usageStatus.textContent='Enter a window of 1–365 days and fallback lead time of 0–365 days.';
      trendRows.replaceChildren();return;
    }
    const items=state().items||[];
    const lines=usageTrends(items,events,{windowDays:window.input.valueAsNumber,leadDays:fallback.input.valueAsNumber,supplierItems:state().ops?.supplierItems,purchaseOrders:state().ops?.purchaseOrders});
    usageStatus.textContent=historyProblem || (lines.length?'Showing '+Math.min(lines.length,50)+' of '+lines.length+' items, highest suggested replenishment first.':'No inventory items yet.');
    trendRows.replaceChildren(...lines.slice(0,50).map(r=>{
      const li=el('li'), copy=el('div');
      copy.append(el('strong',r.sku+(r.name?' · '+r.name:'')),el('p',r.units+' out · '+r.daily.toFixed(2)+'/day · '+r.lead+' days ('+r.leadSource+')'),
        el('p','On hand '+r.count+' · Available '+r.available+' · Open orders '+r.inbound+' · Target '+r.target+' · Suggest '+r.suggestion));li.append(copy);return li;
    }));
  }
  async function loadUsage(){
    const readId=++latestRead;
    try{
      const [response,body]=await read('/api/history');
      if(readId!==latestRead)return;
      if(!response.ok || !Array.isArray(body?.entries))throw new Error('Unavailable');
      events=body.entries; historyProblem='';
    }catch{
      if(readId!==latestRead)return;
      historyProblem=events?'Unable to refresh. Showing last loaded history.':'Movement history is unavailable. Try again when online.';
    }
    renderUsage();
  }
  window.input.addEventListener('input',renderUsage); fallback.input.addEventListener('input',renderUsage);
  return {refresh(){
    // App rendering may occur while someone types a blind count. Preserve the active input, and keep drafts until review/reset.
    if(!cycles.contains(document.activeElement)) renderCycles();
    renderUsage();
    const ids=state().ids || [];
    const revision=ids.length+'|'+(ids.at(-1) || '');
    if(!fetched || revision!==journalKey){fetched=true;journalKey=revision;void loadUsage();}
  }};
}
