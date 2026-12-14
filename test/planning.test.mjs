import test from 'node:test';
import assert from 'node:assert/strict';
import {checkPlanning,binVersion} from '../modules/planning.mjs';
import {usageTrends} from '../public/planning.js';

const key='BOX|A1';
function fixture({available=12}={}){
  const ctx={items:[{sku:'BOX',count:20}],ops:{cycleCounts:Object.create(null)},journal:[],
    now:'2026-03-15T12:00:00Z',stock:()=>12,available:()=>available};
  function post(action,body={}) {
    const verdict=checkPlanning(action,body,ctx);
    if(verdict?.op){
      for(const {collection,key,value} of verdict.op.writes)ctx.ops[collection][key]=value;
      ctx.journal.push({kind:'operation',action,at:ctx.now,effects:verdict.op.effects});
    }
    return verdict;
  }
  function schedule(cadence=14){
    return post('cycle.schedule',{sku:'box',bin:'a1',due:'2026-03-01',cadence});
  }
  return {ctx,post,schedule};
}
test('blind count stays hidden until entered and next due preserves cadence',()=>{
  const {ctx,post,schedule}=fixture();
  assert.equal(checkPlanning('noop',{},{}),null);
  assert.ok(schedule().op);
  assert.ok(post('cycle.start',{cycleId:key}).op);
  assert.equal('expected' in ctx.ops.cycleCounts[key],false);
  assert.equal(post('cycle.commit',{cycleId:key}).status,409);
  assert.equal(post('cycle.review',{cycleId:key,count:9}).op.effects.length,0);
  assert.equal(ctx.ops.cycleCounts[key].expected,12);
  assert.equal(post('cycle.commit',{cycleId:key,reviewToken:'wrong'}).status,409);
  const reviewToken=ctx.ops.cycleCounts[key].reviewToken;
  const {op}=post('cycle.commit',{cycleId:key,reviewToken});
  assert.deepEqual(op.effects,[{sku:'BOX',bin:'A1',delta:-3}]);
  assert.equal(op.writes[0].value.due,'2026-03-29');
  assert.equal(op.writes[0].value.status,'scheduled');
  assert.equal(post('cycle.commit',{cycleId:key,reviewToken}).status,409);
});
test('after entry, same-bin intervening changes invalidate count even when net stock is unchanged',()=>{
  const {ctx,post,schedule}=fixture();
  schedule(); post('cycle.start',{cycleId:key});
  ctx.journal.push({kind:'transfer',sku:'BOX',quantity:1,fromBin:'Y2',toBin:'Y3'});
  assert.equal(binVersion(ctx.journal,'BOX','A1'),0);
  post('cycle.review',{cycleId:key,count:12});
  for(const delta of [1,-1]) ctx.journal.push({kind:'operation',effects:[{sku:'BOX',bin:'A1',delta}]});
  const reviewToken=ctx.ops.cycleCounts[key].reviewToken;
  assert.equal(post('cycle.commit',{cycleId:key,reviewToken}).status,409);
  assert.ok(post('cycle.reset',{cycleId:key}).op);
  assert.equal('expected' in ctx.ops.cycleCounts[key],false);
});
test('legacy starting-bin movement blocks reveal; reserved stock cannot be counted out',()=>{
  const {ctx,post,schedule}=fixture({available:1});
  assert.equal(post('cycle.schedule',{sku:'BOX',bin:'A1',due:'2026-02-31',cadence:0}).status,422);
  schedule(0);post('cycle.start',{cycleId:key});
  ctx.journal.push({kind:'receive',lines:[{sku:'BOX',bin:'A1',received:1}]});
  assert.equal(post('cycle.review',{cycleId:key,count:9}).status,409);
  post('cycle.reset',{cycleId:key});post('cycle.start',{cycleId:key});post('cycle.review',{cycleId:key,count:9});
  assert.match(post('cycle.commit',{cycleId:key,reviewToken:ctx.ops.cycleCounts[key].reviewToken}).error,/reserved/);
  post('cycle.reset',{cycleId:key});post('cycle.start',{cycleId:key});post('cycle.review',{cycleId:key,count:12});
  assert.equal(post('cycle.commit',{cycleId:key,reviewToken:ctx.ops.cycleCounts[key].reviewToken}).op.writes[0].value.status,'completed');
});
test('trend excludes undo pairs, transfers, operational decreases and expired history',()=>{
  const at='2026-03-15T12:00:00Z';
  const e=(id,delta,kind='adjust',more={})=>({id,sku:'BOX',delta,kind,at,...more});
  const result=usageTrends([{sku:'BOX',count:1,minimum:2},{sku:'PAD',count:1,minimum:4}],[
    e('usage',-30),e('undone',-40),e('undo',40,'undo',{undoOf:'undone'}),e('move',-70,'transfer'),
    e('count',-6,'operation',{action:'cycle.commit'}),e('lost',-5,'adjust',{reason:'damaged'}),e('old',-50,'adjust',{at:'2025-12-01T12:00Z'})
  ],{now:at,supplierItems:{s1:{sku:'BOX',leadDays:4}},leadDays:15});
  assert.deepEqual(result.map(r=>[r.sku,r.units,r.daily,r.lead,r.leadSource,r.target,r.suggestion]),[
    ['BOX',30,1,4,'supplier',4,3],['PAD',0,0,15,'fallback',4,3]
  ]);
});

test('trend counts fulfilled outbound picks and nets available quantity and still-open inbound only',()=>{
  const at='2026-03-15T12:00:00Z';
  const [item]=usageTrends([{sku:'BOX',count:10,available:4,minimum:20}],[
    {id:'p',kind:'operation',action:'fulfill',at,effects:[{sku:'BOX',bin:'A1',delta:-30}]},
    {id:'q',kind:'operation',action:'quarantine',at,effects:[{sku:'BOX',bin:'A1',delta:-100}]}
  ],{now:at,purchaseOrders:[
    {status:'open',lines:[{sku:'BOX',ordered:12,received:3}]},
    {status:'draft',lines:[{sku:'BOX',ordered:11,received:0}]},
    {status:'received',lines:[{sku:'BOX',ordered:4,received:4}]}
  ]});
  assert.deepEqual([item.units,item.available,item.inbound,item.target,item.suggestion],[30,4,9,20,7]);
});
