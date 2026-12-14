import {test} from 'node:test';
import assert from 'node:assert/strict';
import {dashboardSummary,dashboardMovements} from '../public/dashboard.js';
const now=Date.parse('2026-12-14T09:00:00Z');
test('dashboard reads confirmed availability, per-line PO estimates and actionable counts',()=>{
 const s=dashboardSummary({items:[{sku:'A',count:10,available:0,reserved:6,quarantined:4,minimum:0},{sku:'B',count:3,available:3,minimum:4}],ops:{
  reservations:{r:{status:'active',lines:[{quantity:4,picked:4},{quantity:2,picked:1}]}},
  purchaseOrders:{a:{status:'open',openedAt:'2026-12-10',lines:[{ordered:5,received:4,leadDays:2},{ordered:5,received:5,leadDays:0}]},b:{status:'open',openedAt:'2026-12-13',lines:[{ordered:5,received:0,leadDays:1}]}},
  cycleCounts:{e:{due:'2026-12-14',status:'scheduled'},f:{due:'2026-12-15',status:'review'},g:{due:'2026-12-13',status:'completed'}}
 }},now);
 assert.deepEqual(s.totals,[13,3,6,4]);assert.deepEqual(s.low.map(i=>i.sku),['A','B']);assert.equal(s.hold.length,1);
 assert.equal(s.picks[0].remaining,1);assert.equal(s.orders.length,1);assert.equal(s.orders[0].late.length,1);assert.equal(s.counts.length,2);
});
test('movement buckets use UTC calendar boundaries and count verified receipts/departures only',()=>{
 const r=dashboardMovements([
  {kind:'receive',at:'2026-12-08T00:00:00Z',lines:[{received:5}]},
  {kind:'receive',at:'2026-12-07T23:59:59Z',lines:[{received:5}]},
  {kind:'operation',action:'receivePurchaseOrder',at:'2026-12-14T08:00:00Z',effects:[{delta:8}]},
  {kind:'operation',action:'receivePacks',at:'2026-12-13T23:59:59Z',effects:[{delta:3}]},
  {kind:'operation',action:'fulfill',at:'2026-12-14T00:00:00Z',effects:[{delta:-2}]},
  {kind:'transfer',at:'2026-12-14T00:00:00Z',effects:[{delta:99},{delta:-99}]},
  {kind:'adjust',at:'2026-12-14T00:00:00Z',delta:-99},
  {kind:'operation',action:'fulfill',at:'2026-12-14T10:00:00Z',effects:[{delta:-10}]}
 ],7,now);
 assert.deepEqual(r[0],{day:'2026-12-08',received:5,departed:0});
 assert.deepEqual(r.at(-2),{day:'2026-12-13',received:3,departed:0});
 assert.deepEqual(r.at(-1),{day:'2026-12-14',received:8,departed:2});
});
