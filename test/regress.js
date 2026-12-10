// Regression tests for bugs fixed in the v3 session.
const {compileRuleText}=require('../lib/compiler');
const {handle}=require('../lib/engine');
let bad=0; const ok=(n,c)=>{console.log((c?'ok   ':'FAIL ')+n); if(!c) bad++;};
const J=JSON.stringify;
(async()=>{
  const sfx=', decline it as mule activity and keep checking the rest.';
  let c=compileRuleText('If either the rail is NPSB or BEFTN or the payee is something other than "Bank A"'+sfx);
  ok('enum list does not swallow the OR separator', J(c.when)===J({any:[{fact:'event.rail',op:'in',value:['NPSB','BEFTN']},{fact:'event.counterparty.bank',op:'neq',value:'Bank A'}]}));
  c=compileRuleText('If the hour in Dhaka is 1 or more and 4 or less'+sfx);
  ok('elided subject in a range', J(c.when)===J({all:[{fact:'txn.hour',op:'gte',value:1},{fact:'txn.hour',op:'lte',value:4}]}));
  c=compileRuleText('If the payee is something other than "X-9"'+sfx);
  ok('bare payee with account-shaped value', c.when.fact==='event.counterparty.account_id'&&c.when.op==='neq');
  c=compileRuleText('If the number of different accounts that sent to the same payee in the 15 minutes before this one, counting this one, is 3 or more'+sfx);
  ok('comma after "counting this one"', !c.uncertain && c.when.fact==='f.senders_15m' && c.when.value===3);
  const mk=(ts)=>({session_id:'R-'+ts,seq:1,type:'SESSION_START',ts,received_at:ts,config:{night_start:ts,night_end:ts,hold_capacity_per_hour:1,gap_timeout_ms:1500,accounts:[],rules:{version:'R',default:{decision:'APPROVE',reason:'NONE'},rules:[]}}});
  for(const ts of ['2026-02-30T10:00:00+06:00','2026-12-10T24:00:00+06:00','2026-12-10T10:60:00+06:00']){
    const r=await handle(J(mk(ts))); ok('impossible timestamp rejected '+ts, r.status===400&&r.body.error==='INVALID_FIELD'); }
  const r=await handle(J(mk('2026-12-10T23:59:59+06:00'))); ok('valid timestamp accepted', r.status===200);
  console.log(bad?`\n${bad} regression failures`:'\nall regression tests passed'); process.exit(bad?1:0);
})();
