// Behavioural tests: ledger, holds, capacity, freeze, verdicts, duplicates, gap timeout, validation.
const {handle,_reset}=require('../lib/engine');
let fails=0; const ok=(c,m)=>{ if(!c){fails++;console.log('FAIL',m);} else console.log('ok  ',m); };
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const cust=id=>({id,segment:'SALARIED',age_band:'26-35',account_age_days:900,last_active_days:1,avg_monthly_out:30000,home_geo:'Rajshahi'});
const T=(s)=>`2026-12-10T${String(22+Math.floor(s/3600)).padStart(2,'0')}:${String(Math.floor(s%3600/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}+06:00`;
const base=(sid,seq,type,t,x={})=>Object.assign({session_id:sid,seq,type,ts:T(t),received_at:T(t)},x);
const rules={version:'R',default:{decision:'APPROVE',reason:'NONE'},rules:[
 {id:'H1',priority:10,enabled:true,text:'If the amount is 5000 Taka or more, hold it for the analysts as mule activity and keep checking the rest.'},
 {id:'D1',priority:5,enabled:true,text:'If the amount is more than 50000 Taka, decline it as an account takeover, freeze the account, and don\'t check any further rules.'}]};
const start=(sid,cap=2,gap=300)=>base(sid,1,'SESSION_START',0,{config:{night_start:T(0),night_end:T(3000),hold_capacity_per_hour:cap,gap_timeout_ms:gap,
 accounts:[{account_id:'A-1',customer_id:'C-1',balance:100000},{account_id:'A-2',customer_id:'C-2',balance:0}],rules}});
const tr=(sid,seq,t,amt,x={})=>base(sid,seq,'TRANSFER',t,Object.assign({customer:cust('C-1'),account_id:'A-1',amount:amt,rail:'NPSB',device_id:'D1',geo:'Rajshahi',counterparty:{account_id:'X-9',bank:'B',name:'N',first_seen:'2026-12-01'}},x));
const send=(e)=>handle(JSON.stringify(e));
(async()=>{
  let r;
  await send(start('S1'));
  r=await send(tr('S1',2,10,1000)); ok(r.body.decision==='APPROVE'&&r.body.balance_after===99000,'approve debits');
  r=await send(tr('S1',3,20,6000)); ok(r.body.decision==='HOLD'&&r.body.balance_after===93000&&r.body.reason_codes[0]==='MULE_ACTIVITY','hold reserves');
  let dup=await send(tr('S1',3,20,6000)); ok(JSON.stringify(dup)===JSON.stringify(r),'duplicate returns stored response');
  dup=await send(tr('S1',3,20,6001)); ok(dup.status===409&&dup.body.error==='PAYLOAD_MISMATCH','payload mismatch');
  r=await send(tr('S1',4,30,6000)); ok(r.body.decision==='HOLD','2nd hold (cap 2)');
  r=await send(tr('S1',5,40,6000)); ok(r.body.decision==='APPROVE'&&r.body.reason_codes[0]==='HOLD_CAPACITY_EXCEEDED'&&r.body.matched_rules[0]==='H1','capacity exceeded -> approve');
  r=await send(base('S1',6,'ANALYST_VERDICT',50,{ref_seq:3,verdict:'FRAUD'})); ok(r.body.decision==='ACK','verdict ack');
  r=await send(tr('S1',7,60,1)); ok(r.body.balance_after===100000-1000-6000-6000-6000+6000-1,'fraud verdict released 6000 (balance '+r.body.balance_after+')');
  r=await send(tr('S1',8,70,60000)); ok(r.body.decision==='DECLINE'&&r.body.actions[0]&&r.body.actions[0].type==='FREEZE','freeze action');
  r=await send(tr('S1',9,80,10)); ok(r.body.decision==='DECLINE'&&r.body.reason_codes[0]==='ACCOUNT_FROZEN'&&r.body.matched_rules.length===0,'frozen decline');
  r=await send(base('S1',10,'SALARY_CREDIT',90,{customer:cust('C-1'),account_id:'A-1',amount:5,source:'X'})); ok(r.body.decision==='APPROVE'&&r.body.balance_after>0,'credit into frozen ok');
  // insufficient funds
  await send(start('S2'));
  r=await send(tr('S2',2,10,100001)); ok(r.body.reason_codes[0]==='INSUFFICIENT_FUNDS','insufficient funds');
  // internal transfer + LEGIT capture
  r=await send(tr('S2',3,20,6000,{rail:'INTERNAL',counterparty:{account_id:'A-2',bank:'B',name:'N',first_seen:null}})); ok(r.body.decision==='HOLD','internal hold');
  r=await send(base('S2',4,'ANALYST_VERDICT',30,{ref_seq:3,verdict:'LEGIT'}));
  r=await send(base('S2',5,'SALARY_CREDIT',40,{customer:cust('C-2'),account_id:'A-2',amount:1,source:'X'})); ok(r.body.balance_after===6001,'LEGIT credits receiver ('+r.body.balance_after+')');
  // confirmed fraud payee
  await send(start('S3'));
  await send(tr('S3',2,10,100));
  await send(base('S3',3,'ANALYST_VERDICT',20,{ref_seq:2,verdict:'FRAUD'}));
  const cf={all:1}; 
  // validation
  ok((await send(Object.assign(tr('S3',4,30,1),{amount:-5}))).body.error==='INVALID_FIELD','invalid amount');
  ok((await send(Object.assign(tr('S3',4,30,1),{amount:null}))).body.error==='MISSING_FIELD','null amount missing');
  ok((await send(Object.assign(tr('S3',4,30,1),{account_id:'A-77'}))).body.error==='UNKNOWN_ACCOUNT','unknown account');
  ok((await send(Object.assign(tr('S3',4,30,1),{type:'NOPE'}))).body.error==='UNKNOWN_TYPE','unknown type');
  ok((await send(Object.assign(tr('S3',4,30,1),{ts:'yesterday'}))).body.error==='INVALID_FIELD','bad ts');
  ok((await send(Object.assign(tr('S3',4,30,1),{rail:'SWIFT'}))).body.error==='INVALID_FIELD','bad rail');
  ok((await send(tr('S9',2,30,1))).body.error==='UNKNOWN_SESSION','unknown session');
  // gap timeout + stale
  await send(start('S4',2,300));
  const t0=Date.now(); r=await send(tr('S4',3,20,100)); // seq 2 missing
  ok(r.status===200&&Date.now()-t0>=250&&Date.now()-t0<1500,'gap timeout releases buffered seq 3 after ~gap ('+(Date.now()-t0)+'ms)');
  r=await send(tr('S4',2,10,100)); ok(r.status===409&&r.body.error==='STALE_SEQ','late copy -> STALE_SEQ');
  r=await send(tr('S4',4,30,100)); ok(r.status===200,'night continues');
  // concurrency: 30 events same account out of order burst
  await send(start('S5',100,1000));
  const order=[...Array(30).keys()].map(i=>i+2).sort(()=>Math.random()-0.5);
  const rs=await Promise.all(order.map(async(sq,i)=>{await sleep(i*3);return [sq,await send(tr('S5',sq,sq*5,1000))];}));
  const bal=rs.sort((a,b)=>a[0]-b[0]).map(x=>x[1].body.balance_after);
  ok(bal.every((b,i)=>b===100000-1000*(i+1)),'burst of 30 shuffled events -> correct sequential ledger');
  console.log(fails?`\n${fails} FAILED`:'\nall edge tests passed'); process.exit(fails?1:0);
})();
