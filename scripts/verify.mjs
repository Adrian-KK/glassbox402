import { isDeepStrictEqual } from 'node:util';
import { createWallet } from '../assets/js/wallet.js';
import { createQuote, payQuote, verifyPayment, settlePayment, effectivePrice, callPaidApi } from '../assets/js/x402.js';
import { getLane, listLanes, resetLanes, parseX402ifyCommand, registerLane, fetchUpstream } from '../assets/js/lanes.js';
import { createAnalytics } from '../assets/js/analytics.js';
import { suggestPrice, comparePlans } from '../assets/js/pricing.js';
import { SCENARIOS } from '../assets/js/scenarios.js';

let passed = 0;
let failed = 0;

function display(value) {
  if (value === undefined) return 'undefined';
  if (typeof value === 'number' && !Number.isFinite(value)) return String(value);
  return JSON.stringify(value);
}
function equal(actual, expected) {
  if (typeof actual === 'number' && typeof expected === 'number') {
    return Object.is(actual, expected) || Math.abs(actual - expected) <= 1e-9;
  }
  if (Array.isArray(expected)) return Array.isArray(actual) && actual.length === expected.length && expected.every((value, i) => equal(actual[i], value));
  if (expected && typeof expected === 'object') {
    return actual && typeof actual === 'object' && Object.keys(actual).length === Object.keys(expected).length && Object.keys(expected).every(key => Object.hasOwn(actual, key) && equal(actual[key], expected[key]));
  }
  return isDeepStrictEqual(actual, expected);
}
function assertEqual(actual, expected) {
  if (!equal(actual, expected)) throw new Error(`expected ${display(expected)} got ${display(actual)}`);
}
function assert(condition, expected, actual) {
  if (!condition) throw new Error(`expected ${display(expected)} got ${display(actual)}`);
}
async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS ${name}`);
  } catch (error) {
    failed++;
    const message = error?.message?.startsWith('expected ') ? error.message : `expected success got ${error?.stack ?? error}`;
    console.log(`FAIL ${name} — ${message.replace(/\s*\n\s*/g, ' ')}`);
  }
}

let foldingSnapshot;
for (const scenario of SCENARIOS) {
  await check(`scenario ${scenario.id}`, async () => {
    resetLanes();
    const wallet = createWallet(scenario.initialWallet);
    const analytics = createAnalytics();
    let lastLane;
    const onEvent = ({ type, at, detail }) => analytics.ingest({ type, at, laneId: detail.laneId, amount: detail.quote?.amount, payer: detail.payment?.payer });
    for (const step of scenario.steps) {
      if (step.do === 'topUp') {
        assertEqual(wallet.topUp(step.amount).ok, true);
      } else if (step.do === 'recovered') {
        analytics.ingest({ type: 'recovered', laneId: lastLane, at: Date.now() });
      } else if (step.do === 'verifyExpired') {
        const lane = getLane(scenario.lanes[0]);
        const quote = createQuote(lane, { verified: true });
        const balance = wallet.balance;
        assertEqual(payQuote(quote, wallet, quote.expiresAt + 1000).error.code, 'QUOTE_EXPIRED');
        assertEqual(wallet.balance, balance);
      } else if (['call', 'callExpectFail', 'callBlocked'].includes(step.do)) {
        lastLane = step.lane;
        const baseLane = getLane(step.lane);
        assert(Boolean(baseLane), 'registered lane', step.lane);
        const lane = step.laneOverrides ? { ...baseLane, ...step.laneOverrides } : baseLane;
        const balanceBefore = wallet.balance;
        const result = await callPaidApi(lane, step.caller, wallet, onEvent);
        if (step.do === 'call') {
          assertEqual(result.ok, true);
          assertEqual(result.status, 200);
          assertEqual(result.data, { ...lane.sampleResponse, simulated: true, note: 'Sample response; this URL was not requested.' });
        } else {
          assertEqual(result.ok, false);
          assertEqual(result.error.code, step.code);
          assertEqual(wallet.balance, balanceBefore);
          if (step.do === 'callBlocked') assertEqual(result.error.status, 403);
        }
      } else throw new Error(`Unknown scenario step: ${step.do}`);
    }
    const snapshot = analytics.snapshot();
    assertEqual(wallet.balance, scenario.expected.balance);
    assertEqual(snapshot.totalIncome, scenario.expected.totalIncome);
    assertEqual(snapshot.totalRequests, scenario.expected.totalRequests);
    for (const [key, value] of Object.entries(scenario.expected.funnel)) assertEqual(snapshot.funnel[key], value);
    if (scenario.expected.pricing) {
      const pricing = scenario.expected.pricing;
      assertEqual(suggestPrice(pricing.suggestPrice.input), pricing.suggestPrice.output);
      assertEqual(comparePlans(pricing.comparePlans.input), pricing.comparePlans.output);
    }
    foldingSnapshot = snapshot;
  });
}

await check('wallet INSUFFICIENT_FUNDS', () => {
  const wallet = createWallet({ balance: 0.005 });
  assertEqual(wallet.charge(0.01), { ok: false, code: 'INSUFFICIENT_FUNDS' });
  assertEqual(wallet.balance, 0.005);
  assertEqual(wallet.history.length, 0);
});
await check('wallet topUp', () => {
  const wallet = createWallet({ balance: 0.005 });
  assertEqual(wallet.topUp(1), { ok: true, balance: 1.005 });
  assertEqual(wallet.history.length, 1);
});
const command = 'npx x402ify https://api.weather.example --price 0.02 --wallet 0.0.9999';
await check('parseX402ifyCommand valid', () => {
  assertEqual(parseX402ifyCommand(command), { upstream: 'https://api.weather.example', price: 0.02, wallet: '0.0.9999', name: 'api.weather.example', sample: '' });
});
await check('parseX402ifyCommand invalid', () => {
  assertEqual(parseX402ifyCommand('npx x402ify').error.code, 'INVALID_COMMAND');
});
await check('registerLane', () => {
  resetLanes();
  const lane = registerLane(parseX402ifyCommand(command));
  assertEqual(lane.id, 'api-weather-example');
  assertEqual(getLane(lane.id), lane);
  assert(listLanes().includes(lane), true, false);
});
await check('verifyPayment BAD_SIGNATURE', () => {
  const quote = createQuote(getLane('weather'), { verified: true });
  assertEqual(verifyPayment(quote, { signature: 'tampered', amount: quote.amount }), { ok: false, code: 'BAD_SIGNATURE' });
});
await check('analytics folding', () => {
  assert(Boolean(foldingSnapshot), 'scenario snapshot', foldingSnapshot);
  const lanes = Object.values(foldingSnapshot.revenueByLane);
  assertEqual(foldingSnapshot.totalIncome, lanes.reduce((sum, lane) => sum + lane.income, 0));
  assertEqual(foldingSnapshot.totalRequests, lanes.reduce((sum, lane) => sum + lane.requests, 0));
});
await check('pricing suggestPrice with fixedMonthlyCost', () => {
  assertEqual(suggestPrice({ costPerCall: 0.002, callsPerMonth: 10000, margin: 0.5, fixedMonthlyCost: 10 }).breakEvenCalls, 10000);
});
await check('fetchUpstream', async () => {
  const lane = getLane('weather');
  const response = await fetchUpstream(lane, {}, { latencyMs: 0 });
  assertEqual(response, { ...lane.sampleResponse, simulated: true, note: 'Sample response; this URL was not requested.' });
  assert(response !== lane.sampleResponse, 'independent response copy', 'same object');
  let code;
  try { await fetchUpstream(lane, {}, { latencyMs: 0, fail: true }); } catch (error) { code = error.code; }
  assertEqual(code, 'UPSTREAM_DELIVERY_FAILED');
});
await check('payment binding and replay', () => {
  const lane = getLane('weather');
  const wallet = createWallet();
  const quote = createQuote(lane, { verified: true, payer: wallet.address });
  const payment = payQuote(quote, wallet).payment;
  assertEqual(verifyPayment(quote, { ...payment, amount: 2 }).code, 'BAD_SIGNATURE');
  assertEqual(verifyPayment({ ...quote, id: 'other' }, payment).code, 'BAD_SIGNATURE');
  assertEqual(verifyPayment(quote, { ...payment, payer: 'other' }).code, 'BAD_SIGNATURE');
  assertEqual(verifyPayment(quote, { ...payment, payTo: 'other' }).code, 'BAD_SIGNATURE');
  assertEqual(verifyPayment(quote, { ...payment, network: 'other' }).code, 'BAD_SIGNATURE');
  settlePayment(quote, payment);
  assertEqual(verifyPayment(quote, payment).code, 'PAYMENT_REPLAYED');
  assertEqual(settlePayment(quote, payment).error.code, 'PAYMENT_REPLAYED');
});
await check('minimum price and opt out', () => {
  const lane = getLane('weather');
  assertEqual(createQuote({ ...lane, price: 0.0000001 }, { verified: true }).error.code, 'PRICE_BELOW_MINIMUM_UNIT');
  assertEqual(effectivePrice(lane, true).amount, 0.01);
  assertEqual(effectivePrice(lane, false).amount, 0.1);
  const config = parseX402ifyCommand('npx x402ify https://example.test --price 0.01 --human-pricing off');
  assertEqual(createQuote(registerLane(config), { verified: false }).amount, 0.01);
});
await check('settlement and delivery averages', () => {
  const a = createAnalytics();
  for (const type of ['settled', 'failed', 'settled', 'delivered']) a.ingest({ type, laneId: 'x', amount: 0.01 });
  assertEqual(a.snapshot().avgPrice, 0.01);
  assertEqual(a.snapshot().avgDeliveredPrice, 0.01);
});
console.log(`SUMMARY: ${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
