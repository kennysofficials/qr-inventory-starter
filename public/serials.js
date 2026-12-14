const states={available:'Available',checked_out:'Checked out',repair:'In repair',retired:'Retired'};
const transitions={available:[['checkout','Check out'],['repair','Send to repair']],checked_out:[['return','Return to available']],repair:[['restore','Mark available'],['retire','Retire permanently']],retired:[]};
const code=v=>String(v??'').trim().toUpperCase();
const online=()=>navigator.onLine!==false;
function el(tag, attrs={},...kids){
  const n=document.createElement(tag);
  for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);
  n.append(...kids);
  return n;
}
export function initSerials({getState,send}){
  const host=document.querySelector('#serials');
  if(!host)return {refresh(){}};
  host.setAttribute('aria-labelledby','serials-title');
  const status=el('p',{role:'status',class:'hint'});
  const sku=el('input',{id:'serial-sku',type:'text',required:'',list:'serial-skus',maxlength:'24',autocomplete:'off'});
  const serial=el('input',{id:'serial-number',type:'text',required:'',maxlength:'64',autocomplete:'off'});
  const regNote=el('input',{id:'serial-register-note',type:'text',maxlength:'120'});
  const skus=el('datalist',{id:'serial-skus'});
  const register=el('button',{type:'submit'},'Register serial');
  const form=el('form',{},el('label',{for:sku.id},'Existing SKU'),sku,skus,el('label',{for:serial.id},'Unique serial number'),serial,el('label',{for:regNote.id},'Note (optional)'),regNote,el('div',{class:'actions'},register));
  const query=el('input',{id:'serial-search',type:'search',autocomplete:'off',maxlength:'64',placeholder:'Search serial or SKU'});
  const list=el('ul'), count=el('p',{class:'hint',role:'status'});
  const select=el('select',{id:'serial-transition',required:''});
  const note=el('input',{id:'serial-transition-note',type:'text',maxlength:'120'});
  const selected=el('p',{class:'hint'});
  const commit=el('button',{type:'submit'},'Confirm status change');
  const edit=el('form',{},selected,el('label',{for:select.id},'Next status'),select,el('label',{for:note.id},'Custody or repair note (optional)'),note,el('div',{class:'actions'},commit));
  host.replaceChildren(el('h2',{id:'serials-title'},'Serial tracking'),el('p',{class:'hint'},'Track individually identified units and custody. These records never adjust inventory quantities or bins.'),form,el('h3',{},'Find a serial'),el('label',{for:query.id},'Serial or SKU'),query,count,list,edit,status);
  let picked=null,pickedVersion=null,busy=false;
  const attempts=new Map();
  const rows=()=>{
    const source=getState()?.ops?.serials??getState()?.serials??{};
    return (Array.isArray(source)?source:Object.values(source)).filter(r=>r?.serial&&r?.sku);
  };
  function choose(row){
    picked=row.serial;pickedVersion=row.version;note.value='';status.textContent='';refresh();select.focus();
  }
  function refresh(){
    const items=getState()?.items??[];
    const keys=items.map(i=>i.sku);
    if(skus.dataset.keys!==JSON.stringify(keys)){
      skus.dataset.keys=JSON.stringify(keys);skus.replaceChildren(...keys.map(k=>el('option',{value:k})));
    }
    const all=rows(), q=code(query.value);
    const matches=all.filter(r=>!q||code(r.serial).includes(q)||code(r.sku).includes(q)).sort((a,b)=>a.serial.localeCompare(b.serial));
    count.textContent=matches.length===0?'No matching serials.':matches.length>50?'Showing 50 of '+matches.length+'; narrow your search to see others.':matches.length+' matching serial'+(matches.length===1?'':'s')+'.';
    list.replaceChildren(...matches.slice(0,50).map(r=>{
      const b=el('button',{type:'button',class:'secondary',disabled:''},'Select');
      b.disabled=busy;b.setAttribute('aria-label','Select serial '+r.serial);b.addEventListener('click',()=>choose(r));
      const extra=(r.custodyNote||r.note)?' · '+(r.custodyNote||r.note):'';
      return el('li',{},el('span',{},r.serial+' · '+r.sku+' · '+(states[r.status]??r.status)+extra),b);
    }));
    const r=all.find(x=>x.serial===picked);
    edit.hidden=!r;
    let valid=false;
    if(r){
      const picks=transitions[r.status]??[];
      const k=r.serial+'|'+r.version;
      if(select.dataset.key!==k){
        select.dataset.key=k;
        select.replaceChildren(el('option',{value:''},'Choose the next status'),...picks.map(([id,text])=>el('option',{value:id},text)));
      }
      const stale=r.version!==pickedVersion;
      selected.textContent=r.serial+' · '+r.sku+' · '+states[r.status]+(stale?' · Changed since you selected it. Select the serial again to continue.':'');
      valid=!!picks.length&&!stale;
    }
    register.disabled=busy||!online();
    commit.disabled=busy||!online()||!valid||!select.value;
  }
  async function save(action,body,done){
    if(busy||!online())return;
    const key=JSON.stringify(body);
    let attempt=attempts.get(action);
    if(attempt?.key!==key){attempt={key,body};attempts.set(action,attempt);}
    busy=true;status.textContent='Saving…';refresh();
    try{await send(action,attempt.body);attempts.delete(action);done();}
    catch(error){status.textContent=error?.message||'Could not save this serial record.';}
    finally{busy=false;refresh();}
  }
  form.addEventListener('submit',e=>{
    e.preventDefault();
    void save('serial-register',{sku:code(sku.value),serial:code(serial.value),note:regNote.value},()=>{
      status.textContent='Serial registered. Stock quantities were not changed.';serial.value=regNote.value='';
    });
  });
  edit.addEventListener('submit',e=>{
    e.preventDefault();
    if(commit.disabled)return;
    const r=rows().find(x=>x.serial===picked);
    if(!r||r.version!==pickedVersion){refresh();return;}
    void save('serial-transition',{serial:picked,transition:select.value,expectedVersion:pickedVersion,note:note.value},()=>{
      status.textContent='Serial status updated. Stock quantities were not changed.';picked=null;pickedVersion=null;note.value='';
    });
  });
  query.addEventListener('input',refresh);
  select.addEventListener('change',refresh);
  window.addEventListener('online',refresh);window.addEventListener('offline',refresh);
  refresh();
  return {refresh};
}
