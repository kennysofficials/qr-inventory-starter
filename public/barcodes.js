const LEFT = ['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
const OTHER = LEFT.map(p=>[...p].reverse().map(v=>v==='1'?'0':'1').join(''));
const PARITY = ['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL'];
const lengths = s => [...s.matchAll(/0+|1+/g)].map(g=>g[0].length);
const lp = LEFT.map(lengths), gp = OTHER.map(lengths);
const distance = (run, pattern, units) => {
  const scale=run.reduce((a,b)=>a+b,0)/units;
  return run.reduce((sum,n,i)=>sum+Math.abs(n/scale-pattern[i]),0);
};
function countDigits(runs, offset, number, allowG) {
  let digits='', parity='';
  for(let i=0;i<number;i++){
    const chunk=runs.slice(offset+i*4,offset+i*4+4);
    let best=Infinity, runner=Infinity, digit, type;
    for(const [p,key] of allowG ? [[lp,'L'],[gp,'G']] : [[lp,'L']]){
      p.forEach((v,n)=>{
        const error=distance(chunk,v,7);
        if(error<best){runner=best;best=error;digit=n;type=key;}else runner=Math.min(runner,error);
      });
    }
    if(best>1.8 || runner-best<0.24)return;
    digits+=digit;parity+=type;
  }
  return {digits,parity};
}
const checksum = value => [...value].reverse().reduce((s,n,i)=>s+Number(n)*(i%2===0?1:3),0)%10===0;
function readRuns(runs, i, n) {
  const mid=i+3+n*4, end=mid+5+n*4;
  if(end+3>=runs.length || i===0)return;
  const total=runs.slice(i,end+3).reduce((a,b)=>a+b,0), unit=total/(n===4?67:95);
  if(unit<1.05 || Math.min(runs[i-1],runs[end+3])<unit*4.5)return;
  for(const [at,len] of [[i,3],[mid,5],[end,3]]){
    const guard=runs.slice(at,at+len);
    if(guard.some(w=>w/unit<.48||w/unit>1.65))return;
  }
  const left=countDigits(runs,i+3,n,n===6), right=countDigits(runs,mid+5,n,false);
  if(!left||!right)return;
  const first=n===6?PARITY.indexOf(left.parity):0;
  if(first<0)return;
  const value=(n===6?String(first):'')+left.digits+right.digits;
  if(!checksum(value))return;
  return value.length===13&&value[0]==='0'?value.slice(1):value;
}
function decodeLine(gray, threshold){
  let runs=[0], black=false;
  for(const v of gray){
    const next=v<threshold;
    if(next!==black){runs.push(0); black=next;}
    runs[runs.length-1]++;
  }
  if(black)runs.push(0);
  for(const r of [runs,[...runs].reverse()]){
    for(let i=1;i<r.length;i+=2){
      const value=readRuns(r,i,6)||readRuns(r,i,4);
      if(value)return value;
    }
  }
}
export function decodeRetailBarcode({data,width,height}){
  // Sample rows and columns near center; two lines must agree to avoid
  // treating unrelated artwork or a cropped guard as an inventory code.
  const seen=new Map();
  for(const vertical of [false,true]){
    const across=vertical?height:width, depth=vertical?width:height, visited=new Set();
    if(across<70)continue;
    for(const fraction of [.5,.43,.57,.36,.64,.28,.72,.19,.81]){
      const row=Math.min(depth-1,Math.floor(depth*fraction));
      if(visited.has(row))continue;
      visited.add(row);
      const gray=new Uint8Array(across);
      let lo=255,hi=0;
      for(let j=0;j<across;j++){
        const i=(vertical?j*width+row:row*width+j)*4;
        const v=(data[i]*77+data[i+1]*150+data[i+2]*29)>>8;
        gray[j]=v;lo=Math.min(lo,v);hi=Math.max(hi,v);
      }
      if(hi-lo<48)continue;
      const result=decodeLine(gray,(lo+hi)*.5)||decodeLine(gray,lo+(hi-lo)*.62);
      if(result){const votes=(seen.get(result)||0)+1; if(votes>=2)return result;seen.set(result,votes);}
    }
  }
}
export function createDecoder(){
  let detector;
  const init=(async()=>{
    try{
      const Detector=globalThis.BarcodeDetector;
      if(typeof Detector!=='function')return;
      const formats=typeof Detector.getSupportedFormats==='function'?await Detector.getSupportedFormats():['qr_code','ean_13','ean_8','upc_a','upc_e','code_128'];
      if(formats.length) detector=new Detector({formats:formats.filter(f=>f!=='unknown')});
    }catch{/* Decoder remains fully local. */}
  })();
  let canvas,ctx;
  return async (image,w,h,limit=900)=>{
    if(!w||!h)return;
    await init;
    const scale=Math.min(1,limit/Math.max(w,h));
    if(!canvas){canvas=document.createElement('canvas');ctx=canvas.getContext('2d',{willReadFrequently:true});}
    const width=Math.max(1,Math.round(w*scale)), height=Math.max(1,Math.round(h*scale));
    if(canvas.width!==width)canvas.width=width;
    if(canvas.height!==height)canvas.height=height;
    ctx.drawImage(image,0,0,width,height);
    if(detector){
      try{
        const results=await detector.detect(canvas);
        const value=(results.find(r=>r.format==='qr_code')||results.find(r=>r.rawValue))?.rawValue;
        if(value)return value;
      }catch{ /* Local fallback covers Safari and unsupported sources. */ }
    }
    const pixels=ctx.getImageData(0,0,width,height);
    const qr=globalThis.jsQR?.(pixels.data,width,height,{inversionAttempts:'dontInvert'})?.data;
    if(qr)return qr;
    return decodeRetailBarcode(pixels);
  };
}
