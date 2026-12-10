// Replays problem_set/Night_Watch_Night_0.json against lib/engine, honouring "ooo" waves
// (events of a wave are fired concurrently in the given order, 20ms apart).
const fs=require('fs'),path=require('path');
const {handle}=require('../lib/engine');
const night=JSON.parse(fs.readFileSync(path.join(__dirname,'../problem_set/Night_Watch_Night_0.json')));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
(async()=>{
  const D=night.deliveries; let pass=0,fail=0;
  const check=(d,r)=>{
    const exp=d.body; let ok=r.status===d.status;
    const diffs=[];
    for(const k of Object.keys(exp)){ if(k==='explanation')continue;
      if(!eq(exp[k],r.body[k])){ok=false;diffs.push(`${k}: exp ${JSON.stringify(exp[k])} got ${JSON.stringify(r.body[k])}`);} }
    if(r.status!==d.status) diffs.push(`status exp ${d.status} got ${r.status}`);
    ok?pass++:fail++; console.log(`${ok?'PASS':'FAIL'} seq ${d.event.seq} ${d.event.type}`+(diffs.length?'\n   '+diffs.join('\n   '):''));
  };
  let i=0;
  while(i<D.length){
    if(D[i].wave==='seq'){ const r=await handle(JSON.stringify(D[i].event)); check(D[i],r); i++; }
    else { const grp=[]; while(i<D.length&&D[i].wave!=='seq'){grp.push(D[i]);i++;}
      const ps=[]; for(const d of grp){ps.push(handle(JSON.stringify(d.event)).then(r=>check(d,r)));await sleep(20);} await Promise.all(ps); }
  }
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail?1:0);
})();
