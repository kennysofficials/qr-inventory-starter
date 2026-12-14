const DAY=86400000;
const sum=(values)=>values.reduce((a,b)=>a+b,0);
const asNum=n=>Number.isSafeInteger(n)?n:0;
const available=i=>i.available??i.count;
const dateKey=d=>d.toISOString().slice(0,10);
const opsList=(state,key)=>Object.values(state.ops?.[key]??{});

export function dashboardSummary(state, now=Date.now()){
  const items=state.items??[], today=dateKey(new Date(now));
  const totals=[sum(items.map(i=>i.count)),sum(items.map(available)),sum(items.map(i=>asNum(i.reserved))),sum(items.map(i=>asNum(i.quarantined)))];
  const low=items.filter(i=>available(i)===0 || available(i)<asNum(i.minimum))
    .sort((a,b)=>available(a)-available(b)||a.sku.localeCompare(b.sku));
  const picks=opsList(state,'reservations').filter(r=>r.status==='active').map(r=>{
    const remaining=sum(r.lines.map(l=>l.quantity-asNum(l.picked)));
    return {...r,remaining};
  }).sort((a,b)=>a.remaining-b.remaining||String(a.createdAt).localeCompare(String(b.createdAt)));
  const orders=opsList(state,'purchaseOrders').filter(r=>r.status==='open').map(r=>{
    const late=r.lines.filter(l=>l.ordered>l.received && Number.isInteger(l.leadDays) && Number.isFinite(Date.parse(r.openedAt)) &&
      dateKey(new Date(Date.parse(r.openedAt)+l.leadDays*DAY))<today);
    return {...r,late};
  }).filter(r=>r.late.length);
  const counts=opsList(state,'cycleCounts').filter(c=>c.status!=='completed' && (c.status==='review'||(c.due&&c.due<=today)))
    .sort((a,b)=>String(a.due).localeCompare(String(b.due)));
  return {totals,low,picks,orders,counts,hold:items.filter(i=>i.quarantined>0)};
}

export function dashboardMovements(entries, days, now=Date.now()){
  const midnight=Date.parse(dateKey(new Date(now)));
  const buckets=Array.from({length:days},(_,n)=>({day:dateKey(new Date(midnight-(days-1-n)*DAY)),received:0,departed:0}));
  const reversed=new Set(entries.filter(e=>e.undoOf&&Date.parse(e.at)<=now).map(e=>e.undoOf));
  for(const e of entries){
    const t=Date.parse(e.at);
    if(!Number.isFinite(t)||t>now||reversed.has(e.id)||e.undoOf)continue;
    const slot=buckets[days-1+Math.floor((t-midnight)/DAY)];
    if(!slot)continue;
    if(e.kind==='receive')slot.received+=sum((e.lines??[]).map(l=>asNum(l.received)));
    if(e.kind==='operation'){
      const effects=e.effects??[];
      if(['receivePurchaseOrder','receivePacks'].includes(e.action))slot.received+=sum(effects.map(l=>Math.max(0,asNum(l.delta))));
      if(e.action==='fulfill')slot.departed+=sum(effects.map(l=>Math.max(0,-asNum(l.delta))));
    }
  }
  return buckets;
}

