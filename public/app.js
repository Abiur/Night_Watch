'use strict';
const $=id=>document.getElementById(id);let toastT;
function toast(m,info){const t=$('toast');t.textContent=m;t.className='toast show'+(info?' info':'');clearTimeout(toastT);toastT=setTimeout(()=>t.className='toast',3500)}
// Central fetch: relative URLs only; returns {ok,status,data}; toasts on network/5xx errors (unless quiet).
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
// Retries cold-start / transient failures (network error, 502/503/504) with backoff; decide is idempotent (duplicate seq returns same result).
async function fetchRetry(path,init,tries,timeout){let last;for(let i=0;i<tries;i++){const ctl=new AbortController(),to=setTimeout(()=>ctl.abort(),timeout||25000);
  try{const r=await fetch(path,Object.assign({},init,{signal:ctl.signal}));clearTimeout(to);if([502,503,504].includes(r.status)&&i<tries-1){last=r;await sleep(900*(i+1));continue}return r}
  catch(e){clearTimeout(to);last=e;if(i<tries-1)await sleep(900*(i+1))}}if(last instanceof Error||!last)throw last||new Error('net');return last}
// Browser-mode fallback: public/engine-local.js is the same engine/compiler/routing bundled for the browser.
// Used when the page is opened from file://, hosted statically without /api, or the backend is unreachable.
let LOCAL=location.protocol==='file:';
async function localApi(path,opt){const b=opt.body===undefined?undefined:(typeof opt.body==='string'?opt.body:JSON.stringify(opt.body));
  const r=await window.NWLocal.call(opt.method||'GET',path,b,/[?&]debug=true/.test(path));return{ok:r.status>=200&&r.status<300,status:r.status,data:r.data}}
function goLocal(){if(LOCAL)return true;if(!window.NWLocal)return false;LOCAL=true;healthFails=0;setHealthPill('up','engine online · browser mode');return true}
async function apiFetch(path,opt={},quiet){
  if(path==='night0.json'&&LOCAL&&window.NW_NIGHT0)return{ok:true,status:200,data:JSON.parse(JSON.stringify(window.NW_NIGHT0))};
  if(LOCAL&&window.NWLocal){const began=performance.now(),res=await localApi(path,opt),took=performance.now()-began;
    if(path.indexOf('/api/decide')===0||path==='/api/batch')recordLatency(took);window.__lastMs=took;window.__lastHttp=res.status;return res}
  try{const began=performance.now();const r=await fetchRetry(path,{method:opt.method||'GET',headers:Object.assign(opt.body?{'content-type':'application/json'}:{},(path==='/api/reset'&&(()=>{try{return localStorage.getItem('nw_reset_token')}catch(e){return null}})())?{'x-reset-token':localStorage.getItem('nw_reset_token')}:{}),body:opt.body===undefined?undefined:(typeof opt.body==='string'?opt.body:JSON.stringify(opt.body))},quiet?2:4);
    const took=performance.now()-began;if(path.indexOf('/api/decide')===0||path==='/api/batch')recordLatency(took);window.__lastMs=took;window.__lastHttp=r.status;
    const ct=(r.headers&&r.headers.get&&r.headers.get('content-type'))||'';
    if((r.status===404||r.status===405||r.status===0)&&ct.indexOf('json')<0&&goLocal())return apiFetch(path,opt,quiet); // static host without /api
    let data=null;const tx=await r.text();try{data=tx?JSON.parse(tx):null}catch(e){data=tx}
    if(!quiet&&r.status>=500)toast(opt.method+' '+path+' → '+r.status);return{ok:r.ok,status:r.status,data}
  }catch(e){if(goLocal())return apiFetch(path,opt,quiet);if(!quiet)toast('Network error: '+path);return{ok:false,status:0,data:null}}}
