import { readFileSync } from 'node:fs';
import { STRINGS } from '../assets/js/i18n.js';
import { SCENARIOS } from '../assets/js/scenarios.js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const source = readFileSync(new URL('../assets/js/app.js', import.meta.url), 'utf8');
const used = new Set([...html.matchAll(/data-i18n(?:-html|-aria)?=["']([^"']+)["']/g)].map(m => m[1]));
const allKeys = new Set([...Object.keys(STRINGS.en), ...Object.keys(STRINGS.zh)]);
// Run B will render these documented runtime families via dynamic lookups.
const ALLOWLIST = new Set([
  "call.disabled",
  "call.enabled",
  "call.laneDetail",
  "call.noLanes",
  "call.unverifiedState",
  "call.verifiedState",
  "coach.INSUFFICIENT_FUNDS.body",
  "coach.INSUFFICIENT_FUNDS.demo",
  "coach.INSUFFICIENT_FUNDS.retry",
  "coach.INSUFFICIENT_FUNDS.title",
  "coach.QUOTE_EXPIRED.body",
  "coach.QUOTE_EXPIRED.charged",
  "coach.QUOTE_EXPIRED.retry",
  "coach.QUOTE_EXPIRED.title",
  "coach.UPSTREAM_DELIVERY_FAILED.body",
  "coach.UPSTREAM_DELIVERY_FAILED.retry",
  "coach.UPSTREAM_DELIVERY_FAILED.title",
  "coach.human_verification_required.body",
  "coach.human_verification_required.retry",
  "coach.human_verification_required.title",
  "dashboard.abandoned",
  "dashboard.abandoned.empty",
  "dashboard.abandoned.help",
  "dashboard.chart.endpoint",
  "dashboard.chart.hour",
  "dashboard.chart.payer",
  "dashboard.funnel.blocked",
  "dashboard.funnel.delivered",
  "dashboard.funnel.deliveredRate",
  "dashboard.funnel.failed",
  "dashboard.funnel.heading",
  "dashboard.funnel.index",
  "dashboard.funnel.paid",
  "dashboard.funnel.paidRate",
  "dashboard.funnel.quoted",
  "dashboard.funnel.recovered",
  "dashboard.funnel.session",
  "dashboard.lanes.heading",
  "dashboard.lanes.index",
  "dashboard.noData",
  "dashboard.noTraffic",
  "dashboard.online",
  "dashboard.payments.empty",
  "dashboard.payments.heading",
  "dashboard.payments.index",
  "dashboard.payments.intro",
  "dashboard.simulated",
  "dashboard.stat.balance",
  "dashboard.stat.delivered",
  "dashboard.stat.deliveryAverage",
  "dashboard.stat.income",
  "dashboard.stat.settlementAverage",
  "dashboard.table.amount",
  "dashboard.table.basePrice",
  "dashboard.table.buyer",
  "dashboard.table.hash",
  "dashboard.table.income",
  "dashboard.table.lane",
  "dashboard.table.requests",
  "dashboard.table.status",
  "dashboard.table.time",
  "dashboard.total",
  "failure.INSUFFICIENT_FUNDS.description",
  "failure.QUOTE_EXPIRED.description",
  "failure.UPSTREAM_DELIVERY_FAILED.description",
  "guide.done",
  "guide.step0.text",
  "guide.step0.title",
  "guide.step1.text",
  "guide.step1.title",
  "guide.step2.text",
  "guide.step2.title",
  "interpretation.fail",
  "interpretation.ok",
  "pricing.breakEven",
  "pricing.lens",
  "pricing.lens.label",
  "pricing.monthlyCost",
  "pricing.perCall",
  "pricing.plan",
  "pricing.result.breakEven",
  "pricing.result.margin",
  "pricing.result.revenue",
  "pricing.result.suggested",
  "pricing.subscription",
  "pricing.undefined",
  "pricing.verdict.equal",
  "pricing.verdict.perCall",
  "pricing.verdict.subscription",
  "receipt.empty",
  "receipt.event.blocked.detail",
  "receipt.event.blocked.title",
  "receipt.event.delivered.detail",
  "receipt.event.delivered.title",
  "receipt.event.failed.detail",
  "receipt.event.failed.title",
  "receipt.event.payment.detail",
  "receipt.event.payment.title",
  "receipt.event.quote.detail",
  "receipt.event.quote.title",
  "receipt.event.recovered.detail",
  "receipt.event.recovered.title",
  "receipt.event.request.detail",
  "receipt.event.request.title",
  "receipt.event.scenario.detail",
  "receipt.event.scenario.title",
  "receipt.event.settlement.detail",
  "receipt.event.settlement.title",
  "receipt.event.verification.detail",
  "receipt.event.verification.title",
  "receipt.event.verified.detail",
  "receipt.event.verified.title",
  "receipt.status.FAILED",
  "receipt.status.OK",
  "receipt.status.PAID",
  "receipt.status.PENDING",
  "receipt.status.SETTLED",
  "recovery.added",
  "recovery.complete",
  "recovery.error",
  "recovery.expired",
  "recovery.expiredCharged",
  "recovery.failed",
  "recovery.needFunds",
  "recovery.pending",
  "recovery.retry",
  "recovery.simulatedCaller",
  "recovery.start",
  "recovery.topup",
  "recovery.upstream",
  "recovery.upstreamComplete",
  "recovery.upstreamFailed",
  "register.success",
  "scenario.human-vs-bot.desc",
  "scenario.human-vs-bot.name",
  "scenario.human-vs-bot.tip",
  "scenario.insufficient-then-recover.desc",
  "scenario.insufficient-then-recover.name",
  "scenario.insufficient-then-recover.tip",
  "scenario.paid-success.desc",
  "scenario.paid-success.name",
  "scenario.paid-success.tip",
  "scenario.pricing-points.desc",
  "scenario.pricing-points.name",
  "scenario.pricing-points.tip",
  "scenario.quote-expired.desc",
  "scenario.quote-expired.name",
  "scenario.quote-expired.tip",
  "wallet.demo",
  "wallet.empty",
  "wallet.payment",
  "wallet.topUp",
  "xray.empty",
  "xray.step0",
  "xray.step1",
  "xray.step2",
  "xray.step3",
  "xray.step4"
]);

