import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkPicking} from '../modules/picking.mjs';

const id='e362f51c-967d-4268-bccb-f65593e93a79';
const line={sku:'A',bin:'A-1',quantity:6};
function setup(){
  const reservations={};
  const ctx={items:[{sku:'A'},{sku:'B'}],ops:{reservations},now:'2026-12-14T06:00:00Z',aliases:{'00036000291452':'A'},available:()=>7,stock:()=>8};
  function request(action,body){
    const checked=checkPicking(action,{reservationId:id,...body},ctx);
    for(const write of checked?.op?.writes??[])reservations[write.key]=write.value;
    return checked;
  }
  return {request,reservations,ctx};
}

test('reserving and picking do not deduct; partial departure deducts only actual and releases remainder',()=>{
  const {request,reservations}=setup();
  let r=request('reserve',{reference:'Order A',lines:[line]});
  assert.deepEqual(r.op.effects,[]);assert.equal(reservations[id].status,'active');
  r=request('pick',{...line,scan:'036000291452',picked:4,expectedPicked:0});
  assert.deepEqual(r.op.effects,[]);assert.equal(reservations[id].lines[0].picked,4);
  r=request('fulfill',{lines:[{...line,actual:3,expectedPicked:4}]});
  assert.deepEqual(r.op.effects,[{sku:'A',bin:'A-1',delta:-3}]);
  assert.equal(reservations[id].status,'fulfilled');assert.equal(reservations[id].lines[0].shortage,3);
  assert.equal(reservations[id].lines[0].released,3);
  assert.equal(request('fulfill',{lines:[line]}).status,409);
});
test('rejects duplicate or insufficient SKU-bin reservations and wrong scans',()=>{
  const {request}=setup();
  assert.equal(request('reserve',{reference:'X',lines:[line,line]}).status,422);
  assert.equal(request('reserve',{reference:'X',lines:[{...line,quantity:8}]}).status,409);
  request('reserve',{reference:'X',lines:[line]});
  assert.equal(request('pick',{...line,scan:'B',picked:4,expectedPicked:0}).status,422);
  assert.equal(request('pick',{...line,scan:'A',picked:7,expectedPicked:0}).status,422);
  assert.equal(request('pick',{...line,scan:'A',picked:4,expectedPicked:1}).status,409);
});
test('departure must confirm a current pick and cannot exceed its recorded count',()=>{
  const {request}=setup();
  request('reserve',{reference:'X',lines:[line]});
  request('pick',{...line,scan:'A',picked:3,expectedPicked:0});
  assert.equal(request('fulfill',{lines:[{...line,actual:4,expectedPicked:3}]}).status,422);
  assert.equal(request('fulfill',{lines:[{...line,actual:2,expectedPicked:2}]}).status,409);
  assert.equal(request('fulfill',{lines:[{...line,actual:0,expectedPicked:3}]}).status,422);
  assert.equal(request('release',{}).status,422);
  assert.deepEqual(request('release',{reason:'Put stock back'}).op.effects,[]);
});
test('unrelated actions can be handled by another module',()=>{
  assert.equal(checkPicking('dashboard',{},{}),null);
});
