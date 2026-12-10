'use strict';
// Live host verification: BASE=https://service.example node test/live.js
const BASE=(process.env.BASE||'http://localhost:3000').replace(/\/$/,'');
const C={green:'\x1b[32m',red:'\x1b[31m',cyan:'\x1b[36m',dim:'\x1b[2m',reset:'\x1b[0m',bold:'\x1b[1m'};
const J=async(method,path,body,headers={})=>{const r=await fetch(BASE+path,{method,headers:{...(body!==undefined?{'content-type':'application/json'}:{}),...headers},body:body===undefined?undefined:(typeof body==='string'?body:JSON.stringify(body))});const t=await r.text();let j=null;try{j=JSON.parse(t)}catch{}return{s:r.status,j,t,r}};
(async()=>{let pass=0,fail=0;const ok=(name,condition)=>{const good=!!condition;console.log(`${good?C.green+C.bold+' PASS ':C.red+C.bold+' FAIL '}${C.reset}${name}`);good?pass++:fail++};
 for(const [p,ct] of [['/','text/html'],['/styles.css','text/css'],['/app.js','javascript'],['/three-bg.js','javascript'],['/night0.json','application/json']]){const r=await fetch(BASE+p);ok(`GET ${p} → ${r.status}`,r.status===200&&(r.headers.get('content-type')||'').includes(ct))}
 let r=await J('GET','/api/health');ok('GET /api/health',r.s===200&&r.j?.status==='ok');
 r=await J('GET','/api/compile');ok('GET /api/compile → 405',r.s===405);
 r=await J('POST','/api/reset',{});ok('POST /api/reset (200 or protected 401)',r.s===200||r.s===401);
 r=await J('POST','/api/compile',{text:'Hold the transfer if the amount is more than 5000 taka'});ok('POST /api/compile strict AST envelope',r.s===200&&r.j&&'when'in r.j&&'then'in r.j&&'stop'in r.j);
 r=await J('POST','/api/compile','{bad');ok('malformed compile JSON → 400',r.s===400);
 r=await J('POST','/api/decide','{bad');ok('malformed decision JSON → 400',r.s===400);
 const n=await (await fetch(BASE+'/night0.json')).json();const start0=n.deliveries.find(x=>x.event.type==='SESSION_START').event;
 const sid='LIVE-'+Date.now(),start=JSON.parse(JSON.stringify(start0));start.session_id=sid;start.seq=1;
 r=await J('POST','/api/decide',start);ok('default SESSION_START',r.s===200&&!('trace'in(r.j||{})));
 const sample=JSON.parse(JSON.stringify(n.deliveries.find(x=>x.event.type==='TRANSFER').event));sample.session_id=sid;sample.seq=2;sample.ts='2026-12-10T22:00:00+06:00';sample.received_at='2026-12-10T22:00:01+06:00';
 r=await J('POST','/api/decide',sample);ok('default decision has no debug trace',r.s===200&&!('trace'in(r.j||{})));
 sample.seq=3;sample.ts='2026-12-10T22:01:00+06:00';sample.received_at='2026-12-10T22:01:01+06:00';r=await J('POST','/api/decide?debug=true',sample);ok('debug decision endpoint',r.s===200&&Array.isArray(r.j?.trace));
 const invalid=JSON.parse(JSON.stringify(sample));invalid.seq=4;invalid.ts='2026-02-30T10:00:00+06:00';invalid.received_at=invalid.ts;r=await J('POST','/api/decide',invalid);ok('invalid calendar date 2026-02-30 → 400',r.s===400);
 invalid.ts='2026-12-10T24:00:00+06:00';invalid.received_at=invalid.ts;r=await J('POST','/api/decide',invalid);ok('invalid clock hour 24:00:00 → 400',r.s===400);
 const wrong=JSON.parse(JSON.stringify(sample));wrong.seq=4;wrong.amount='one thousand';r=await J('POST','/api/decide',wrong);ok('wrong field type → 400',r.s===400);
 r=await J('POST','/api/batch',{deliveries:n.deliveries});ok('POST /api/batch Night 0',r.s===200&&Array.isArray(r.j?.results)&&r.j.results.length===n.deliveries.length);
 r=await J('GET','/api/state');ok('GET /api/state',r.s===200&&r.j&&Array.isArray(r.j.sessions));
 const bs='BURST-'+Date.now(),bstart=JSON.parse(JSON.stringify(start0));bstart.session_id=bs;bstart.seq=1;bstart.config.rules={version:'LIVE',default:{decision:'APPROVE',reason:'NONE'},rules:[]};
 r=await J('POST','/api/decide',bstart);ok('burst session init',r.s===200);
 const template=JSON.parse(JSON.stringify(sample));const reqs=Array.from({length:20},(_,i)=>{const ev=JSON.parse(JSON.stringify(template));ev.session_id=bs;ev.seq=i+2;ev.ts=`2026-12-10T22:${String(i+2).padStart(2,'0')}:00+06:00`;ev.received_at=`2026-12-10T22:${String(i+2).padStart(2,'0')}:01+06:00`;ev.counterparty.account_id='LIVE-X-'+i;ev.amount=100;return J('POST','/api/decide',ev)});
 const t=Date.now(),out=await Promise.all(reqs),lat=Date.now()-t;ok(`20-request concurrent burst ${out.filter(x=>x.s===200).length}/20`,out.every(x=>x.s===200));console.log(`${C.cyan}LATENCY${C.reset} burst_wall_ms=${lat}`);
 console.log(`\n${C.bold}LIVE_RESULT${C.reset} ${C.green}${pass} passed${C.reset} / ${fail?C.red:''}${fail} failed${C.reset}; burst_wall_ms=${lat}`);process.exit(fail?1:0)
})().catch(e=>{console.error(C.red+'LIVE_FATAL'+C.reset,e);process.exit(1)});
