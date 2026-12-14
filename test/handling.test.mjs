import test from 'node:test';
import assert from 'node:assert/strict';
import {checkHandling,QUARANTINE_BIN as hold} from '../modules/handling.mjs';

function environment(){
  const rows={A:{sku:'A',count:14,bins:{MAIN:10,[hold]:4}}, B:{sku:'B',count:20,bins:{MAIN:20}}, KIT:{sku:'KIT',count:0,bins:{}}, NEXT:{sku:'NEXT',count:0,bins:{}}};
  const kits={}, reservations={A:2};
  const stock=(sku,bin)=>rows[sku]?.bins[bin]??0;
  const ctx={items:Object.values(rows),ops:{kits},journal:[],stock,available:(sku,bin)=>bin===hold?0:stock(sku,bin)-(bin==='MAIN'?(reservations[sku]??0):0)};
  const check=(action,body)=>checkHandling(action,body,ctx);
  const apply=(action,body)=>{
    const result=check(action,body);
    assert.ok(result?.op,JSON.stringify(result));
    for(const {sku,bin,delta} of result.op.effects){rows[sku].bins[bin]=stock(sku,bin)+delta;rows[sku].count+=delta;}
    for(const {collection,key,value} of result.op.writes)ctx.ops[collection][key]=value;
    return result.op;
  };
  return {rows,kits,reservations,stock,ctx,check,apply};
}

test('inspection return adds external stock while damage transfers existing stock only',()=>{
  const {check,apply,rows,stock}=environment();
  assert.equal(check('unrelated',{}),null);
  apply('return',{sku:'A',bin:'MAIN',quantity:2,disposition:'inspect'});
  assert.equal(stock('A',hold),6);
  assert.equal(stock('A','MAIN'),10);
  assert.equal(rows.A.count,16);
  apply('damage',{sku:'A',bin:'main',quantity:3});
  assert.equal(stock('A',hold),9);
  assert.equal(stock('A','MAIN'),7);
  assert.equal(rows.A.count,16);
  assert.equal(check('damage',{sku:'A',bin:'MAIN',quantity:6}).status,409);
  assert.equal(check('damage',{sku:'A',bin:hold,quantity:1}).status,422);
});

test('sellable return, inspection release, and write-off distinguish sellable and held stock',()=>{
  const {check,apply,rows,stock}=environment();
  assert.equal(check('return',{sku:'A',bin:hold,quantity:1,disposition:'sellable'}).status,422);
  apply('return',{sku:'A',bin:'main',quantity:2,disposition:'sellable'});
  apply('restock',{sku:'A',bin:'main',quantity:3});
  assert.equal(stock('A','MAIN'),15);
  assert.equal(stock('A',hold),1);
  assert.equal(rows.A.count,16);
  assert.equal(check('restock',{sku:'A',bin:'MAIN',quantity:2}).status,409);
  apply('writeoff',{sku:'A',bin:hold,quantity:1,reason:'Scrapped'});
  assert.equal(stock('A',hold),0);
  assert.equal(rows.A.count,15);
  assert.equal(check('writeoff',{sku:'A',bin:'MAIN',quantity:14}).status,409);
});

test('kit assembly and disassembly are atomic and retain the recipe after the last disassembly',()=>{
  const {check,apply,rows,kits,stock,reservations}=environment();
  const recipe={sku:'KIT',components:[{sku:'A',quantity:2},{sku:'B',quantity:3}]};
  apply('kit_recipe',recipe);
  assert.equal(check('kit_assemble',{sku:'KIT',bin:'MAIN',quantity:5}).status,409);
  assert.equal(stock('A','MAIN'),10);
  assert.equal(stock('B','MAIN'),20);
  apply('kit_assemble',{sku:'KIT',bin:'main',quantity:3});
  assert.equal(stock('A','MAIN'),4);
  assert.equal(stock('B','MAIN'),11);
  assert.equal(rows.KIT.count,3);
  assert.equal(kits.KIT.balance,3);
  reservations.KIT=1;
  assert.equal(check('kit_disassemble',{sku:'KIT',bin:'MAIN',quantity:3}).status,409);
  reservations.KIT=0;
  assert.equal(check('kit_disassemble',{sku:'KIT',bin:'ELSEWHERE',quantity:1}).status,409);
  apply('kit_disassemble',{sku:'KIT',bin:'main',quantity:3});
  assert.equal(stock('A','MAIN'),10);
  assert.equal(stock('B','MAIN'),20);
  assert.equal(rows.KIT.count,0);
  assert.equal(kits.KIT.balance,0);
  assert.equal(check('kit_recipe',{...recipe,components:[{sku:'A',quantity:1}]}).status,409);
});

test('kit recipes exclude nested, cyclic, repeated and non-catalog components',()=>{
  const {check,apply}=environment();
  const make=(sku,parts)=>({sku,components:parts.map(sku=>({sku,quantity:1}))});
  assert.equal(check('kit_recipe',make('KIT',['KIT'])).status,422);
  assert.equal(check('kit_recipe',make('KIT',['A','A'])).status,422);
  assert.equal(check('kit_recipe',make('KIT',['UNKNOWN'])).status,422);
  assert.equal(check('kit_recipe',make('A',['B'])).status,409);
  apply('kit_recipe',make('KIT',['A']));
  assert.equal(check('kit_recipe',make('NEXT',['KIT'])).status,422);
  apply('kit_recipe',make('KIT',['NEXT']));
  assert.equal(check('kit_recipe',make('NEXT',['B'])).status,422);
  assert.equal(check('kit_assemble',{sku:'KIT',bin:hold,quantity:1}).status,422);
});

test('manually added kit stock does not imply assembled balance and overflow is rejected',()=>{
  const {check,apply,rows}=environment();
  apply('kit_recipe',{sku:'KIT',components:[{sku:'A',quantity:2}]});
  rows.KIT.count=3;rows.KIT.bins.MAIN=3;
  assert.equal(check('kit_disassemble',{sku:'KIT',bin:'MAIN',quantity:1}).status,409);
  assert.equal(check('return',{sku:'A',quantity:9999999,disposition:'inspect'}).status,409);
  assert.equal(check('kit_assemble',{sku:'KIT',bin:'MAIN',quantity:0}).status,422);
  assert.equal(check('damage',{sku:'A',bin:'invalid bin',quantity:1}).status,422);
});