// Scan balanced calls: handles interpolation arguments, nested calls and ternary keys.
function collectTCalls(src) {
  const found = new Set();
  for (let i = 0; i < src.length; i++) {
    if (src.slice(i, i + 2) !== 't(' || /[\w$]/.test(src[i - 1] || '')) continue;
    let depth = 1, quote = null, escaped = false, end = i + 2;
    for (; end < src.length && depth; end++) {
      const ch = src[end];
      if (quote) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === quote) quote = null;
      } else if (ch === "'" || ch === '"' || ch === '`') quote = ch;
      else if (ch === '(') depth++;
      else if (ch === ')') depth--;
    }
    const call = src.slice(i + 2, end - 1);
    for (const match of call.matchAll(/['"]([^'"\n]+)['"]/g)) {
      const key = match[1];
      if (/^[a-z][\w-]*(?:\.[\w-]+)+$/i.test(key) || allKeys.has(key)) found.add(key);
    }
    i = end - 1;
  }
  return found;
}
for (const key of collectTCalls(source)) used.add(key);
for (const scenario of SCENARIOS) for (const part of ['name', 'desc', 'tip']) used.add(`scenario.${scenario.id}.${part}`);
for (const mode of ['INSUFFICIENT_FUNDS', 'QUOTE_EXPIRED', 'UPSTREAM_DELIVERY_FAILED', 'human_verification_required']) {
  for (const part of ['title', 'body', 'retry']) if (allKeys.has(`coach.${mode}.${part}`)) used.add(`coach.${mode}.${part}`);
}
for (let i = 0; i < 5; i++) used.add(`xray.step${i}`);
for (let i = 0; i < 3; i++) for (const part of ['title', 'text']) used.add(`guide.step${i}.${part}`);
for (const key of allKeys) if (key.startsWith('receipt.event.')) used.add(key);
for (const key of ALLOWLIST) used.add(key);
let errors = 0;
for (const key of used) for (const lang of ['en', 'zh']) if (!Object.hasOwn(STRINGS[lang], key)) { console.error(`Missing ${lang}: ${key}`); errors++; }
for (const key of allKeys) if (!used.has(key)) { console.error(`Unused key: ${key}`); errors++; }
if (errors) { console.error(`i18n FAIL: ${errors} error(s)`); process.exitCode = 1; }
else console.log(`i18n OK: ${Object.keys(STRINGS.en).length} keys in en + zh`);
