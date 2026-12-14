import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { openQueue } from '../public/queue.js';

const seed={items:[{sku:'DEMO-101',name:'Packing labels',count:24}],ids:[],recent:[]};
const a={id:'a',sku:'DEMO-101',delta:1};
const b={id:'b',sku:'DEMO-101',delta:1};
const snapshot=(count,ids)=>({items:[{...seed.items[0],count}],ids,recent:[]});
const storage=(data=null)=>({getItem:()=>data,removeItem(){data=null;}});

test('two tabs append independently; fresh tab restores both in order',async()=>{
  const db=new IDBFactory(), old=storage();
  const [left,right]=await Promise.all([openQueue(seed,db,old),openQueue(seed,db,old)]);
  await Promise.all([left.add(a),right.add(b)]);
  left.close();right.close();
  const fresh=await openQueue(seed,db,old);
  assert.deepEqual((await fresh.snapshot()).queue.map(e=>e.id),['a','b']);
  await fresh.accept(snapshot(25,['a']));
  assert.deepEqual((await fresh.snapshot()).queue.map(e=>e.id),['b']);
  await fresh.accept(snapshot(26,['a','b']));
  await fresh.accept(snapshot(25,['a']));
  assert.deepEqual(await fresh.snapshot(),{state:snapshot(26,['a','b']),queue:[]});
  fresh.close();
});

test('legacy migration runs once even if two tabs upgrade together', async()=>{
  const db=new IDBFactory(), old=storage(JSON.stringify({state:snapshot(25,['a']),queue:[a,b]}));
  const [left,right]=await Promise.all([openQueue(seed,db,old),openQueue(seed,db,old)]);
  assert.deepEqual((await left.snapshot()).queue.map(e=>e.id),['b']);
  assert.deepEqual((await right.snapshot()).state,snapshot(25,['a']));
  await right.reject('b','Rejected');
  assert.equal((await left.snapshot()).queue[0].error,'Rejected');
  await left.remove('b');
  assert.equal((await right.snapshot()).queue.length,0);
  left.close();right.close();
});
