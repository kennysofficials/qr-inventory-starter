import {test} from 'node:test';
import assert from 'node:assert/strict';
import {decodeRetailBarcode} from '../public/barcodes.js';
const codes=['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
const parity=['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL'];
const inverse=s=>s.replace(/[01]/g,c=>c==='0'?'1':'0');
function fixture(digits,{reverse=false,rotate=false,quiet=10,blur=0}={}){
  const n=digits.length===8?4:6;
  const left=digits.slice(-n*2,-n),right=digits.slice(-n);
  const a=[...left].map((d,i)=>n===6&&parity[Number(digits[0])][i]==='G'?[...inverse(codes[d])].reverse().join(''):codes[d]).join('');
  const b=[...right].map(d=>inverse(codes[d])).join('');
  const code='0'.repeat(quiet)+'101'+a+'01010'+b+'101'+'0'.repeat(quiet);
  let bars=[...code].flatMap((b,i)=>Array(Math.floor((i+1)*3.35)-Math.floor(i*3.35)).fill(b==='1'?24:222));
  if(reverse)bars=bars.reverse();
  if(blur)bars=bars.map((v,i)=>Math.round(v*.65+(bars[i-1]??v)*.175+(bars[i+1]??v)*.175));
  const width=rotate?90:bars.length,height=rotate?bars.length:90;
  const data=new Uint8ClampedArray(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const v=bars[rotate?y:x],i=(y*width+x)*4;
    data.set([v,v,v,255],i);
  }
  return {data,width,height};
}
test('reads EAN-13 in both directions and portrait with edge blur',()=>{
  for(const options of [{},{reverse:true},{rotate:true,blur:1},{rotate:true,reverse:true,blur:1}])
    assert.equal(decodeRetailBarcode(fixture('5901234123457',options)),'5901234123457');
});
test('reads EAN-8 and UPC-A retaining leading zero',()=>{
  assert.equal(decodeRetailBarcode(fixture('96385074')),'96385074');
  assert.equal(decodeRetailBarcode(fixture('0036000291452')),'036000291452');
});
test('rejects invalid check digits, cropped guards and uniform photos',()=>{
  assert.equal(decodeRetailBarcode(fixture('5901234123456')),undefined);
  assert.equal(decodeRetailBarcode(fixture('5901234123457',{quiet:0})),undefined);
  const uniform=fixture('5901234123457');uniform.data.fill(255);
  assert.equal(decodeRetailBarcode(uniform),undefined);
});