export function initDashboard({go,read}){
  const el=id=>document.getElementById(id);
  const make=(tag,copy,cls)=>{const n=document.createElement(tag);if(copy!=null)n.textContent=copy;if(cls)n.className=cls;return n;};
  let history=null, revision, request=0, days=7, ready=false, alerted;
  const format=n=>Number(n).toLocaleString();
  const article=(label,items,describe)=>{
    const card=make('details',null,'dash-alert');
    card.dataset.group=label;
    const heading=make('summary');heading.append(make('strong',label),make('span',format(items.length),'dash-badge'));card.append(heading);
    const list=make('ul');
    for(const entry of items){
      const [title,detail,section,id]=describe(entry);
      const li=make('li'), link=make('button',title,'secondary dash-alert-link'); link.type='button';
      link.append(make('small',detail));link.onclick=()=>go(section,id);li.append(link);list.append(li);
    }
    card.append(list);return card;
  };
  const perBin=i=>Object.entries(i.bins??{}).filter(([,n])=>n>0).map(([bin,n])=>bin+' '+format(n)).join(' · ');
  function renderHistory(){
    const chart=el('dash-chart'), recent=el('dash-recent');chart.replaceChildren();recent.replaceChildren();
    if(!ready||history===null){chart.append(make('p',ready?'No movement history loaded. Reconnect or retry sync.':'Waiting for the first stock check.','hint'));return;}
    const buckets=dashboardMovements(history,days);
    const received=sum(buckets.map(b=>b.received)),departed=sum(buckets.map(b=>b.departed));
    chart.append(make('p',format(received)+' received · '+format(departed)+' departed','dash-move-total'));
    if(received||departed){
      const graph=make('div',null,'dash-bars');
      graph.setAttribute('aria-hidden','true');
      const max=Math.max(...buckets.flatMap(b=>[b.received,b.departed]));
      for(const b of buckets){
        const column=make('div',null,'dash-bar-day');
        for(const [k,v] of [['in',b.received],['out',b.departed]]){
          const bar=make('i',null,'dash-bar-'+k);bar.style.height=String(v/max*100)+'%';column.append(bar);
        }
        graph.append(column);
      }
      chart.append(graph);
      const breakdown=make('details'), list=make('ul');breakdown.append(make('summary','Daily values (UTC)'));
      for(const b of buckets)list.append(make('li',b.day+' · '+format(b.received)+' in · '+format(b.departed)+' out'));
      breakdown.append(list);chart.append(breakdown);
    }
    const names={receive:'Delivery received',adjust:'Adjustment',undo:'Undo',stocktake:'Stocktake',transfer:'Bin transfer',minimum:'Minimum changed',alias:'Barcode changed'};
    for(const e of history.slice(0,5)){
      const line=make('li'), group=make('div');
      group.append(make('strong',e.title||names[e.kind]||'Inventory event'),make('small',new Date(e.at).toLocaleString()+(e.sku?' · '+e.sku:'')));
      line.append(group);recent.append(line);
    }
    if(!history.length)recent.append(make('li','No recorded activity yet.'));
  }
  for(const button of el('dash-period').querySelectorAll('button')){
    button.onclick=()=>{days=Number(button.value);for(const b of el('dash-period').querySelectorAll('button'))b.setAttribute('aria-pressed',String(b===button));renderHistory();};
  }
  el('dash-scan').onclick=()=>go('scan');el('dash-receive').onclick=()=>go('receiving');el('dash-pick').onclick=()=>go('picking');
  return ({state,queue,lastSync,problem,paused,ready:loaded,refresh=false})=>{
    ready=loaded;
    const status=el('dash-sync'), nextRevision=state.ids.length+':'+state.items.length;
    const waiting=queue.filter(q=>!q.error).length,rejected=queue.length-waiting;
    const mode=paused?'Sync paused':!navigator.onLine?'Offline':problem?'Sync unavailable':lastSync?'Stock checked '+new Date(lastSync).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}):'Checking stock…';
    status.textContent=mode+(waiting?' · '+waiting+' queued':'')+(rejected?' · '+rejected+' rejected':'');
    const metrics=el('dash-metrics');
    const {totals,low,picks,orders,counts,hold}=dashboardSummary(state);
    for(const [idx,d] of [...metrics.querySelectorAll('dd')].entries())d.textContent=ready?format(totals[idx]):'—';
    const alerts=el('dash-alerts');
    const groups=[
      ['Low or unavailable stock',low,i=>[i.name+' · '+i.sku,format(available(i))+' available'+(i.minimum?' · min '+format(i.minimum):'')+(i.reserved?' · '+format(i.reserved)+' reserved':'')+(perBin(i)?' · '+perBin(i):''),'stock',i.sku]],
      ['Picks in progress or ready to ship',picks,r=>[r.reference,r.remaining?format(r.remaining)+' units still to pick':'All units picked · confirm departure','picking',r.id]],
      ['Orders past estimated lead time',orders,r=>[r.orderId+' · '+r.supplierName,r.late.map(l=>l.sku+' ('+format(l.ordered-l.received)+' left)').join(', '),'purchasing',r.orderId]],
      ['Cycle counts due or awaiting review',counts,c=>[c.sku+' · '+c.bin,c.status==='review'?'Ready for review':'Due '+c.due,'planning',c.id]],
      ['Stock held in quarantine',hold,i=>[i.name+' · '+i.sku,format(i.quarantined)+' units held','handling',i.sku]]
    ].filter(([,values])=>values.length);
    const key=ready?JSON.stringify(groups.map(([label,values,describe])=>[label,values.map(describe)])):'not-ready';
    if(key!==alerted){
      alerted=key;
      const open=new Set([...alerts.querySelectorAll('details[open]')].map(d=>d.dataset.group));
      alerts.replaceChildren(...(ready?groups.map(group=>article(...group)):[make('p','Waiting for the first stock check.','hint')]));
      for(const card of alerts.querySelectorAll('details'))card.open=open.has(card.dataset.group);
      if(ready&&!groups.length)alerts.append(make('p','Nothing needs review right now.','hint'));
    }
    if(!ready||!navigator.onLine){renderHistory();return;}
    if(revision!==nextRevision||refresh){
      revision=nextRevision;
      const token=++request;
      if(!history)renderHistory();
      void read('/api/history').then(([r,data])=>{
        if(!r.ok||!Array.isArray(data.entries))throw Error();
        if(token===request){history=data.entries;renderHistory();}
      }).catch(()=>{if(token===request){revision=undefined;history=null;renderHistory();}});
    }else if(!history)renderHistory();
  };
}
