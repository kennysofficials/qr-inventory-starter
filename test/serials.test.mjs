import test from 'node:test';
import assert from 'node:assert/strict';
import {checkSerials} from '../modules/serials.mjs';

const ctx=()=>({items:[{sku:'DEMO-101',count:24,bins:{UNASSIGNED:24}},{sku:'DEMO-202',count:0}],ops:{serials:{}},journal:[],now:'2026-12-14T08:30:00Z',stock:()=>{throw new Error('Serial actions must not read stock');},available:()=>{throw new Error('Serial actions must not read availability');}});
const e=(serial,transition,version,note)=>({id:'related-event-id',serial,transition,expectedVersion:version,note});
function accept(result,state){
  assert.ok(result.op,result.error);
  assert.deepEqual(result.op.effects,[]);
  assert.equal(result.op.writes.length,1);
  const {collection,key,value}=result.op.writes[0];
  assert.equal(collection,'serials');
  state.ops.serials[key]=value;
  return value;
}
test('serial registration normalizes identifiers, records an audit event, and never changes stock',()=>{
  const state=ctx();
  const result=checkSerials('serial-register',{sku:'demo-101',serial:' unit-0007 ',note:' intake tray ',id:'event-one'},state);
  const saved=accept(result,state);
  assert.deepEqual(saved,{serial:'UNIT-0007',sku:'DEMO-101',status:'available',note:'intake tray',custodyNote:'',registeredAt:state.now,updatedAt:state.now,version:1,lastEventId:'event-one'});
  assert.deepEqual(result.op.lines,[{sku:'DEMO-101',serial:'UNIT-0007',from:null,to:'available',note:'intake tray'}]);
  assert.equal(state.items[0].count,24);
  assert.equal(checkSerials('serial-register',{sku:'DEMO-202',serial:'unit-0007'},state).status,409);
  assert.equal(checkSerials('other',null,state),null);
});
test('checkout, return, repair, restore and permanent retirement enforce reviewed versions',()=>{
  const state=ctx();
  accept(checkSerials('serial-register',{sku:'DEMO-101',serial:'0010'},state),state);
  state.now='2026-12-14T08:45:00Z';
  const checked=accept(checkSerials('serial-transition',e('0010','checkout',1,'Bench #2'),state),state);
  assert.equal(checked.status,'checked_out');
  assert.equal(checked.custodyNote,'Bench #2');
  assert.equal(checked.updatedAt,state.now);
  assert.equal(checked.registeredAt,'2026-12-14T08:30:00Z');
  assert.equal(checkSerials('serial-transition',e('0010','return',1),state).status,409);
  const returned=accept(checkSerials('serial-transition',e('0010','return',2,'Returned with kit'),state),state);
  assert.equal(returned.custodyNote,'');assert.equal(returned.status,'available');
  assert.equal(accept(checkSerials('serial-transition',e('0010','repair',3),state),state).status,'repair');
  assert.equal(accept(checkSerials('serial-transition',e('0010','restore',4),state),state).status,'available');
  accept(checkSerials('serial-transition',e('0010','repair',5),state),state);
  assert.equal(accept(checkSerials('serial-transition',e('0010','retire',6),state),state).status,'retired');
  assert.equal(checkSerials('serial-transition',e('0010','restore',7),state).status,409);
  assert.equal(state.items[0].count,24);
});
test('bad IDs, unknown SKUs, impossible transitions, bin assignment, and SKU retargeting are rejected',()=>{
  const state=ctx();
  for(const payload of [{sku:'missing',serial:'ok'},{sku:'DEMO-101',serial:'bad id'},{sku:'DEMO-101',serial:'ok',note:'hello\nworld'},{sku:'DEMO-101',serial:'ok',bin:'AISLE-1'}])
    assert.equal(checkSerials('serial-register',payload,state).status,422);
  assert.equal(checkSerials('serial-transition',e('0010','return',1),state).status,404);
  accept(checkSerials('serial-register',{sku:'DEMO-101',serial:'0010'},state),state);
  assert.equal(checkSerials('serial-transition',e('0010','retire',1),state).status,409);
  assert.equal(checkSerials('serial-transition',{...e('0010','checkout',1),sku:'DEMO-202'},state).status,409);
  assert.equal(checkSerials('serial-transition',e('0010','checkout',undefined),state).status,422);
});
