export const skuPattern=/^[A-Z0-9][A-Z0-9._-]{0,23}$/;
export function parseInventory(input){
  if(typeof input!=='string') throw Error('Expected CSV text.');
  const s=input.replace(/^\uFEFF/,''); let rows=[],row=[],cell='',mode=0;
  function field(){row.push(cell);cell='';mode=0;}
  function line(){field();if(row.some(v=>v.trim()))rows.push(row);row=[];}
  for(let i=0;i<s.length;i++){
    const c=s[i];
    if(mode===1){
      if(c==='"'&&s[i+1]==='"'){cell+='"';i++;}
      else if(c==='"')mode=2;
      else cell+=c;
    }else if(c===',')field();
    else if(c==='\n'||c==='\r'){line();if(c==='\r'&&s[i+1]==='\n')i++;}
    else if(mode===2)throw Error('Unexpected text after a closing quote.');
    else if(c==='"'&&!cell){mode=1;}
    else if(c==='"')throw Error('Unexpected quote in an unquoted field.');
    else cell+=c;
  }
  if(mode===1)throw Error('Unclosed quoted field.');
  line();
  if(rows.shift()?.map(v=>v.trim().toLowerCase()).join(',')!=='sku,name,count')throw Error('Expected header: sku,name,count.');
  if(rows.length===0||rows.length>300)throw Error('Import between 1 and 300 items at a time.');
  const seen=new Set();
  return rows.map((r,j)=>{
    const [sku='',name='',count='']=r.map(v=>v.trim());
    const normalized=sku.toUpperCase();
    if(r.length!==3||!skuPattern.test(normalized)||!name||name.length>100||/^[=+@\-]/.test(name)||/[\x00-\x1f\x7f]/.test(name)||!/^(0|[1-9][0-9]{0,6})$/.test(count))throw Error('Invalid item on data row '+(j+1)+'.');
    if(seen.has(normalized))throw Error('Duplicate SKU: '+normalized+'.');seen.add(normalized);
    return {sku:normalized,name,count:Number(count)};
  });
}
const cell=v=>'"'+String(v).replaceAll('"','""')+'"';
export const writeInventory=items=>'sku,name,count\r\n'+items.map(i=>[i.sku,i.name,i.count].map(cell).join(',')).join('\r\n')+'\r\n';
