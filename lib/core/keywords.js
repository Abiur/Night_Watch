'use strict';
// Keyword table (Rule Language §2) + executable feature specs.

const EVENT_FIELDS = ['type', 'amount', 'account_id', 'customer.id', 'customer.segment', 'customer.age_band',
  'customer.account_age_days', 'customer.last_active_days', 'customer.avg_monthly_out', 'customer.home_geo',
  'geo', 'device_id', 'rail', 'memo', 'counterparty.account_id', 'counterparty.bank', 'counterparty.name',
  'counterparty.first_seen', 'agent_id', 'card_id', 'merchant.id', 'merchant.category', 'merchant.country',
  'entry_mode', 'biller_category', 'source', 'source_country', 'success', 'old_device_id', 'new_device_id',
  'method', 'beneficiary.account_id', 'beneficiary.bank', 'beneficiary.name', 'ref_seq', 'verdict'];

const BUILTINS = ['account.balance', 'txn.hour', 'txn.geo_is_home', 'txn.amount_pct_of_monthly_avg',
  'counterparty.is_new', 'counterparty.first_seen_days', 'counterparty.confirmed_fraud',
  'counterparty.mins_since_beneficiary_add'];

const OUT = ['TRANSFER', 'MFS_CASHOUT', 'CARD_TXN', 'BILL_PAY'];
const F = {};
const add = (n, o) => { F[n] = Object.assign({ incl: false }, o); };
const failed = (e) => e.success === false;

add('f.agents_90m', { types: ['MFS_CASHOUT'], key: 'account_id', win: 90, incl: true, agg: 'distinct', field: 'agent_id' });
add('f.bills_20m', { types: ['BILL_PAY'], key: 'account_id', win: 20, agg: 'count' });
add('f.card_30m', { types: ['CARD_TXN'], key: 'card_id', win: 30, agg: 'count' });
add('f.card_cnt_5m', { types: ['CARD_TXN'], key: 'card_id', win: 5, agg: 'count' });
add('f.card_count_10m', { types: ['CARD_TXN'], key: 'card_id', win: 10, agg: 'count' });
add('f.card_txn_15m', { types: ['CARD_TXN'], key: 'card_id', win: 15, agg: 'count' });
add('f.card_max_120m', { types: ['CARD_TXN'], key: 'card_id', win: 120, incl: true, agg: 'max', field: 'amount' });
add('f.card_max_30m', { types: ['CARD_TXN'], key: 'card_id', win: 30, agg: 'max', field: 'amount' });
add('f.cash_count_60m', { types: ['MFS_CASHOUT'], key: 'customer.id', win: 60, agg: 'count' });
add('f.cash_max_45m', { types: ['MFS_CASHOUT'], key: 'account_id', win: 45, agg: 'max', field: 'amount' });
add('f.cashouts_10m', { types: ['MFS_CASHOUT'], key: 'account_id', win: 10, agg: 'count' });
add('f.cp_senders_30m', { types: ['TRANSFER'], key: 'counterparty.account_id', win: 30, incl: true, agg: 'distinct', field: 'account_id' });
add('f.cust_amt_60m', { types: ['TRANSFER', 'LOGIN'], key: 'customer.id', win: 60, agg: 'sum', field: 'amount' });
add('f.dev_big_60m', { types: ['TRANSFER', 'MFS_CASHOUT'], key: 'device_id', win: 60, agg: 'count', filter: (e) => Number.isInteger(e.amount) && e.amount >= 10000 });
add('f.dev_fail_30m', { types: ['LOGIN'], key: 'device_id', win: 30, agg: 'count', filter: failed });
add('f.dev_people_60m', { types: ['LOGIN', 'TRANSFER'], key: 'device_id', win: 60, agg: 'distinct', field: 'customer.id' });
add('f.devices_60m', { types: ['LOGIN'], key: 'customer.id', win: 60, agg: 'distinct', field: 'device_id' });
add('f.failed_25m', { types: ['LOGIN'], key: 'customer.id', win: 25, agg: 'count', filter: failed });
for (const n of [20, 30, 45, 60]) add(`f.failed_logins_${n}m`, { types: ['LOGIN'], key: 'customer.id', win: n, agg: 'count', filter: failed });
add('f.last_memo', { types: ['TRANSFER'], key: 'account_id', agg: 'last', field: 'memo' });
add('f.last_out_memo', { types: ['TRANSFER', 'MFS_CASHOUT'], key: 'account_id', agg: 'last', field: 'memo' });
add('f.last_reset_method', { types: ['PASSWORD_RESET'], key: 'customer.id', agg: 'last', field: 'method' });
add('f.mins_since_device_change', { types: ['DEVICE_CHANGE'], key: 'customer.id', agg: 'mins' });
add('f.mins_since_fail', { types: ['LOGIN'], key: 'customer.id', agg: 'mins', filter: failed });
add('f.mins_since_login', { types: ['LOGIN'], key: 'customer.id', agg: 'mins', filter: (e) => e.success === true });
add('f.mins_since_out', { types: OUT, key: 'account_id', agg: 'mins' });
add('f.mins_since_reset', { types: ['PASSWORD_RESET'], key: 'customer.id', agg: 'mins' });
add('f.mins_since_sim_swap', { types: ['SIM_SWAP'], key: 'customer.id', agg: 'mins' });
add('f.new_device', { types: ['DEVICE_CHANGE'], key: 'customer.id', agg: 'last', field: 'new_device_id' });
add('f.out_cnt_60m', { types: OUT, key: 'account_id', win: 60, agg: 'count' });
for (const n of [10, 15, 20, 25, 30]) add(`f.out_count_${n}m`, { types: OUT, key: 'account_id', win: n, agg: 'count' });
add('f.out_new_sum_90m', { types: ['TRANSFER'], key: 'account_id', win: 90, agg: 'sum', field: 'amount',
  filter: (e) => e.counterparty == null || e.counterparty.first_seen == null });
add('f.out_sum_30m_inc', { types: OUT, key: 'account_id', win: 30, incl: true, agg: 'sum', field: 'amount' });
for (const n of [15, 30, 60, 90]) add(`f.out_sum_${n}m`, { types: OUT, key: 'account_id', win: n, agg: 'sum', field: 'amount' });
add('f.payers_60m', { types: ['TRANSFER'], key: 'counterparty.account_id', win: 60, agg: 'distinct', field: 'account_id' });
add('f.senders_15m', { types: ['TRANSFER'], key: 'counterparty.account_id', win: 15, incl: true, agg: 'distinct', field: 'account_id' });
add('f.senders_to_cp_60m', { types: ['TRANSFER'], key: 'counterparty.account_id', win: 60, incl: true, agg: 'distinct', field: 'account_id' });
add('f.small_card_10m', { types: ['CARD_TXN'], key: 'card_id', win: 10, agg: 'count', filter: (e) => Number.isInteger(e.amount) && e.amount <= 100 });
add('f.tr_max_60m', { types: ['TRANSFER'], key: 'account_id', win: 60, agg: 'max', field: 'amount' });

const KEYWORDS = new Set([...EVENT_FIELDS.map((x) => 'event.' + x), ...BUILTINS, ...Object.keys(F)]);

module.exports = { EVENT_FIELDS, BUILTINS, FEATURES: F, KEYWORDS, OUT };
