import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { webcrypto } from 'node:crypto';

test('a saved adjustment survives offline reload and syncs once on reconnect',async ()=>{
  const code=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  const storage=new Map(), listeners=new Map();
  const remote={items:[
    {sku:'DEMO-101',name:'Packing labels',count:24},
    {sku:'DEMO-202',name:'Small cartons',count:16},
    {sku:'DEMO-303',name:'Paper tape',count:8}
  ],ids:[],recent:[]};
  let offline=true,posts=0;
  const make=()=>({
    children:[],value:'',textContent:'',hidden:true,listeners:new Map(),
    append(...x){this.children.push(...x);},replaceChildren(){this.children=[];},
    addEventListener(type,fn){this.listeners.set(type,fn);},setAttribute(){}
  });
  let nodes;
  function launch(){
    nodes=new Map();
    const get=id=>{if(!nodes.has(id))nodes.set(id,make());return nodes.get(id);};
    vm.runInNewContext(code,{
      document:{getElementById:get,createElement:make},
      localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},
      window:{addEventListener:(type,fn)=>listeners.set(type,fn)},navigator:{},
      crypto:webcrypto,AbortSignal,setTimeout,
      fetch:async (url,options)=>{
        if(offline) throw Error('offline');
        if(url==='/api/events'){
          posts++;
          const e=JSON.parse(options.body);
          remote.ids.push(e.id);remote.items[0].count+=e.delta;remote.recent.push({...e,at:new Date().toISOString()});
        }
        return {ok:true,json:async()=>structuredClone(remote)};
      }
    });
  }
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  launch();await flush();
  nodes.get('sku')?.value;
  const sku=make();sku.value='DEMO-101';nodes.set('sku',sku);
  nodes.get('adjust').listeners.get('submit')({preventDefault(){},submitter:{value:'1'}});await flush();
  assert.equal(nodes.get('pending').textContent,'(1)');
  launch();await flush();
  assert.equal(nodes.get('pending').textContent,'(1)');
  assert.match(nodes.get('stock').children[0].children[0].textContent,/25 \(pending\)/);
  offline=false;await listeners.get('online')();
  assert.equal(nodes.get('pending').textContent,'(0)');
  assert.equal(remote.items[0].count,25);
  await listeners.get('online')();
  assert.equal(posts,1);
});
