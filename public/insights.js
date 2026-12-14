const text = value => String(value ?? '');
const fold = value => text(value).toLowerCase();
const byTime = entry => new Date(entry.at).getTime() || 0;
const skuList = entry => [...new Set([entry.sku, ...((entry.lines || []).map(x => x.sku))].filter(Boolean))].join(', ');
const localDay = value => {
  const d = new Date(value);
  return value == null || Number.isNaN(d.getTime()) ? '' :
    [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(x => String(x).padStart(2, '0')).join('-');
};

export function filterHistory(entries, {sku='', reason='', from='', to=''} = {}) {
  const skuNeedle = fold(sku).trim(), reasonNeedle = fold(reason).trim();
  return entries.filter(entry => {
    const day = localDay(entry.at);
    return fold(skuList(entry)).includes(skuNeedle) &&
      fold([entry.reason, ...(entry.lines || []).map(x => x.reason)].map(text).join(' ')).includes(reasonNeedle) &&
      (!from || day && day >= from) && (!to || day && day <= to);
  }).sort((a,b) => byTime(b) - byTime(a));
}

export function reorderItems(items) {
  return items.filter(i => Number.isInteger(i.minimum) && i.minimum > 0 && i.count <= i.minimum)
    .sort((a,b) => (a.count - a.minimum) - (b.count - b.minimum) || text(a.sku).localeCompare(text(b.sku)));
}

export function toCsv(rows) {
  return rows.map(row => row.map(value => {
    let v = text(value);
    // Keep genuine numbers numeric. Treat inventory and history strings as untrusted text.
    if (typeof value !== 'number' && /^[\s\uFEFF\u0000-\u0020]*(?:[=+@\-\uFF1D\uFF0B\uFF20\uFF0D])|^[\r\n\t]/u.test(v)) v = "'" + v;
    return '"' + v.replaceAll('"', '""') + '"';
  }).join(',')).join('\r\n') + '\r\n';
}

const signed = delta => typeof delta === 'number' ? (delta > 0 ? '+' : '') + delta : '';
const lineNote = l => [l.sku, signed(l.delta), l.received == null ? null : 'Received ' + l.received,
  l.expected == null ? null : 'Expected ' + l.expected, l.reason,
  l.fromBin || l.toBin ? [l.fromBin || '—',l.toBin || '—'].join(' → ') : l.bin].filter(v=>v!=null && v!=='').join(' · ');
const historyRows = entries => [['Time','SKU','Change','Reason','Type','Bin','From bin','To bin','Transfer quantity','New minimum','Receiving reference','Barcode','Event ID','Undo of','Lines'],
  ...entries.map(e => [e.at, skuList(e), e.delta, e.reason, e.title || e.kind || (e.undoOf ? 'undo' : 'adjust'), e.bin, e.fromBin, e.toBin,
    e.quantity, e.minimum, e.reference, e.barcode, e.id, e.undoOf, e.lines?.map(lineNote).join('; ')])];
const reorderRows = items => [['SKU','Item','On hand','Minimum','Units below minimum'],
  ...items.map(i => [i.sku,i.name,i.count,i.minimum, Math.max(0,i.minimum-i.count)])];

export function initInsights({read,getState,configure}) {
  const root = document.getElementById('insights');
  if (!root) return async () => {};
  const el = (tag, content, cls) => {
    const node = document.createElement(tag);
    if (content !== undefined) node.textContent = text(content);
    if (cls) node.className = cls;
    return node;
  };
  const button = (label, action, cls='secondary') => {
    const b = el('button',label,cls); b.type='button'; b.addEventListener('click',action); return b;
  };
  const input = (label, type) => {
    const holder = el('label',label), field = el('input');
    field.type = type; holder.append(field); return [holder,field];
  };
  const live = () => { const p=el('p','','hint'); p.setAttribute('role','status'); return p; };
  const download = (name, rows) => {
    const link=el('a'), url=URL.createObjectURL(new Blob(['\uFEFF',toCsv(rows)],{type:'text/csv;charset=utf-8'}));
    link.href=url; link.download=name; document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  };
  let entries=[], ready=false, historyError='', generation=0, shown=30;

  const hPanel=el('section',undefined,'inventory-insights-panel');
  const controls=el('div',undefined,'insights-filters');
  const fields={};
  for (const [key,label,type] of [['sku','SKU','search'],['reason','Reason','search'],['from','From date','date'],['to','Through date','date']]) {
    const [wrapper,field]=input(label,type); fields[key]=field; controls.append(wrapper);
    field.addEventListener('input',() => { shown=30; renderHistory(); });
  }
  const hList=el('ul'), hStatus=live(), hActions=el('div',undefined,'actions'), more=button('Show 30 more',() => { shown+=30;renderHistory(); });
  const selectedHistory = () => filterHistory(entries, Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.value])));
  const hCsv = button('Export filtered CSV',() => download('movement-history.csv',historyRows(selectedHistory())));
  hActions.append(button('Refresh history',() => { void refreshHistory(); }),hCsv);
  hPanel.append(el('h2','Movement history'),el('p','Dates use your device’s time zone.','hint'),controls,hActions,hStatus,hList,more);
  function renderHistory() {
    const invalid=!!(fields.from.value && fields.to.value && fields.from.value > fields.to.value);
    const matches=invalid ? [] : selectedHistory();
    hCsv.disabled=!matches.length;
    more.hidden=shown>=matches.length;
    hStatus.textContent=invalid ? 'The start date must be on or before the end date.' :
      historyError || (!ready ? 'Loading movement history…' : !matches.length ? 'No movements match these filters.' :
        'Showing ' + Math.min(shown,matches.length) + ' of ' + matches.length + ' movements.');
    hList.replaceChildren(...matches.slice(0,shown).map(e => {
      const row=el('li',undefined,'insights-history-entry');
      const title=el('strong',skuList(e) || 'Inventory');
      const when = new Date(e.at);
      const change=e.kind==='transfer' ? e.quantity+' moved' : e.kind==='minimum' ? 'Minimum '+e.minimum : signed(e.delta);
      const what=[e.title || e.kind || (e.undoOf ? 'undo' : 'adjust'),change,e.reason,e.reference ? 'Reference ' + e.reference : null,e.barcode,e.fromBin || e.toBin ? [e.fromBin || '—',e.toBin || '—'].join(' → ') : e.bin,
        e.undoOf ? 'Undo of ' + e.undoOf : null].filter(v=>v!=null && v!=='').join(' · ');
      row.append(title,el('span',what),el('small',Number.isNaN(when.getTime()) ? text(e.at) : when.toLocaleString()));
      if(e.lines?.length) {
        const d=el('details'); d.append(el('summary',e.lines.length + ' item lines'));
        for (const l of e.lines) d.append(el('p',lineNote(l)));
        row.append(d);
      }
      return row;
    }));
  }
  async function refreshHistory() {
    const version=++generation;
    try {
      const [response,body]=await read('/api/history',{cache:'no-store'});
      if (version!==generation) return;
      if (!response.ok || !Array.isArray(body?.entries)) throw new Error('History unavailable');
      entries=body.entries;ready=true;historyError='';
    } catch {
      if(version!==generation) return;
      historyError=ready ? 'Couldn’t refresh history. Showing the last loaded movements.' : 'History is unavailable right now. Try refreshing when online.';
    }
    renderHistory();
  }

  const rPanel=el('section',undefined,'inventory-insights-panel'), rList=el('ul'), rStatus=live(), minStatus=live();
  const [, minSku]=input('','search');
  const minField=el('input'); minField.type='number'; minField.min='0'; minField.max='9999999'; minField.step='1'; minField.required=true; minField.inputMode='numeric';
  const choices=el('datalist'); choices.id='insights-minimum-skus'; minSku.setAttribute('list',choices.id); minSku.autocomplete='off'; minSku.required=true;
  const minForm=el('form',undefined,'insights-filters');
  const minLabel=el('label','Minimum quantity'), skuLabel=el('label','SKU');
  skuLabel.append(minSku); minLabel.append(minField);
  const minSave=el('button','Save minimum'); minSave.type='submit';
  minForm.append(skuLabel,minLabel,minSave,choices);
  const currentItems = () => getState()?.items || [];
  const findItem = () => currentItems().find(i => text(i.sku).toUpperCase()===minSku.value.trim().toUpperCase());
  function selectSku() {
    const item=findItem();
    minField.value=item ? item.minimum ?? 0 : '';
  }
  minSku.addEventListener('input', selectSku);
  minForm.addEventListener('submit',async e => {
    e.preventDefault();
    const item=findItem(), minimum=minField.valueAsNumber;
    if(!item || !Number.isSafeInteger(minimum) || minimum<0 || minimum>9999999) {
      minStatus.textContent='Choose an inventory SKU and enter a whole minimum of 0 or more.'; return;
    }
    minSave.disabled=true; minStatus.textContent='Saving minimum…';
    try {
      const result=await configure({kind:'minimum',sku:item.sku,minimum});
      if(result===false || result?.ok===false) throw new Error('Not saved');
      minStatus.textContent='Minimum updated for '+item.sku+'.';
    } catch { minStatus.textContent='Couldn’t save the minimum for '+item.sku+'. Try again.'; }
    finally {minSave.disabled=false;renderReorder();}
  });

  const rCsv=button('Export reorder CSV',() => download('reorder-list.csv',reorderRows(reorderItems(currentItems()))));
  rPanel.append(el('h2','Reorder list'),el('p','An item appears when its on-hand stock is at or below its minimum. Set 0 to turn off alerts for that item.','hint'),
    minForm,minStatus,rCsv,rStatus,rList);
  function renderReorder() {
    const items=currentItems(), low=reorderItems(items);
    choices.replaceChildren(...items.map(i=>{const o=el('option',i.name);o.value=text(i.sku);return o;}));
    rCsv.disabled=!low.length;
    rStatus.textContent=low.length ? low.length+' '+(low.length===1 ? 'item is' : 'items are')+' at or below minimum.' : 'No items are at or below their configured minimum.';
    rList.replaceChildren(...low.map(i=>{
      const li=el('li',undefined,'insights-reorder-entry'), details=el('div');
      details.append(el('strong',i.name ? i.sku+' · '+i.name : i.sku),el('p',i.count+' on hand · Minimum '+i.minimum,'hint'));
      li.append(details,button('Edit minimum',()=>{minSku.value=i.sku;selectSku();minField.focus();}));return li;
    }));
  }
  root.replaceChildren(hPanel,rPanel);
  renderHistory(); renderReorder();
  return function refreshInsights() {
    renderReorder(); return refreshHistory();
  };
}
