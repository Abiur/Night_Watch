const {compileRuleText}=require('../lib/compiler');
const L=(fact,op,value)=>({fact,op,value});
const cases=[
 ["Hold it for the analysts as a mule activity when both the account received money from 3 or more different accounts in the 15 minutes before this one, counting this one, and the payee is something other than \"X-1\". Keep checking the rest.",null],
 ["If the amount is more than 20000 Taka and the transfer is sent by RTGS, decline it as a social engineering scam and don't check any further rules.",
   {all:[L('event.amount','gt',20000),L('event.rail','eq','RTGS')]},'DECLINE','SOCIAL_ENGINEERING_SCAM',false,true],
 ["Approve it with no fraud reason and keep checking the rest when the customer is elderly.",L('event.customer.segment','eq','ELDERLY'),'APPROVE','NONE',false,false],
 ["Decline it as card testing and freeze the account when it is not the case that either the number of earlier card payments on the same card in the 10 minutes before this one is less than 3 or the card payment is made online, and don't check any further rules.",null],
 ["If the memo contains any of these, ignoring case: \"urgent\", \"জরুরি\", \"gift\", hold it for the analysts as a social engineering scam, and keep checking the rest.",L('event.memo','contains_any',['urgent','জরুরি','gift']),'HOLD','SOCIAL_ENGINEERING_SCAM',false,false],
 ["When the customer's account is 30 days old or less and the amount is 10000 Taka or more, decline it as a dormant reactivation, and keep checking the rest.",{all:[L('event.customer.account_age_days','lte',30),L('event.amount','gte',10000)]}],
 ["Hold it as an account takeover and keep checking the rest if any one of these is true: the customer's password was reset 30 minutes ago or less; the customer's latest device change was 20 minutes ago or less; the customer has failed to log in 3 or more times in the 30 minutes before this event.",{any:[L('f.mins_since_reset','lte',30),L('f.mins_since_device_change','lte',20),L('f.failed_logins_30m','gte',3)]}],
 ["If the account has made more than 4 outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 30 minutes before this one, hold it as mule activity and keep checking the rest.",L('f.out_count_30m','gt',4)],
 ["If the total amount of outgoing payments (transfers, MFS cash-outs, card payments or bill payments) from the same account in the 60 minutes before this one is 100000 Taka or more, decline it as mule activity and freeze the account, and don't check any further rules.",L('f.out_sum_60m','gte',100000)],
 ["Decline it as mule activity and keep checking the rest when the account balance is less than 500 Taka.",L('account.balance','lt',500)],
 ["If the transfer's amount is at least 50 percent of the customer's average monthly outgoing amount, hold it for the analysts with no fraud reason and keep checking the rest.",null],
 ["Decline it as an account takeover, freeze the account, and don't check any further rules, when the payee has been confirmed as a fraudster by the analysts.",L('counterparty.confirmed_fraud','eq',true)],
 ["If the hour in Dhaka is 1 or more and 4 or less and the event was not made from the customer's usual city, hold it as an account takeover and keep checking the rest.",null],
 ["When both the payee was added as a beneficiary 10 minutes ago or less and the customer's device was last changed 60 minutes ago or less, decline it as an account takeover and don't check any further rules.",{all:[L('counterparty.mins_since_beneficiary_add','lte',10),L('f.mins_since_device_change','lte',60)]}],
 ["Hold it for the analysts as card testing, and keep checking the rest, when the number of earlier card payments of the same card at most 100 Taka in the 10 minutes before this one is 3 or more.",null],
 ["If the merchant's country is none of these: \"BD\", and the card was used online, hold it as card testing and keep checking the rest.",{all:[L('event.merchant.country','not_in',['BD']),L('event.entry_mode','eq','ONLINE')]}],
 ["If the payee is a new one, never paid before, and the number of different devices the customer logged in from in the 60 minutes before this one is 3 or more, decline it as an account takeover and keep checking the rest.",null],
 ["If whether the payee is new equals the number 1, decline it as mule activity and keep checking the rest.",L('counterparty.is_new','eq',1)],
 ["Decline it as mule activity and keep checking the rest when all of these hold: the amount is 5000 Taka or more; either the rail is NPSB or BEFTN or the payee is something other than \"Bank A\"; the customer failed to log in 1 or more times in the 20 minutes before this event.",null],
];
let bad=0;
for(const [txt,exp,d,r,fz,st] of cases){
  const c=compileRuleText(txt);
  const show=JSON.stringify({when:c.when,then:c.then,stop:c.stop});
  let ok=!c.uncertain;
  if(exp){ const e=JSON.stringify(exp); ok = ok && JSON.stringify(c.when)===e; }
  if(d) ok = ok && c.then.decision===d && c.then.reason===r && c.then.freeze===fz && c.stop===st;
  if(!ok) bad++;
  console.log((ok?'OK  ':'CHK ')+txt.slice(0,70)+'...\n     '+show+(c.notes.length?'\n     notes: '+c.notes.join(' | '):''));
}
console.log('\nneeds-review:',bad);