const pretty=o=>typeof o==='string'?o:JSON.stringify(o,null,2);
const latencySamples=[];function recordLatency(ms){latencySamples.push(Math.max(1,Math.min(600,ms)));if(latencySamples.length>18)latencySamples.shift();const ps=document.querySelectorAll('.latency-spark path');if(ps.length<2)return;const n=latencySamples.length,mx=Math.max(60,...latencySamples);const pts=latencySamples.map((v,i)=>[2+(n<2?48:i*96/(n-1)),23-v/mx*19]);const d='M'+pts.map(p=>p[0].toFixed(1)+' '+p[1].toFixed(1)).join(' L');const c=ms>350?'#f59e0b':'#38bdf8';ps[0].setAttribute('d',d);ps[0].setAttribute('stroke',c);ps[1].setAttribute('d',d+' L'+pts[n-1][0].toFixed(1)+' 26 L'+pts[0][0].toFixed(1)+' 26Z');ps[1].setAttribute('fill',c);const L=$('cL');if(L)countTo(L,Math.round(ms))}
function countTo(el,to,suf){suf=suf||'';const from=+el.dataset.v||0;el.dataset.v=to;if(from===to){el.textContent=to+suf;return}const t0=performance.now(),dur=620;(function f(t){const k=Math.min(1,(t-t0)/dur),e=1-Math.pow(1-k,3);el.textContent=Math.round(from+(to-from)*e)+suf;if(k<1)requestAnimationFrame(f)})(t0)}
function esc(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function highlightJSON(value){let raw=pretty(value);try{raw=JSON.stringify(typeof value==='string'?JSON.parse(value):value,null,2)}catch(e){}const lines=raw.split('\n');return lines.map((line,i)=>{let x=esc(line).replace(/(&quot;.*?&quot;)(\s*:)/g,'<span class="j-key">$1</span><span class="j-punc">$2</span>').replace(/:\s*(&quot;.*?&quot;)/g,': <span class="j-string">$1</span>').replace(/\b(true|false)\b/g,'<span class="j-bool">$1</span>').replace(/\b(null)\b/g,'<span class="j-null">$1</span>').replace(/(?<![\w.])(-?\d+(?:\.\d+)?)(?![\w])/g,'<span class="j-number">$1</span>');return '<span class="ln">'+(i+1)+'</span>'+x}).join('\n')}
function renderJSON(id,value){const el=$(id);if(el)el.innerHTML=highlightJSON(value)}
function renderTokens(){const text=$('rules').value, tray=$('ruleTokens');if(!tray)return;const patterns=[['APPROVE|HOLD|DECLINE|STOP','action'],['NPSB|BEFTN|RTGS|INTERNAL','rail'],['not|never|without|except|unless','neg'],['rolling window|last \d+ (?:minutes|mins|hours)|within \d+ (?:minutes|mins|hours)','window']];tray.innerHTML='';for(const [pattern,kind] of patterns){const re=new RegExp('\\b(?:'+pattern+')\\b','gi');for(const m of text.matchAll(re)){const pill=document.createElement('span');pill.className='token '+kind;pill.textContent=m[0].toUpperCase();tray.appendChild(pill)}}}
function copyPanel(id){const el=$(id);if(!el)return;navigator.clipboard?.writeText(el.innerText).then(()=>toast('Copied '+id.toUpperCase(),1)).catch(()=>toast('Clipboard unavailable'))}
let night=null,SID,SEQ,started,CLK;
const fmt=ms=>new Date(ms+216e5).toISOString().slice(0,19)+'+06:00';
// seq 1 = SESSION_START, seq 2 = RULES_UPDATE (R-2 ruleset, so HOLD and DECLINE are reachable), events start at seq 3
function newSession(){SID='SOC-'+Math.random().toString(36).slice(2,7);SEQ=2;started=false;CLK=Date.parse('2026-12-10T23:30:00+06:00')}
newSession();
const CUST={id:'C-113',segment:'SALARIED',age_band:'26-35',avg_monthly_out:30000,home_geo:'Rajshahi',account_age_days:1460,last_active_days:1};
const mk=(extra)=>{const t=fmt(CLK+=20000);return Object.assign({session_id:SID,seq:++SEQ,received_at:t,ts:t},extra)};
const xfer=(amount,extra)=>mk(Object.assign({type:'TRANSFER',customer:CUST,account_id:'A-113',rail:'NPSB',device_id:'D-ff02',geo:'Dhaka',counterparty:{account_id:'X-771',bank:'Eastern Bank',name:'Rakib Traders',first_seen:null},amount,memo:'demo'},extra));
const failLogin=()=>mk({type:'LOGIN',customer:CUST,device_id:'D-ff02',geo:'Dhaka',success:false});
const simSwap=()=>mk({type:'SIM_SWAP',customer:CUST});
const PRESETS={
 'Approve · clean':{ic:'approve',f:()=>[xfer(1000,{counterparty:{account_id:'X-1',bank:'Eastern Bank',name:'Shop',first_seen:'2026-01-01'}})]},
 'Hold · failed logins + SIM swap':{ic:'hold',f:()=>[failLogin(),failLogin(),simSwap(),xfer(15000)]},
 'Decline · SIM swap + 60k new payee':{ic:'decline',f:()=>[simSwap(),xfer(60000)]},
 'Strictest wins · HOLD+DECLINE':{ic:'decline',f:()=>[failLogin(),failLogin(),simSwap(),xfer(60000)]},
 'Decline · insufficient funds':{ic:'decline',f:()=>[xfer(90000)]},
 'Duplicate delivery':{ic:'hold',f:()=>{const e=xfer(1000);return [e,Object.assign({},e,{received_at:fmt(CLK+5000)})]}},
 'Invalid date → 400':{ic:'decline',f:()=>[xfer(1000,{ts:'2026-13-45T99:00:00+06:00',received_at:'2026-13-45T99:00:00+06:00'})]}};
function loadPreset(k){newSession();const v=PRESETS[k].f();$('tx').value=pretty(v.length===1?v[0]:v);renderJSON('txPreview',$('tx').value);document.querySelectorAll('#presets .btn').forEach(b=>b.classList.toggle('on',b.dataset.k===k))}
for(const k in PRESETS){const b=document.createElement('button');b.className='btn';b.dataset.k=k;b.innerHTML='<svg class="ic"><use href="#i-'+PRESETS[k].ic+'"/></svg><span>'+k+'</span>';b.onclick=()=>{loadPreset(k);evaluate()};$('presets').appendChild(b)}
loadPreset('Approve · clean');
async function ensureSession(){if(started)return true;
  if(!night){const r=await apiFetch('night0.json');if(!r.ok)return false;night=r.data}
  const cfg=night.deliveries.find(d=>d.event.config).event.config,upd=night.deliveries.find(d=>d.event.type==='RULES_UPDATE'),t=fmt(CLK);
  const r=await apiFetch('/api/decide?debug=true',{method:'POST',body:{session_id:SID,seq:1,received_at:t,ts:t,type:'SESSION_START',config:cfg}});
  if(!r.ok){toast('SESSION_START failed: '+pretty(r.data));return false}
  if(upd){const u=await apiFetch('/api/decide?debug=true',{method:'POST',body:{session_id:SID,seq:2,received_at:t,ts:t,type:'RULES_UPDATE',rules:upd.event.rules}});if(!u.ok){toast('RULES_UPDATE failed: '+pretty(u.data));return false}}
  started=true;return true}

function verdict(status,body){
  const b=body&&typeof body==='object'?body:{};
  let key=status===400?'400':(b.decision||'none');if(!['APPROVE','HOLD','DECLINE','400'].includes(key))key='none';
  $('verdict').className='vcard v-'+key;if(window.nwFx)window.nwFx.pulse(key==='400'?'error':key.toLowerCase());else if(window.nwScene)window.nwScene.trigger(key);$('vbig').textContent=status===400?'400':(b.decision||('HTTP '+status));
  const ico={APPROVE:'approve',HOLD:'hold',DECLINE:'decline','400':'decline'}[key];$('vicon').innerHTML=ico?'<svg class="ic"><use href="#i-'+ico+'"/></svg>':'';
  const vc=$('verdict');vc.classList.remove('pop');void vc.offsetWidth;vc.classList.add('pop');
  const ms=Math.round(window.__lastMs||0);countTo($('vlat'),ms,' ms');const vg=$('vgauge');if(vg)vg.style.width=Math.max(4,Math.min(100,ms/3))+'%';
  $('vhttp').textContent=status;$('vevt').textContent=(window.__evtCount||1);
  if(key!=='none'&&b.decision!=='ACK'){tally(key);addHistory(key,b,status)}
  $('vreason').textContent=(b.reason_codes||[]).join(', ')||b.error||b.explanation||'';
  const tr=$('trace');tr.innerHTML='';
  const items=[].concat(b.trace||[],b.matched_rules&&!b.trace?b.matched_rules.map(r=>'matched '+r):[]);
  if(b.facts)items.push('facts: '+JSON.stringify(b.facts));if(b.explanation)items.push(b.explanation);if(b.actions&&b.actions.length)items.push('actions: '+JSON.stringify(b.actions));
  if(!items.length)items.push('no trace returned');
  for(const [i,it] of items.entries()){const li=document.createElement('li');li.textContent=typeof it==='string'?it:JSON.stringify(it);li.style.setProperty('--trace-width',(28+((String(it).length*17+i*13)%68))+'%');tr.appendChild(li)}}

const counts={APPROVE:0,HOLD:0,DECLINE:0};
function tally(k){if(!(k in counts))return;counts[k]++;const el=$({APPROVE:'cA',HOLD:'cH',DECLINE:'cD'}[k]);countTo(el,counts[k]);const card=el.closest('.t');if(card){card.classList.remove('bump');void card.offsetWidth;card.classList.add('bump')}}
function addHistory(k,b,status){const h=$('history');const d=document.createElement('div');d.className='hitem h-'+k;const rc=(b.reason_codes||[]).join(', ')||b.error||'';d.innerHTML='<svg class="ic"><use href="#i-'+({APPROVE:'approve',HOLD:'hold',DECLINE:'decline'}[k]||'decline')+'"/></svg><b>'+(k==='400'?'400':k)+'</b><span>'+esc(rc)+'</span>';h.prepend(d);while(h.children.length>8)h.lastChild.remove()}
async function decide(ev){return apiFetch('/api/decide?debug=true',{method:'POST',body:ev})}
let busy=false;
async function evaluate(){if(busy)return;let v;try{v=JSON.parse($('tx').value)}catch(e){return toast('Invalid JSON in simulator')}busy=true;$('send').classList.add('running');try{
  const arr=Array.isArray(v)?v:[v];if(!arr.some(e=>e&&e.type==='SESSION_START')&&!(await ensureSession()))return;let last;for(const ev of arr){last=await decide(ev);if(last.status===0)break}
  window.__evtCount=arr.length;if(last&&last.status)verdict(last.status,last.data);loadState();$('verdict-section').scrollIntoView({behavior:'smooth',block:'center'})}finally{busy=false;$('send').classList.remove('running')}}
$('send').onclick=evaluate;
// Auto Demo: runs every preset one after another, fully hands-free
let demoOn=false;$('auto').onclick=async()=>{if(demoOn){demoOn=false;return}demoOn=true;const b=$('auto');b.querySelector('span').textContent='Stop Demo';for(const k of Object.keys(PRESETS)){if(!demoOn)break;loadPreset(k);await evaluate();await new Promise(r=>setTimeout(r,1800))}demoOn=false;b.querySelector('span').textContent='Auto Demo'};

$('compile').onclick=async()=>{if(window.nwFx)window.nwFx.pulse('compile');else if(window.nwScene)window.nwScene.trigger('compile');const r=await apiFetch('/api/compile',{method:'POST',body:{text:$('rules').value}});renderJSON('ast',r.data);if(r.status===400)toast('Compile: bad request',1)};
$('loadN0').onclick=async()=>{const r=await apiFetch('night0.json');if(!r.ok)return;night=r.data;
  const upd=night.deliveries.find(d=>d.event.type==='RULES_UPDATE');const cfg=night.deliveries.find(d=>d.event.config);const rules=(upd&&upd.event.rules.rules)||(cfg&&cfg.event.config.rules.rules)||[];
  $('rules').value=rules.map(x=>x.text).join('\n\n');toast('Loaded '+rules.length+' rules',1)};

$('batch').onclick=async()=>{if(!night){await $('loadN0').onclick();if(!night)return}
  const D=night.deliveries,box=$('bres');box.innerHTML='';let pass=0,fail=0;
  const row=(d,res)=>{const ok=res.status===d.status&&(!d.body||!d.body.decision||(res.data&&res.data.decision===d.body.decision));ok?pass++:fail++;
    const e=d.event,r=document.createElement('div');r.className='brow';
    const vals=['#'+e.seq,e.type,res.status,(res.data&&res.data.decision)||'',ok?'OK':'DIFF exp '+d.status+'/'+((d.body||{}).decision||'')];vals.forEach((v,i)=>{const cell=document.createElement('span');cell.textContent=String(v);if(i===4)cell.className=ok?'ok':'bad';r.appendChild(cell)});box.appendChild(r);
    $('bprog').textContent=pass+' ok / '+fail+' diff of '+D.length;if(e.type==='TRANSFER')verdict(res.status,res.data)};
  const probe=await apiFetch('/api/batch',{method:'POST',body:{deliveries:D}},true);
  if(probe.ok&&probe.data&&Array.isArray(probe.data.results||probe.data)){const R=probe.data.results||probe.data;D.forEach((d,i)=>row(d,{status:R[i].status||200,data:R[i].body||R[i]}))}
  else{toast('/api/batch unavailable → sequential /api/decide',1);for(const d of D){const r=await decide(d.event);row(d,r)}}
  loadState()};

async function loadState(){const r=await apiFetch('/api/state',{},true);
  r.status===404||r.status===0||r.status===405?($('state').textContent='State endpoint returned no snapshot.'):renderJSON('state',r.data)}
$('refState').onclick=loadState;
$('reset').onclick=async()=>{const r=await apiFetch('/api/reset',{method:'POST',body:{}},true);
  toast(r.ok?'State reset':'Reset endpoint not available yet (Phase 2)',r.ok?1:0);if(r.ok){counts.APPROVE=counts.HOLD=counts.DECLINE=0;['cA','cH','cD'].forEach(i=>{$(i).dataset.v=0;$(i).textContent=0});$('history').innerHTML='';$('bres').innerHTML='';loadPreset('Approve · clean');loadState()}};
let healthFails=0,healthTimer;
function setHealthPill(cls,txt){const h=$('health');if(h){h.className='pill '+cls;h.textContent=txt}}
async function health(){let ok=false;clearTimeout(healthTimer);
  if(LOCAL&&window.NWLocal){setHealthPill('up','engine online · browser mode');healthTimer=setTimeout(health,15000);return}
  for(const p of ['/api/health','/health']){try{const c=new AbortController(),to=setTimeout(()=>c.abort(),5000);const r=await fetch(p,{cache:'no-store',signal:c.signal});clearTimeout(to);
    if(r.ok){const t=await r.text();let j=null;try{j=JSON.parse(t)}catch(e){}if(j&&j.status==='ok'){ok=true;break}}}catch(e){}}
  if(ok){healthFails=0;setHealthPill('up','engine online');healthTimer=setTimeout(health,15000)}
  else{healthFails++;
    if(healthFails>=2&&goLocal()){healthTimer=setTimeout(health,15000);return} // backend unreachable -> run the same engine inside the browser
    if(healthFails<4){setHealthPill('wake','engine waking up…');healthTimer=setTimeout(health,2500)}
    else{setHealthPill('down','engine offline · retrying');healthTimer=setTimeout(health,5000)}}}
const fx=$('fxToggle');if(fx)fx.onclick=()=>{const on=fx.getAttribute('aria-pressed')!=='true';fx.setAttribute('aria-pressed',String(on));fx.querySelector('span').textContent='3D FX: '+(on?'ON':'OFF');if(window.nwScene)window.nwScene.setEnabled(on)};
if(LOCAL&&window.NWLocal)setHealthPill('up','engine online · browser mode');health();loadState();

// RUET contest polish: token telemetry, keyboard workflow, copy controls, and deterministic sample preload.
$('rules').addEventListener('input',renderTokens);$('tx').addEventListener('input',()=>renderJSON('txPreview',$('tx').value));
document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();$('compile').click()}});
document.querySelectorAll('[data-copy]').forEach(b=>b.addEventListener('click',()=>copyPanel(b.dataset.copy)));
(async()=>{await $('loadN0').onclick();renderTokens();renderJSON('state',{});})();

