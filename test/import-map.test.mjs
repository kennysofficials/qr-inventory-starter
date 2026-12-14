import test from 'node:test';
import assert from 'node:assert/strict';
import {readCsvSource,guessImportMapping,previewMappedImport,exportImportErrors} from '../public/import-map.js';
import {parseInventory} from '../csv.mjs';
const m={sku:0,name:1,count:2};

test('maps reordered headings with BOM, empty lines and RFC commas and quotes',()=>{
  const source=readCsvSource('\uFEFFProduct Name,Quantity,Unused,Item Code\r\n"Blue, 6"" strap",0,ignore,0031\r\n\r\nLabel,12,skip,xy-3');
  assert.deepEqual(guessImportMapping(source.headings),{sku:3,name:0,count:1});
  const preview=previewMappedImport(source,guessImportMapping(source.headings));
  assert.deepEqual(preview.bad,[]);
  assert.deepEqual(preview.rows.map(x=>x.sourceLine),[2,4]);
  assert.deepEqual(parseInventory(preview.csv),[{sku:'0031',name:'Blue, 6" strap',count:0},{sku:'XY-3',name:'Label',count:12}]);
});
test('reports all invalid, duplicated and conflicting rows with physical source line numbers',()=>{
  const source=readCsvSource('sku,name,count,status\r\nA,"Two\r\nlines",1,x\r\n\r\na,Good,01,y\r\nDEMO-101,Overwrite,3,ignored\r\n4006381333931,Barcode,0,ignored\r\nBAD ID,"=BAD",4');
  const preview=previewMappedImport(source,m,{items:[{sku:'DEMO-101',aliases:['4006381333931']}]});
  assert.equal(preview.csv,null);assert.deepEqual(preview.bad.map(r=>r.sourceLine),[2,5,6,7,8]);
  assert.match(preview.bad[0].errors.join(' '),/plain text.*Duplicate SKU/);
  assert.match(preview.bad[1].errors.join(' '),/zeroes.*Duplicate SKU/);
  assert.match(preview.bad[2].errors.join(' '),/already exists/);
  assert.match(preview.bad[3].errors.join(' '),/supplier barcode/);
  assert.match(preview.bad[4].errors.join(' '),/Expected 4 columns/);
  assert.match(exportImportErrors(preview),/"8","5","BAD ID"/);
});
test('malformed CSV and mapping are recoverable before any writes',()=>{
  assert.throws(()=>readCsvSource('sku,name,count\nA,"bad"x,0'),/closing quote.*line 2/i);
  assert.throws(()=>readCsvSource('sku,name,count\nA,"bad\nrow'),/unclosed.*line 3/i);
  assert.throws(()=>readCsvSource('sku,name,count\nA,b"ad,0'),/Unexpected quote.*line 2/i);
  assert.throws(()=>readCsvSource('sku,name,count'),/between 1 and 300/);
  const source=readCsvSource('sku,Item Code,name,count\nAAA,BBB,Text,3');
  assert.equal(guessImportMapping(source.headings).sku,0);
  assert.throws(()=>previewMappedImport(source,{sku:0,name:0,count:3}),/different source heading/);
});
test('rechecks the 300-row and 2,000-SKU limits and spreadsheet-safe diagnostic output',()=>{
  const lines=Array.from({length:301},(_,i)=>'X'+i+',OK,0').join('\r\n');
  assert.throws(()=>readCsvSource('sku,name,count\r\n'+lines),/between 1 and 300/);
  const source=readCsvSource('sku,name,count\n=Nefarious,Okay,4');
  const preview=previewMappedImport(source,m,{items:Array.from({length:2000},(_,i)=>({sku:'EX'+i}))});
  assert.match(preview.errors.join(' '),/2,000/);
  assert.match(exportImportErrors(preview),/"'=NEFARIOUS"/);
});
