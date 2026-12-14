const FIELDS=['sku','name','count'];
const SKU=/^[A-Z0-9][A-Z0-9._-]{0,23}$/;
const MAX_SOURCE=512*1024,MAX_REQUEST=128*1024;
const normalized=s=>s.trim().toLowerCase().replace(/[^a-z0-9]+/g,'');
const aliases={sku:['sku','itemsku','itemcode','productcode','partnumber'],name:['name','itemname','productname','description','title'],count:['count','stock','quantity','qty','onhand','stockonhand']};
const bytes=s=>new TextEncoder().encode(s).length;
const csvCell=v=>'"'+String(v).replaceAll('"','""')+'"';
function csvText(header,rows,encode=csvCell){
  return [header,...rows].map(row=>row.map(encode).join(',')).join('\r\n')+'\r\n';
}
export function readCsvSource(input){
  if(typeof input!=='string')throw new Error('Choose a CSV file.');
  if(bytes(input)>MAX_SOURCE)throw new Error('Choose a source CSV under 512 KB.');
  const s=input.replace(/^\uFEFF/,'');
  const records=[];
  let row=[],cell='',mode=0,line=1,start=1;
  function field(){row.push(cell);cell='';mode=0;}
  function end(){field();if(row.some(v=>v.trim()))records.push({cells:row,sourceLine:start});row=[];}
  function fail(text){throw new Error(text+' Source line '+line+'.');}
  for(let i=0;i<s.length;i++){
    const c=s[i];
    if(mode===1){
      if(c==='"'&&s[i+1]==='"'){cell+='"';i++;}
      else if(c==='"')mode=2;
      else if(c==='\r'||c==='\n'){
        cell+=c;
        if(c==='\r'&&s[i+1]==='\n'){cell+='\n';i++;}
        line++;
      }
      else cell+=c;
    }else if(c===',')field();
    else if(c==='\n'||c==='\r'){
      end();if(c==='\r'&&s[i+1]==='\n')i++;line++;start=line;
    }else if(mode===2)fail('Unexpected text after a closing quote.');
    else if(c==='"'&&!cell)mode=1;
    else if(c==='"')fail('Unexpected quote in an unquoted field.');
    else cell+=c;
  }
  if(mode===1)fail('Unclosed quoted field.');
  end();
  const header=records.shift();
  if(!header)throw new Error('No CSV headings detected.');
  if(header.cells.length>100)throw new Error('Choose a CSV with at most 100 headings.');
  if(records.length===0||records.length>300)throw new Error('Import between 1 and 300 nonempty data rows.');
  return {headings:header.cells.map(s=>s.trim()),rows:records};
}
export function guessImportMapping(headings){
  return Object.fromEntries(FIELDS.map(key=>{
    const candidates=headings.map((h,i)=>aliases[key].includes(normalized(h))?i:-1).filter(i=>i!==-1);
    const exact=headings.map((h,i)=>h.trim().toLowerCase()===key?i:-1).filter(i=>i!==-1);
    return [key,exact.length===1?exact[0]:candidates.length===1?candidates[0]:null];
  }));
}
function barcode(s){
  if(!/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(s)||/^0+$/.test(s))return null;
  const digits=Array.from(s,Number), check=digits.pop();
  return (10-digits.reverse().reduce((n,d,i)=>n+d*(i%2?1:3),0)%10)%10===check?s.padStart(14,'0'):null;
}
export function previewMappedImport(source,mapping,state={}){
  const indices=FIELDS.map(k=>mapping[k]);
  if(indices.some(v=>!Number.isInteger(v)||v<0||v>=source.headings.length)||new Set(indices).size!==3)
    throw new Error('Choose a different source heading for each of SKU, name and count.');
  const known=new Set((state.items??[]).map(r=>r.sku));
  const links=Object.assign(Object.create(null),state.aliases??{});
  for(const item of state.items??[])for(const alias of item.aliases??[]){
    const key=barcode(String(alias));if(key)links[key]=item.sku;
  }
  const freq=new Map();
  const results=source.rows.map(({cells,sourceLine},i)=>{
    const [skuRaw,name,count]=indices.map(j=>(cells[j]??'').trim());
    const sku=skuRaw.toUpperCase();
    if(sku)freq.set(sku,(freq.get(sku)??0)+1);
    const errors=[];
    if(cells.length!==source.headings.length)errors.push('Expected '+source.headings.length+' columns; found '+cells.length+'.');
    if(!SKU.test(sku))errors.push('SKU must be 1–24 characters: A–Z, 0–9, period, underscore or hyphen.');
    if(!name||name.length>100||/^[=+@\-]/.test(name)||/[\x00-\x1f\x7f]/.test(name))errors.push('Name must be plain text, 1–100 characters, without control characters or spreadsheet formulas.');
    if(!/^(0|[1-9][0-9]{0,6})$/.test(count))errors.push('Count must be a whole number from 0 to 9,999,999 with no leading zeroes.');
    if(known.has(sku))errors.push('SKU already exists. Import will not overwrite it.');
    if(links[barcode(sku)])errors.push('SKU conflicts with a supplier barcode.');
    return {sku,name,count,sourceLine,dataRow:i+1,errors};
  });
  for(const row of results)if(freq.get(row.sku)>1)row.errors.push('Duplicate SKU in this file.');
  const errors=[];
  if(known.size+results.length>2000)errors.push('The inventory can hold at most 2,000 SKUs.');
  const bad=results.filter(row=>row.errors.length);
  let csv=null;
  if(!errors.length&&!bad.length){
    csv=csvText(FIELDS,results.map(r=>[r.sku,r.name,r.count]));
    // Server requires an exact canonical header; quoting only data also keeps embedded commas and quotes safe.
    csv=FIELDS.join(',')+csv.slice(csv.indexOf('\r\n'));
    if(bytes(JSON.stringify({csv}))>MAX_REQUEST){errors.push('The mapped import exceeds the server request limit. Split it into smaller CSV files.');csv=null;}
  }
  return {rows:results,bad,errors,csv};
}
const safeDiagnosticCell=v=>{
  const s=String(v);
  return csvCell(/^[\s]*[=+@\-]/.test(s)||/^[\t\r\n]/.test(s)?"'"+s:s);
};
export const exportImportErrors=preview=>csvText(['source_line','data_row','sku','problem'],[
  ...preview.errors.map(error=>['','','',error]),
  ...preview.bad.map(r=>[r.sourceLine,r.dataRow,r.sku,r.errors.join(' ')])
],safeDiagnosticCell);
function el(tag, attrs={},...kids){
  const n=document.createElement(tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);n.append(...kids);return n;
}
export function initImportMap({getState,read,onSuccess}){
  const host=document.querySelector('#import-map');
  if(!host)return {refresh(){}};
  host.setAttribute('aria-labelledby','mapped-import-title');
  const file=el('input',{id:'mapped-import-file',type:'file',accept:'.csv,text/csv'});
  const maps=el('div'),details=el('div',{class:'workflow-review'}),status=el('p',{role:'status',class:'hint'});
  const review=el('button',{type:'button'},'Preview mapped rows');
  const commit=el('button',{type:'button'},'Confirm add-only import');
  const discard=el('button',{type:'button',class:'secondary'},'Discard preview');
  const download=el('button',{type:'button',class:'secondary'},'Download row errors');
  host.replaceChildren(el('h2',{id:'mapped-import-title'},'Import or export inventory'),el('p',{class:'hint'},'Map the CSV headings and review all rows before saving. Imports only add new SKUs; existing stock and item names are never overwritten.'),el('label',{for:file.id},'Inventory CSV'),file,maps,el('div',{class:'actions'},review,commit,discard,download,el('a',{class:'action',href:'/api/inventory.csv',download:''},'Export synced stock'),el('a',{href:'/example.csv',download:''},'Sample CSV')),details,status);
  let source,draft,selectors={},reading=false,saving=false,revision=0;
  const online=()=>navigator.onLine!==false;
  const map=()=>Object.fromEntries(FIELDS.map(k=>[k,selectors[k]?.value===''||!selectors[k]?null:Number(selectors[k].value)]));
  function refresh(){
    file.disabled=saving;
    for(const select of Object.values(selectors))select.disabled=saving;
    review.disabled=!source||reading||saving;
    commit.disabled=!draft?.csv||!online()||saving;commit.hidden=!draft;
    discard.hidden=!draft;discard.disabled=saving;
    download.hidden=!draft?.bad.length&&!draft?.errors.length;download.disabled=saving;
  }
  function showDraft(){
    if(!draft){details.replaceChildren();return;}
    const summary=draft.csv?draft.rows.length+' new SKU'+(draft.rows.length===1?'':'s')+' ready to add. No updates or overwrites.':
      'Nothing can be imported. '+draft.bad.length+' of '+draft.rows.length+' row'+(draft.rows.length===1?'':'s')+' need correction.';
    const list=el('ol');
    for(const row of draft.rows){
      const label='Source line '+row.sourceLine+' (data row '+row.dataRow+') · '+(row.sku||'(no SKU)')+' · '+(row.name||'(no name)')+' · '+(row.count||'(no count)');
      const item=el('li',{},el('span',{},label));
      if(row.errors.length)item.append(el('div',{},row.errors.join(' ')));
      list.append(item);
    }
    const items=el('details',{},el('summary',{},'Review all '+draft.rows.length+' rows'),list);
    items.open=true;
    details.replaceChildren(el('p',{},summary),...draft.errors.map(error=>el('p',{},error)),items);
  }
  function invalidate(){draft=null;showDraft();status.textContent='';refresh();}
  file.addEventListener('change',async()=>{
    const version=++revision,current=file.files?.[0];
    source=null;selectors={};maps.replaceChildren(); invalidate();
    if(!current){reading=false;refresh();return;}
    reading=true;status.textContent='Reading headings…';refresh();
    try{
      if(current.size>MAX_SOURCE)throw new Error('Choose a source CSV under 512 KB.');
      const parsed=readCsvSource(await current.text());if(version!==revision)return;
      source=parsed;
      const best=guessImportMapping(source.headings);
      const headings=source.headings.map((v,i)=>(i+1)+'. '+(v||'(blank heading)'));
      const label={sku:'SKU',name:'Name',count:'Count'};
      maps.append(el('p',{class:'hint'},'Detected headings: '+headings.join(' · ')));
      for(const field of FIELDS){
        const id='import-map-'+field, select=el('select',{id},el('option',{value:''},'Choose a heading'),...headings.map((heading,i)=>el('option',{value:String(i)},heading)));
        select.value=best[field]===null?'':String(best[field]);select.addEventListener('change',invalidate);
        selectors[field]=select;maps.append(el('label',{for:id},'Map '+label[field]),select);
      }
      status.textContent='Headings detected. Check the mapping and preview before importing.';
    }catch(error){if(version===revision)status.textContent=error?.message||'Could not read the CSV.';}
    finally{if(version===revision){reading=false;refresh();}}
  });
  review.addEventListener('click',()=>{
    if(!source||saving)return;
    try{draft=previewMappedImport(source,map(),getState());status.textContent='';showDraft();refresh();if(draft.csv)commit.focus();}
    catch(error){invalidate();status.textContent=error.message;}
  });
  discard.addEventListener('click',()=>{invalidate();review.focus();});
  download.addEventListener('click',()=>{
    if(!draft)return;
    const url=URL.createObjectURL(new Blob([exportImportErrors(draft)],{type:'text/csv;charset=utf-8'}));
    const a=el('a',{href:url,download:'inventory-import-errors.csv'});document.body.append(a);a.click();a.remove();
    window.setTimeout(()=>URL.revokeObjectURL(url),2000);
  });
  commit.addEventListener('click',async()=>{
    if(!draft?.csv||!online()||saving)return;
    const current=previewMappedImport(source,map(),getState());
    if(!current.csv||current.csv!==draft.csv){
      draft=current;showDraft();refresh();
      status.textContent='The inventory changed after preview. Review the current conflicts before trying again.';return;
    }
    saving=true;status.textContent='Adding new SKUs…';refresh();
    let added=null;
    try{
      const [response,body]=await read('/api/import',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({csv:current.csv})});
      if(!response.ok){
        draft=null;showDraft();
        status.textContent=(body?.error||'Import was not accepted.')+' Preview again before retrying.';
        return;
      }
      added=body.added;revision++;source=draft=null;selectors={};file.value='';maps.replaceChildren();showDraft();
      await onSuccess(body.state);
      status.textContent='Added '+added+' SKU'+(added===1?'':'s')+'. Existing stock was not changed.';
    }catch{
      draft=null;showDraft();
      status.textContent=added===null?'Could not confirm the import result. Refresh the inventory, then preview again before retrying.':
        'Server added '+added+' SKU'+(added===1?'':'s')+', but this device could not refresh its copy. Refresh the inventory.';
    }finally{saving=false;refresh();}
  });
  window.addEventListener('online',refresh);window.addEventListener('offline',refresh);
  refresh();
  return {refresh};
}