// ---- motion system: scroll reveal, progress bar, 3D tilt, ripple, scroll-linked background
(()=>{const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
const items=[...document.querySelectorAll('.pane,.hero-strip,.tally,.jump')];items.forEach((el,i)=>{el.classList.add('reveal');el.style.setProperty('--d',(i%4)*70+'ms')});
if('IntersectionObserver' in window){const io=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){e.target.classList.add('in');io.unobserve(e.target)}}),{threshold:.08,rootMargin:'0px 0px -6% 0px'});items.forEach(el=>io.observe(el))}else items.forEach(el=>el.classList.add('in'));
const bar=document.querySelector('#progress i');let tk=false;
function onScroll(){if(tk)return;tk=true;requestAnimationFrame(()=>{tk=false;const m=document.documentElement.scrollHeight-innerHeight,p=m>0?scrollY/m:0;if(bar)bar.style.transform='scaleX('+p+')';window.nwScroll=p;document.documentElement.style.setProperty('--sp',p.toFixed(3))})}
addEventListener('scroll',onScroll,{passive:true});onScroll();
if(!reduce&&matchMedia('(hover:hover)').matches){document.querySelectorAll('.pane').forEach(p=>{p.addEventListener('pointermove',e=>{const r=p.getBoundingClientRect(),x=(e.clientX-r.left)/r.width,y=(e.clientY-r.top)/r.height;p.style.setProperty('--mx',(x*100)+'%');p.style.setProperty('--my',(y*100)+'%');p.style.setProperty('--ry',((x-.5)*3.2).toFixed(2)+'deg');p.style.setProperty('--rx',((.5-y)*3.2).toFixed(2)+'deg')});p.addEventListener('pointerleave',()=>{p.style.setProperty('--rx','0deg');p.style.setProperty('--ry','0deg')})})}
document.addEventListener('pointerdown',e=>{const b=e.target.closest('.btn');if(!b)return;const r=b.getBoundingClientRect(),s=document.createElement('i');s.className='rip';const d=Math.max(r.width,r.height)*2;s.style.cssText='width:'+d+'px;height:'+d+'px;left:'+(e.clientX-r.left-d/2)+'px;top:'+(e.clientY-r.top-d/2)+'px';b.appendChild(s);setTimeout(()=>s.remove(),650)});
})();
