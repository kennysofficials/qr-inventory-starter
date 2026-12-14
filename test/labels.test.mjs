import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initLabels} from '../public/labels.js';
class Element{
  constructor(tag){
    this.tag=tag;this.children=[];this.handlers={};
    this.style={setProperty:(name,value)=>{this.style[name]=value;}};
    this.value='';this.hidden=false;
  }
  append(...nodes){this.children.push(...nodes);if(this.tag==='select'&&!this.value)this.value=nodes[0].value;}
  before(node){this.prior=node;}
  replaceChildren(){this.children=[];}
  addEventListener(event,fn){this.handlers[event]=fn;}
  cloneNode(){const clone=new Element(this.tag);clone.children=this.children.map(c=>c.cloneNode());clone.textContent=this.textContent;return clone;}
  focus(){}
  set src(value){this._src=value;queueMicrotask(()=>this.onload?.());}
}
test('preview prepares selected copies, preserves text and defers printing to explicit action',async()=>{
  const elems=Object.fromEntries(['print','print-sheet','print-status'].map(id=>[id,new Element('node')]));
  globalThis.document={head:new Element('head'),createElement:tag=>new Element(tag),getElementById:id=>elems[id]};
  let prints=0;globalThis.window={print:()=>prints++};
  try{
    const selected=new Set(['A1']);let images=0;
    initLabels({selected,getItems:()=>[{sku:'A1',name:'<one>'},{sku:'B',name:'other'}],qrURL:sku=>{images++;return '/label/'+sku;}});
    const [format,copies]=elems.print.prior.children.map(n=>n.children[1]);
    format.value='standard'; copies.value='2';
    await elems.print.onclick();
    assert.equal(images,1);
    assert.equal(elems['print-sheet'].children.length,2);
    assert.equal(elems['print-sheet'].children[0].children[1].children[1].textContent,'<one>');
    assert.equal(elems['print-sheet'].style['--label-cols'],2);
    assert.equal(prints,0);
    elems['print-sheet'].prior.children[0].onclick();
    assert.equal(prints,1);
    copies.value='11';await elems.print.onclick();
    assert.equal(elems['print-sheet'].hidden,true);
    assert.match(elems['print-status'].textContent,/up to 120/);
  }finally{delete globalThis.document;delete globalThis.window;}
});
