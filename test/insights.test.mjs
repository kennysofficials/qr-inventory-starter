import test from 'node:test';
import assert from 'node:assert/strict';
import { filterHistory, reorderItems, toCsv } from '../public/insights.js';

test('movement filters combine local inclusive dates, reason and SKU case-insensitively', () => {
  const local=(d,h)=>new Date(2026,6,d,h).toISOString();
  const old = { id:'1', sku:'KEY-10', at:local(3,23), reason:'Count correction' };
  const morning = { id:'2', sku:'KEY-100', at:local(4,0), reason:'Count correction' };
  const night = { id:'3', lines:[{sku:'KEY-10',reason:'count Correction'}], at:local(4,23) };
  const different = { id:'4', sku:'KEY-10', at:local(4,10), reason:'Arrival' };
  const entries = [old, morning, different, night];
  const filters = {sku:' key-10 ',reason:'correction',from:'2026-07-04',to:'2026-07-04'};
  assert.deepEqual(filterHistory(entries, filters).map(x=>x.id), ['3','2']);
  assert.deepEqual(entries.map(x=>x.id), ['1','2','4','3']);
  assert.deepEqual(filterHistory(entries, {...filters,from:'2026-07-05'}), []);
});

test('reorder includes equality but excludes disabled and unset stock thresholds', () => {
  const low = {sku:'B',count:0,minimum:3};
  const equal = {sku:'A',count:5,minimum:5};
  assert.deepEqual(reorderItems([
    equal, {sku:'C',count:6,minimum:5}, {sku:'D',count:0,minimum:0},
    {sku:'E',count:0}, low
  ]), [low, equal]);
});

test('CSV protects formula-shaped text including padded cells and preserves genuine negative numbers', () => {
  const csv = toCsv([['=1+1','  +2','\ttext','@x','\nnew','\uFEFF-5','＝bad',-5,'test "quoted", string']]);
  assert.equal(csv, "\"'=1+1\",\"'  +2\",\"'\ttext\",\"'@x\",\"'\nnew\",\"'\uFEFF-5\",\"'＝bad\",\"-5\",\"test \"\"quoted\"\", string\"\r\n");
});
