const HOME='UNASSIGNED', HOLD='QUARANTINE', MAX=9999999;
const el=(tag,attrs={},...children)=>{
  const e=document.createElement(tag);
  for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);
  e.append(...children);return e;
};
const option=(value,label)=>el('option',{value},label);
const button=(text,secondary=true)=>el('button',{type:'button',...(secondary?{class:'secondary'}:{})},text);
const makeField=(form,label,input)=>{form.append(el('label',{},label,input));return input;};
const key=s=>String(s??'').trim();
const online=()=>navigator.onLine!==false;
const whole=(s,what)=>{
  const n=Number(s);
  if(!/^\d+$/.test(key(s))||!Number.isSafeInteger(n)||n<1||n>MAX)throw Error(what+' must be a whole number from 1 to 9,999,999.');
  return n;
};
const stockActions={return:'Customer return',damage:'Move damaged stock',restock:'Release from quarantine',writeoff:'Write off stock'};
const stockHelp={
  return:'An external return adds units. Choose inspection to keep them out of sellable stock.',
  damage:'Move damaged units from a sellable bin into quarantine. Total units do not change.',
  restock:'Move inspected units from quarantine into a sellable bin.',
  writeoff:'Permanently remove units from the selected bin. Review the quantity before confirming.'
};

export function initHandling({getState,send}){
  const host=document.querySelector('#handling');
  if(!host)throw Error('Missing stock handling panel.');
  const skuList=el('datalist',{id:'handling-skus'}), binList=el('datalist',{id:'handling-bins'});
  const notice=el('p',{class:'hint',role:'status'});
  const heading=el('h2',{id:'handling-heading'},'Returns, damage and kits');
  host.setAttribute('aria-labelledby',heading.id);
  host.replaceChildren(heading,notice,skuList,binList);
  const items=()=>getState()?.items??[];
  const recipes=()=>getState()?.ops?.kits??getState()?.kits??{};
  const selectedSKU=(input,label='SKU')=>{
    const raw=key(input.value);
    const item=items().find(row=>row.sku===raw)||items().find(row=>row.sku.toUpperCase()===raw.toUpperCase());
    if(!item)throw Error(label+' must be an existing inventory SKU.');
    return item.sku;
  };
  const skuField=(form,title='SKU')=>makeField(form,title,el('input',{list:skuList.id,maxlength:'24',autocomplete:'off',autocapitalize:'characters'}));
  const binField=form=>makeField(form,'Bin (blank = UNASSIGNED)',el('input',{list:binList.id,maxlength:'24',placeholder:HOME,autocomplete:'off',autocapitalize:'characters'}));
  const numberField=(form,title)=>makeField(form,title,el('input',{type:'text',inputmode:'numeric',maxlength:'7',placeholder:'1'}));
  const reasonField=form=>makeField(form,'Reason (optional)',el('input',{maxlength:'120'}));
  const optionalReason=(body,input)=>{if(key(input.value))body.reason=key(input.value);return body;};
  const getBin=input=>{
    const name=key(input.value).toUpperCase()||HOME;
    if(!/^[A-Z0-9][A-Z0-9._-]{0,23}$/.test(name))throw Error('Enter a valid bin name using letters, numbers, dots, underscores or hyphens.');
    return name;
  };
  function updateList(list,values){
    const stamp=JSON.stringify(values);
    if(list.dataset.stamp!==stamp){list.dataset.stamp=stamp;list.replaceChildren(...values.map(v=>option(v,v)));}
  }
  let pending=false;
  const panels=[];
  function makePanel(title,build){
    const editor=el('div'), status=el('p',{class:'hint',role:'status'}), review=el('p',{class:'hint',hidden:'',style:'white-space:pre-line;background:#eef7f1;border-radius:8px;padding:10px;overflow-wrap:anywhere'});
    const preview=el('button',{type:'submit'},'Review'), confirm=button('Confirm',false), cancel=button('Discard review');
    const fields=el('fieldset',{style:'border:0;padding:0;min-width:0;margin:0'},editor,review,el('div',{class:'actions'},preview,confirm,cancel));
    const form=el('form',{novalidate:''},fields,status);
    const heading=el('summary',{style:'font-weight:650;cursor:pointer;padding:10px 0;min-height:44px'},title);
    const details=el('details',{style:'border-top:1px solid #e6ecf1;margin-top:8px'},heading,form);
    host.append(details);
    let draft;
    const workflow=build(editor,()=>{discard();status.textContent='';});
    function render(){
      workflow.refresh?.();
      fields.disabled=pending;
      preview.disabled=pending||!online()||!!draft;
      confirm.disabled=pending||!online()||!draft;
      confirm.hidden=cancel.hidden=review.hidden=!draft;
    }
    function discard(){draft=undefined;review.textContent='';render();}
    editor.addEventListener('input',()=>{discard();status.textContent='';});
    editor.addEventListener('change',()=>{discard();status.textContent='';});
    form.addEventListener('submit',event=>{
      event.preventDefault();
      if(pending||draft||!online())return;
      try{
        draft=workflow.review();
        review.textContent=draft.summary;
        status.textContent='';
        render();
        confirm.focus();
      }catch(error){status.textContent=error.message;}
    });
    cancel.addEventListener('click',()=>{discard();status.textContent='';preview.focus();});
    confirm.addEventListener('click',async()=>{
      if(pending||!draft||!online())return;
      pending=true;
      status.textContent='Saving…';
      refresh();
      try{
        await send(draft.action,draft.body);
        discard();workflow.clear?.();
        status.textContent='Saved.';
      }catch(error){status.textContent=(error?.message||'Unable to save.')+' Your entries were kept.';}
      finally{pending=false;refresh();}
    });
    panels.push(render);
  }
  makePanel('Returns and damaged stock',parent=>{
    const action=makeField(parent,'Operation',el('select',{style:'display:block;min-height:44px;margin:6px 0 12px;width:100%;font:inherit'},...Object.entries(stockActions).map(([v,l])=>option(v,l))));
    action.dataset.dashTarget='quarantine-op';
    const help=el('p',{class:'hint'});
    parent.append(help);
    const sku=skuField(parent);sku.dataset.dashTarget='quarantine-sku';
    const disposition=makeField(parent,'Returned stock',el('select',{style:'display:block;min-height:44px;margin:6px 0 12px;width:100%;font:inherit'},option('inspect','Inspect first (quarantine)'),option('sellable','Sellable now')));
    const bin=binField(parent);
    const quantity=numberField(parent,'Quantity');
    const reason=reasonField(parent);
    return {
      refresh(){
        if(help.textContent!==stockHelp[action.value])help.textContent=stockHelp[action.value];
        disposition.parentElement.hidden=action.value!=='return';
        bin.parentElement.hidden=action.value==='return'&&disposition.value==='inspect';
      },
      review(){
        const type=action.value, id=selectedSKU(sku), n=whole(quantity.value,'Quantity');
        const inspecting=type==='return'&&disposition.value==='inspect';
        const place=inspecting?HOLD:getBin(bin);
        if(place===HOLD&&(type==='damage'||type==='restock'||(type==='return'&&!inspecting)))throw Error('Choose a sellable bin for this operation.');
        const body=optionalReason({sku:id,bin:place,quantity:n,...(type==='return'?{disposition:disposition.value}:{})},reason);
        const description=type==='return'?'Add '+n+' to '+place+'.':type==='damage'?'Move '+n+' from '+place+' to '+HOLD+' (not sellable).':type==='restock'?'Move '+n+' from '+HOLD+' to '+place+'.':'Remove '+n+' from '+place+'.';
        return {action:type,body,summary:id+' · '+description};
      },
      clear(){quantity.value='';reason.value='';}
    };
  });

  makePanel('Kit recipes, assembly and disassembly',(parent,invalidate)=>{
    const style='display:block;min-height:44px;margin:6px 0 12px;width:100%;font:inherit';
    const action=makeField(parent,'Kit operation',el('select',{style},option('kit_recipe','Define kit recipe'),option('kit_assemble','Assemble kits'),option('kit_disassemble','Disassemble kits')));
    const sku=skuField(parent,'Kit SKU');
    const recipeSummary=el('p',{class:'hint',role:'status',style:'white-space:pre-line;overflow-wrap:anywhere'});
    parent.append(recipeSummary);
    const components=el('div');
    const add=button('Add component');
    const recipeFields=el('div',{},el('p',{class:'hint'},'Use a zero-stock kit SKU. The recipe locks permanently on first assembly; component kits are not supported.'),components,add);
    const bin=binField(parent), quantity=numberField(parent,'Number of kits');
    parent.append(recipeFields);
    const reason=reasonField(parent);
    const rows=[];
    function addRow(){
      if(rows.length>=20)return;
      const title=el('legend'), group=el('fieldset',{style:'min-width:0;border:1px solid #d6e0e8;border-radius:8px;margin:10px 0;padding:8px 10px'},title);
      components.append(group);
      const part=skuField(group,'Component SKU'), units=numberField(group,'Units per kit'), remove=button('Remove component');
      group.append(remove);
      const row={title,group,part,units,remove};rows.push(row);
      remove.addEventListener('click',()=>{
        if(rows.length<=1)return;
        const index=rows.indexOf(row);
        rows.splice(index,1);group.remove();labels();invalidate();
        (rows[Math.min(index,rows.length-1)]?.part??add).focus();
      });
      labels();return row;
    }
    function labels(){
      add.disabled=rows.length>=20;
      rows.forEach((row,i)=>{
        row.title.textContent='Component '+(i+1);
        row.remove.setAttribute('aria-label','Remove component '+(i+1));
        row.remove.disabled=rows.length<2;
      });
    }
    add.addEventListener('click',()=>{addRow()?.part.focus();invalidate();});
    addRow();
    return {
      refresh(){
        const defining=action.value==='kit_recipe';
        recipeFields.hidden=!defining;bin.parentElement.hidden=quantity.parentElement.hidden=defining;
        const id=key(sku.value), table=recipes(), kit=Object.hasOwn(table,id)?table[id]:undefined;
        const summary=kit?'Current recipe: '+kit.components.map(row=>row.quantity+' × '+row.sku).join(', ')+'\nRecorded assembly balance: '+kit.balance+(kit.frozen?' · Recipe locked':''): 'Enter a kit SKU to see its recipe.';
        if(recipeSummary.textContent!==summary)recipeSummary.textContent=summary;
      },
      review(){
        const op=action.value, id=selectedSKU(sku,'Kit SKU');
        const table=recipes(), kit=Object.hasOwn(table,id)?table[id]:undefined;
        let body, summary;
        if(op==='kit_recipe'){
          if(kit?.frozen)throw Error('This recipe is locked. Use a new zero-stock kit SKU.');
          if(items().find(row=>row.sku===id)?.count!==0)throw Error('A recipe requires a kit SKU with zero starting stock.');
          const unique=new Set();
          const recipe=rows.map((row,i)=>{
            const component=selectedSKU(row.part,'Component '+(i+1)+' SKU');
            if(component===id||Object.hasOwn(table,component))throw Error('Kits cannot contain themselves or other kits.');
            if(unique.has(component))throw Error('Combine repeated component SKUs into one line.');
            unique.add(component);
            return {sku:component,quantity:whole(row.units.value,'Units in component '+(i+1))};
          });
          body={sku:id,components:recipe};
          summary='Save recipe for '+id+': '+recipe.map(row=>row.quantity+' × '+row.sku).join(', ')+'.';
        }else{
          if(!kit)throw Error('Save a recipe for this kit first.');
          const place=getBin(bin), n=whole(quantity.value,'Number of kits');
          if(place===HOLD)throw Error('Choose a sellable bin.');
          const parts=kit.components.map(row=>[row.quantity*n,row.sku]);
          if(parts.some(([q])=>!Number.isSafeInteger(q)||q>MAX))throw Error('That would exceed the stock limit for a component.');
          const quantities=parts.map(([q,part])=>q+' × '+part).join(', ');
          const assembling=op==='kit_assemble';
          body={sku:id,bin:place,quantity:n};
          summary=place+' · '+(assembling?'Consume '+quantities+' to make '+n+' × '+id:'Consume '+n+' × '+id+' to release '+quantities)+'.';
        }
        return {action:op,body:optionalReason(body,reason),summary};
      },
      clear(){
        quantity.value='';reason.value='';
        if(action.value==='kit_recipe'){
          rows.splice(0);components.replaceChildren();addRow();
        }
      }
    };
  });
  function refresh(){
    updateList(skuList,items().map(row=>row.sku));
    updateList(binList,[...new Set([HOME,HOLD,...items().flatMap(row=>Object.keys(row.bins??{}))])].sort());
    const text=online()?'These operations require a connection and aren’t queued offline.':'You’re offline. Reconnect to save; entries stay here while this page is open.';
    if(notice.textContent!==text)notice.textContent=text;
    panels.forEach(render=>render());
  }
  window.addEventListener('online',refresh);
  window.addEventListener('offline',refresh);
  refresh();
  return {refresh};
}
