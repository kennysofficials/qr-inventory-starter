const formats={
  compact:{name:'Compact sheet (3 across)',width:'56mm',height:'41mm',qr:'26mm',cols:3},
  standard:{name:'Standard sheet (2 across)',width:'83mm',height:'58mm',qr:'33mm',cols:2},
  bins:{name:'Large bin labels (1 across)',width:'113mm',height:'70mm',qr:'43mm',cols:1}
};
const make=(tag,props={})=>Object.assign(document.createElement(tag),props);
export function initLabels({selected,getItems,qrURL=sku=>'/label/'+encodeURIComponent(sku)}){
  const button=document.getElementById('print'), sheet=document.getElementById('print-sheet'), status=document.getElementById('print-status');
  if(!button||!sheet||!status)throw new Error('Missing print controls');
  if(!document.getElementById('label-styles')){
    const stylesheet=make('link',{id:'label-styles',rel:'stylesheet',href:new URL('./labels.css',import.meta.url).href});
    document.head.append(stylesheet);
  }
  const opts=make('div',{className:'label-opts'});
  const format=make('select',{id:'label-format'});
  for(const [key,value] of Object.entries(formats))format.append(make('option',{value:key,textContent:value.name}));
  const copies=make('input',{id:'label-copies',type:'number',inputMode:'numeric',min:1,max:10,step:1,value:'1'});
  for(const [title,control] of [['Layout',format],['Copies per SKU',copies]]){
    const label=make('label',{textContent:title,htmlFor:control.id});
    const group=make('div',{className:'label-option'});group.append(label,control);opts.append(group);
  }
  button.before(opts);
  button.type='button';
  button.textContent='Preview selected QR labels';
  const actions=make('div',{className:'label-actions',hidden:true});
  const print=make('button',{type:'button',textContent:'Print or save PDF'});
  const close=make('button',{type:'button',textContent:'Close preview',className:'secondary'});
  const hint=make('p',{className:'hint',textContent:'Use 100% scale for A4 or Letter. On iPhone, use the print preview’s Share menu to save a PDF.'});
  actions.append(print,close,hint);sheet.before(actions);
  let generation=0;
  function clear(){
    generation++;
    sheet.hidden=true; sheet.replaceChildren(); actions.hidden=true; button.disabled=false;
  }
  close.onclick=()=>{clear();status.textContent='Label preview closed.';button.focus();};
  print.onclick=()=>window.print();
  for(const control of [format,copies])control.addEventListener('change',()=>{
    if(!actions.hidden||button.disabled){clear();status.textContent='Preview again to apply the new settings.';}
  });
  button.onclick=async()=>{
    clear();
    const items=getItems().filter(i=>selected.has(i.sku));
    const per=Number(copies.value), total=items.length*per;
    if(!items.length){status.textContent='Select at least one SKU.';return;}
    if(!Number.isInteger(per)||per<1||per>10||total>120){
      status.textContent='Choose 1–10 copies per SKU, up to 120 labels in total.';return;
    }
    const ticket=generation;
    button.disabled=true;status.textContent='Preparing '+total+' label'+(total===1?'':'s')+'…';
    const layout=formats[format.value];
    try{
      const labels=await Promise.all(items.map(async item=>{
        const url=await qrURL(item.sku);
        const image=make('img',{alt:'QR code for '+item.sku});
        await new Promise((ok,fail)=>{image.onload=ok;image.onerror=fail;image.src=url;});
        const node=make('figure');
        const caption=make('figcaption');
        caption.append(make('strong',{textContent:item.sku}),make('span',{textContent:item.name||''}));
        node.append(image,caption);
        return node;
      }));
      if(ticket!==generation)return;
      for(const [key,value] of Object.entries(layout))if(key!=='name')sheet.style.setProperty('--label-'+key,value);
      for(const node of labels)for(let i=0;i<per;i++)sheet.append(node.cloneNode(true));
      sheet.hidden=false;actions.hidden=false;
      status.textContent=total+' label'+(total===1?'':'s')+' ready to print.';
      actions.scrollIntoView?.({block:'nearest'});
      print.focus({preventScroll:true});
    }catch{
      if(ticket===generation)status.textContent='Could not load QR images. Check the server connection and try again.';
    }finally{
      if(ticket===generation)button.disabled=false;
    }
  };
}
