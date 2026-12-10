'use strict';
// Local chaos + schema + static-routing verification. Starts the real HTTP server.
const {spawn}=require('child_process'),fs=require('fs'),path=require('path');
const root=path.resolve(__dirname,'..'),port=3187,base=`http://127.0.0.1:${port}`;
const C={g:'\x1b[32m',r:'\x1b[31m',c:'\x1b[36m',z:'\x1b[0m'};let pass=0,fail=0;
function ok(n,v){console.log(`${v?C.g+'PASS':C.r+'FAIL'}${C.z} ${n}`);v?pass++:fail++}
async function req(method,p,body,raw=false){const r=await fetch(base+p,{method,headers:body===undefined?{}:{'content-type':'application/json'},body:body===undefined?undefined:(raw?body:JSON.stringify(body))});const t=await r.text();let j;try{j=JSON.parse(t)}catch{}return {status:r.status,body:j,text:t}}
(async()=>{
 const child=spawn(process.execPath,['server.js'],{cwd:root,env:{...process.env,PORT:String(port)},stdio:'ignore'});
 try{
  let ready=false;for(let i=0;i<60;i++){try{if((await fetch(base+'/api/health')).ok){ready=true;break}}catch{}await new Promise(r=>setTimeout(r,100))}ok('server boot',ready);if(!ready)throw Error('server failed to boot');
  let r=await req('POST','/api/decide','{bad',true);ok('malformed JSON safely returns 400',r.status===400);
  r=await req('POST','/api/compile',{text:42});ok('wrong compile field type safely returns 400',r.status===400);
  r=await req('POST','/api/compile',[]);ok('non-object compile payload safely returns 400',r.status===400);
  r=await fetch(base+'/api/decide',{method:'POST',body:'{}'});ok('missing Content-Type handled without 500',r.status===400);
  r=await req('POST','/api/decide','[]',true);ok('non-object decision payload safely returns 400',r.status===400);
  r=await req('POST','/api/decide','x'.repeat(2*1024*1024+1),true);ok('oversized request safely returns 400',r.status===400);
  r=await req('GET','/api/compile');ok('unsupported method safely returns 405',r.status===405);
  r=await req('POST','/api/compile',{text:'Hold if amount is more than 5000 taka'});ok('compile returns grader AST keys',r.status===200&&['when','then','stop','uncertain','notes'].every(k=>k in r.body));
  const n=JSON.parse(fs.readFileSync(path.join(root,'public/night0.json'))),start0=n.deliveries.find(x=>x.event.type==='SESSION_START').event,tx0=n.deliveries.find(x=>x.event.type==='TRANSFER').event;
  const sid='CHAOS-'+Date.now(),start=JSON.parse(JSON.stringify(start0));start.session_id=sid;start.seq=1;start.config.rules={version:'CHAOS',default:{decision:'APPROVE',reason:'NONE'},rules:[]};
  r=await req('POST','/api/decide',start);ok('default decision session initializes',r.status===200&&!('trace'in(r.body||{})));
  const ev=JSON.parse(JSON.stringify(tx0));ev.session_id=sid;ev.seq=2;ev.ts='2026-12-10T22:00:00+06:00';ev.received_at='2026-12-10T22:00:01+06:00';
  r=await req('POST','/api/decide',ev);ok('default grader response excludes debug trace',r.status===200&&!('trace'in(r.body||{})));
  ev.seq=3;ev.ts='2026-12-10T22:01:00+06:00';ev.received_at='2026-12-10T22:01:01+06:00';r=await req('POST','/api/decide?debug=true',ev);ok('debug response includes trace',r.status===200&&Array.isArray(r.body.trace));
  for(const [label,ts] of [['2026-02-30','2026-02-30T10:00:00+06:00'],['24:00:00','2026-12-10T24:00:00+06:00']]){const bad={...ev,seq:4,ts,received_at:ts};r=await req('POST','/api/decide',bad);ok(`${label} rejected with 400`,r.status===400)}
  const wrong={...ev,seq:4,amount:'not-a-number'};r=await req('POST','/api/decide',wrong);ok('wrong event field type rejected with 400',r.status===400);
  const burstSid='BURST40-'+Date.now(),bs=JSON.parse(JSON.stringify(start));bs.session_id=burstSid;r=await req('POST','/api/decide',bs);ok('40-burst session init',r.status===200);
  const requests=Array.from({length:40},(_,i)=>{const e=JSON.parse(JSON.stringify(tx0));e.session_id=burstSid;e.seq=i+2;e.ts=`2026-12-10T22:${String(i+1).padStart(2,'0')}:00+06:00`;e.received_at=`2026-12-10T22:${String(i+1).padStart(2,'0')}:01+06:00`;e.counterparty.account_id='CHAOS-X-'+i;e.amount=100;return req('POST','/api/decide',e)});
  const t=Date.now(),results=await Promise.all(requests),wall=Date.now()-t;ok(`40 concurrent same-account requests ${results.filter(x=>x.status===200).length}/40`,results.every(x=>x.status===200));console.log(`${C.c}METRIC chaos40_wall_ms=${wall}${C.z}`);
  const v=JSON.parse(fs.readFileSync(path.join(root,'vercel.json'))),staticFiles=['index.html','styles.css','app.js','three-bg.js','night0.json'];ok('Vercel static assets exist and remain outside API rewrite',staticFiles.every(f=>fs.existsSync(path.join(root,'public',f)))&&!v.rewrites.some(x=>x.source==='/:path*'));
  const apiFiles=['health','compile','decide','batch','state','reset','notfound'];ok('all seven Vercel API entrypoints exist',apiFiles.every(f=>fs.existsSync(path.join(root,'api',f+'.js'))));
  ok('no Three.js CDN/vendor runtime dependency',!fs.existsSync(path.join(root,'public/vendor/three.module.js'))&&!fs.readFileSync(path.join(root,'public/index.html'),'utf8').match(/https?:\/\//));
 } finally {child.kill('SIGTERM')}
 console.log(`\nCHAOS_RESULT ${pass} passed / ${fail} failed`);process.exit(fail?1:0)
})().catch(e=>{console.error(e);process.exit(1)});
