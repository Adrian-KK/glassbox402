import { t as translate, detectLang } from './i18n.js';
import { effectivePrice, createQuote, payQuote, verifyPayment, settlePayment, callPaidApi } from './x402.js';
import { createWallet } from './wallet.js';
import { listLanes, getLane, resetLanes, parseX402ifyCommand, registerLane, fetchUpstream } from './lanes.js';
import { createAnalytics } from './analytics.js';
import { suggestPrice, comparePlans } from './pricing.js';
import { SCENARIOS, getScenario } from './scenarios.js';

let lang;
try { lang = localStorage.getItem('glassbox402.lang'); } catch {}
if (!['en', 'zh'].includes(lang)) lang = detectLang();
const t = (key, vars) => translate(lang, key, vars);
function errorText(value) { return ({ 'Provide an HTTP URL and a positive --price.': () => t('error.invalidCommand'), 'Human verification is required for this lane.': () => t('error.human'), 'price below minimum unit': () => t('error.minimum'), 'The wallet balance is insufficient for this quote.': () => t('error.funds'), 'The wallet could not pay this quote.': () => t('error.wallet'), 'Upstream request failed': () => t('error.upstream'), 'Unknown lane': () => t('error.lane') })[value]?.() ?? value; }
let interpretationState = null, coachState = null, recoveryMessage = null, commandMessage = null;
function message(id, key, vars = {}) { if (id === 'recovery-message') recoveryMessage = { key, vars }; if (id === 'command-message') commandMessage = { key, vars }; $(id).textContent = t(key, vars); }
function renderCoach() {
  if (!coachState || $('coach').hidden) return;
  const { code, body, vars = {}, button } = coachState;
  $('coach-body').innerHTML = `<strong>${escapeHTML((code === 'generic' ? t('coach.generic.title') : t(`coach.${code}.title`)))}</strong><p>${escapeHTML((code === 'generic' ? t('coach.generic.body', vars) : t(body || `coach.${code}.body`, vars)))}</p>${button ? `<button id="${button}" class="button button-dark">${escapeHTML(t(`coach.${code}.retry`))}</button>` : ''}`;
}
function showCoach(code, body, vars = {}, button = 'coach-retry') { coachState = { code, body, vars, button }; $('coach').hidden = false; renderCoach(); }
function renderInterpretation() { if (interpretationState) $('interpretation').textContent = t(interpretationState.key, interpretationState.vars); }
function applyLanguage() {
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  document.title = t('page.title');
  document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll('[data-i18n-aria]').forEach(el => el.setAttribute('aria-label', t(el.dataset.i18nAria)));
  document.querySelectorAll('[data-i18n-html]').forEach(el => { el.innerHTML = t(el.dataset.i18nHtml); });
  document.querySelectorAll('.lang-btn').forEach(el => el.setAttribute('aria-pressed', String(el.dataset.lang === lang)));
  $('view-tour').lang = document.documentElement.lang;
  const selected = $('scenario').value;
  $('scenario').innerHTML = SCENARIOS.map(scenario => `<option value="${escapeHTML(scenario.id)}">${escapeHTML(t(`scenario.${scenario.id}.name`))}</option>`).join('');
  $('scenario').value = selected;
  renderScenario(); renderAll(); renderPricing(); renderXray(); renderInterpretation(); renderCoach();
  if (recoveryMessage) $('recovery-message').textContent = t(recoveryMessage.key, recoveryMessage.vars);
  if (commandMessage) $('command-message').textContent = t(commandMessage.key, commandMessage.vars);
  if (!$('guide').hidden) renderGuide();
}
function setLang(next) { if (!['en', 'zh'].includes(next)) return; lang = next; try { localStorage.setItem('glassbox402.lang', lang); } catch {} applyLanguage(); }
document.querySelectorAll('.lang-btn').forEach(btn => btn.addEventListener('click', () => setLang(btn.dataset.lang)));
const $ = id => document.getElementById(id);
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const hbar = value => Number(value || 0).toLocaleString('en-US', { maximumFractionDigits: 6 });
const money = value => Number.isFinite(value) ? `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : t('pricing.unattainable');
const unitPrice = value => `$${Number(value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 })}`;
const count = value => Number.isFinite(value) ? value.toLocaleString('en-US') : t('pricing.unattainable');
const percent = value => `${(value * 100).toFixed(1)}%`;
const time = value => new Date(value).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const example = 'npx x402ify https://api.weather.example --price 0.02 --wallet 0.0.9999';
let wallet, analytics, selectedLane, payments, quotes, log, recovery, epoch = 0, busy = false;
let coachContext = null, guideStep = 0, xrayActive = -1, xraySelected = -1;

let xrayEvents = [[], [], [], [], []];
const guideSteps = ['.call-panel', '.call-panel', '.receipt'];
function showGuide() { $('guide').hidden = false; renderGuide(); }
function renderGuide() { document.querySelectorAll('.guide-highlight').forEach(el => el.classList.remove('guide-highlight')); $('guide-title').textContent = `${guideStep + 1} / 3 · ${t(`guide.step${guideStep}.title`)}`; $('guide-text').textContent = t(`guide.step${guideStep}.text`); $('guide-next').textContent = t(guideStep === 2 ? 'guide.done' : 'guide.next'); document.querySelector(guideSteps[guideStep]).classList.add('guide-highlight'); }
function closeGuide() { $('guide').hidden = true; document.querySelectorAll('.guide-highlight').forEach(el => el.classList.remove('guide-highlight')); try { localStorage.setItem('glassbox-guide-seen', '1'); } catch {} }
function renderXray() { $('xray-steps').innerHTML = Array.from({ length: 5 }, (_, i) => t(`xray.step${i}`)).map((name, i) => `<button type="button" class="button button-outline ${i === xrayActive ? 'active' : ''}" data-xray="${i}" aria-pressed="${i === xraySelected}">${i + 1}. ${name}</button>`).join(''); $('xray-detail').textContent = xraySelected < 0 ? t('xray.placeholder') : (xrayEvents[xraySelected].join(' | ') || t('xray.empty')); }


function switchScenario(id) {
  const scenario = getScenario(id) || getScenario('paid-success');
  if (!wallet) {
    resetLanes();
    wallet = createWallet(scenario.initialWallet);
    analytics = createAnalytics();
    selectedLane = scenario.lanes[0];
    payments = [];
    quotes = new Map();
    log = [];
    recovery = { mode: $('failure-mode').value, stage: 'ready' };
  } else {
    entry(new Date().toISOString(), 'scenario', 'OK', { scenarioId: scenario.id });
  }
  $('scenario').value = scenario.id;
  renderScenario();
  renderAll();
}

function renderScenario() { const id = $('scenario').value; $('scenario-description').textContent = `${t(`scenario.${id}.desc`)} ${t(`scenario.${id}.tip`)}`; }
function entry(at, key, status, params = {}, ref = '') { log.push({ at, key, status, params, ref }); }
function markQuote402(quoteId, status) { const item = log.find(entry => entry.ref === quoteId && entry.key === 'quote'); if (item) item.status = status; }

// All protocol events, including the manual demonstrations, pass through this adapter.
function onEvent({ type, at, detail }) {
  const step = ({ request_in: 0, quote_402: 1, payment_submitted: 2, settled: 3, delivered: 4, failed: xrayActive, blocked: 0 })[type];
  if (type === 'request_in') { xrayEvents = [[], [], [], [], []]; xraySelected = -1; }
  if (step >= 0) { xrayActive = step; xraySelected = step; xrayEvents[step].push(`${type}: ${JSON.stringify(detail)}`); renderXray(); }
  analytics.ingest({ type, at, laneId: detail.laneId, amount: detail.quote?.amount, payer: detail.payment?.payer });
  const { quote, payment, receipt, data, error } = detail;
  if (type === 'quote_402') quotes.set(quote.id, { quote, laneId: detail.laneId, failed: false });
  if (type === 'settled') {
    quotes.delete(quote.id);
    markQuote402(quote.id, 'PAID');
    payments.unshift({ amount: receipt.amount, laneId: detail.laneId, payer: payment.payer, at: receipt.settledAt, txHash: receipt.txHash });
  }
  if (type === 'failed' && quote && quotes.has(quote.id)) { quotes.get(quote.id).failed = true; markQuote402(quote.id, 'FAILED'); }
  switch (type) {
    case 'request_in': entry(at, 'request', 'OK', { lane: detail.laneId }); break;
    case 'quote_402': entry(at, 'quote', 'PENDING', { amount: hbar(quote.amount), payTo: quote.payTo, network: quote.network, expires: new Date(quote.expiresAt).toLocaleString(), quote: quote.id }, quote.id); break;
    case 'payment_submitted': entry(at, 'payment', 'OK', { amount: hbar(payment.amount), payer: payment.payer }); break;
    case 'settled': entry(at, 'verified', 'OK'); entry(at, 'settlement', 'SETTLED', { hash: receipt.txHash }); break;
    case 'delivered': entry(at, 'delivered', 'OK', { data: JSON.stringify(data, null, 2) }); break;
    case 'failed':
      if (error?.code === 'QUOTE_EXPIRED' || error?.code === 'BAD_SIGNATURE') entry(at, 'verification', 'FAILED', { code: error.code });
      entry(at, 'failed', 'FAILED', { code: error?.code || 'ERROR', message: error?.message || '' }); break;
    case 'blocked': entry(at, 'blocked', 'FAILED', { code: error.code, message: error.message || '' }); break;
  }
  renderWallet();
  renderReceipt();
}

const emit = (type, laneId, fields = {}) => onEvent({ type, at: new Date().toISOString(), detail: { laneId, ...fields } });
function recordRecovery(laneId) {
  const at = new Date().toISOString();
  analytics.ingest({ type: 'recovered', laneId, at });
  entry(at, 'recovered', 'OK');
  renderReceipt();
}
function setBusy(value) {
  busy = value;
  $('call-api').disabled = value;
  $('lane').disabled = value;
  $('verified').disabled = value;
  $('verification-only').disabled = value;
  $('failure-mode').disabled = value;
  $('command-form').querySelector('button[type="submit"]').disabled = value;
  document.querySelectorAll('[data-topup]').forEach(button => { button.disabled = value; });
  renderRecovery();
}
function currentCaller() { return { verified: $('verified').checked, payer: wallet.address }; }

async function runCall(isRecovery = false) {
  if (busy) return;
  const lane = getLane(isRecovery ? (coachContext?.laneId || recovery.laneId) : selectedLane);
  if (!lane) return;
  const runEpoch = epoch;
  const activeWallet = wallet;
  const caller = isRecovery && coachContext ? coachContext.caller : isRecovery ? { verified: true, payer: activeWallet.address } : currentCaller();
  const balanceBefore = activeWallet.balance;
  if (!isRecovery) { coachContext = null; $('coach').hidden = true; }
  setBusy(true);
  try {
    const result = await callPaidApi(lane, caller, activeWallet, event => { if (runEpoch === epoch) onEvent(event); });
    if (runEpoch !== epoch) return;
    const unpaid = effectivePrice(lane, false).amount;
    const paid = Math.max(0, balanceBefore - activeWallet.balance);
    $('interpretation').hidden = false;
    interpretationState = result.ok ? { key: 'interpretation.ok', vars: { amount: hbar(result.receipt.amount), name: lane.name, unverified: hbar(unpaid) } } : { key: 'interpretation.fail', vars: { code: result.error.code, amount: hbar(paid), unverified: hbar(unpaid) } };
    renderInterpretation();
    if (!result.ok && result.error.code === 'INSUFFICIENT_FUNDS') {
      coachContext = { laneId: lane.id, caller };
      showCoach('INSUFFICIENT_FUNDS', null, { balance: hbar(activeWallet.balance), amount: hbar(effectivePrice(lane, caller.verified).amount) });
    } else if (!result.ok && result.error.code === 'human_verification_required') {
      showCoach('human_verification_required', null, {}, null);
    } else if (!result.ok) { showCoach('generic', null, { code: result.error.code }, null); }
    else { $('coach').hidden = true; coachContext = null; coachState = null; }
    if (isRecovery && result.ok) {
      recordRecovery(lane.id);
      recovery.stage = 'complete';
      message('recovery-message', 'recovery.complete');
    } else if (isRecovery) {
      message('recovery-message', 'recovery.failed', { code: result.error.code });
    }
  } catch (error) {
    if (runEpoch === epoch) message('recovery-message', 'recovery.error', { message: errorText(error.message) });
  } finally {
    if (runEpoch === epoch) { setBusy(false); renderAll(); }
  }
}

async function demonstrateFailure() {
  if (busy) return;
  const lane = getLane(selectedLane);
  if (!lane) return;
  const mode = $('failure-mode').value;
  const runEpoch = epoch;
  const activeWallet = wallet;
  const caller = { verified: true, payer: activeWallet.address };
  recovery = { mode, stage: 'running', laneId: lane.id };
  message('recovery-message', 'recovery.simulatedCaller');
  coachContext = null;
  $('coach').hidden = true;
  setBusy(true);
  try {
    if (mode === 'INSUFFICIENT_FUNDS') {
      const savedBalance = activeWallet.balance;
      activeWallet.balance = 0;
      let result;
      try { result = await callPaidApi(lane, caller, activeWallet, event => { if (runEpoch === epoch) onEvent(event); }); }
      finally { activeWallet.balance = savedBalance; activeWallet.history.push({ type: 'demo', amount: 0, at: new Date().toISOString(), balanceAfter: savedBalance }); }
      if (runEpoch !== epoch) return;
      recovery.stage = result.error?.code === 'INSUFFICIENT_FUNDS' ? 'topup' : 'ready';
      if (result.error?.code === 'INSUFFICIENT_FUNDS') {
        coachContext = { laneId: lane.id, caller };
        $('coach').hidden = false;
        showCoach('INSUFFICIENT_FUNDS', 'coach.INSUFFICIENT_FUNDS.demo');
      }
    } else {
      emit('request_in', lane.id);
      const quote = createQuote(lane, caller);
      if (quote.error) { emit('blocked', lane.id, { error: quote.error }); recovery.stage = 'ready'; return; }
      emit('quote_402', lane.id, { quote });
      const { payment, error } = payQuote(quote, activeWallet, mode === 'QUOTE_EXPIRED' ? quote.expiresAt + 1000 : Date.now());
      if (error?.code === 'QUOTE_EXPIRED') {
        emit('failed', lane.id, { quote, error });
        recovery.stage = 'retry';
        message('recovery-message', 'recovery.expired');
        coachContext = { laneId: lane.id, caller };
        $('coach').hidden = false;
        showCoach('QUOTE_EXPIRED');
        return;
      }
      if (error) {
        emit('failed', lane.id, { quote, error });
        recovery.stage = 'ready';
        message('recovery-message', 'recovery.needFunds');
        return;
      }
      emit('payment_submitted', lane.id, { quote, payment });
      const verification = verifyPayment(quote, payment, mode === 'QUOTE_EXPIRED' ? quote.expiresAt + 1000 : undefined);
      if (!verification.ok) {
        emit('failed', lane.id, { quote, payment, error: { code: verification.code } });
        recovery.stage = 'retry';
        message('recovery-message', 'recovery.expiredCharged');
        coachContext = { laneId: lane.id, caller };
        $('coach').hidden = false;
        showCoach('QUOTE_EXPIRED', 'coach.QUOTE_EXPIRED.charged');
        return;
      }
      const { receipt } = settlePayment(quote, payment);
      emit('settled', lane.id, { quote, payment, receipt });
      try {
        await fetchUpstream(lane, undefined, { fail: true, failCode: 'UPSTREAM_DELIVERY_FAILED' });
      } catch (error) {
        if (runEpoch !== epoch) return;
        emit('failed', lane.id, { quote, payment, receipt, error: { code: error.code || 'UPSTREAM_DELIVERY_FAILED' } });
        recovery = { mode, stage: 'retry-upstream', laneId: lane.id, lane, quote, payment, receipt };
        $('coach').hidden = false;
        showCoach('UPSTREAM_DELIVERY_FAILED', null, {}, 'coach-retry-upstream');
      }
    }
  } finally {
    if (runEpoch === epoch) { setBusy(false); renderAll(); }
  }
}
async function retryUpstream() {
  if (busy || recovery.stage !== 'retry-upstream') return;
  const current = recovery;
  const runEpoch = epoch;
  setBusy(true);
  try {
    const data = await fetchUpstream(current.lane);
    if (runEpoch !== epoch) return;
    emit('delivered', current.laneId, { quote: current.quote, payment: current.payment, receipt: current.receipt, data });
    recordRecovery(current.laneId);
    recovery.stage = 'complete';
    $('coach').hidden = true;
    message('recovery-message', 'recovery.upstreamComplete');
  } catch (error) {
    if (runEpoch === epoch) {
      emit('failed', current.laneId, { quote: current.quote, payment: current.payment, receipt: current.receipt, error: { code: error.code || 'UPSTREAM_ERROR' } });
      message('recovery-message', 'recovery.upstreamFailed');
    }
  } finally {
    if (runEpoch === epoch) { setBusy(false); renderAll(); }
  }
}

function renderLanes() {
  const lanes = listLanes();
  if (!getLane(selectedLane)) selectedLane = lanes[0]?.id;
  $('lane').innerHTML = lanes.map(lane => `<option value="${escapeHTML(lane.id)}">${escapeHTML(lane.name)} · ${hbar(lane.price)} HBAR</option>`).join('');
  $('lane').value = selectedLane;
  const lane = getLane(selectedLane);
  $('verification-only').checked = Boolean(lane?.humanVerifiedOnly);
  const price = lane && effectivePrice(lane, $('verified').checked);
  $('lane-detail').innerHTML = lane ? `<span>${escapeHTML(lane.method)} ${escapeHTML(lane.upstream)}</span><span>${escapeHTML(t('call.laneDetail', { amount: hbar(price.amount), multiplier: price.multiplier, verification: t($('verified').checked ? 'call.verifiedState' : 'call.unverifiedState'), surcharge: t(lane.humanPricing === false ? 'call.disabled' : 'call.enabled') }))}</span>` : t('call.noLanes');
}
function renderWallet() {
  $('wallet-balance').innerHTML = `${hbar(wallet.balance)} <span>HBAR</span>`;
  $('wallet-address').textContent = wallet.address;
  $('wallet-history').innerHTML = wallet.history.length ? [...wallet.history].reverse().map(item => `<div class="history-row"><span>${t(item.type === 'topUp' ? 'wallet.topUp' : item.type === 'demo' ? 'wallet.demo' : 'wallet.payment')} · ${time(item.at)}</span><span>${item.type === 'topUp' ? '+' : '−'}${hbar(item.amount)} HBAR</span></div>`).join('') : `<div class="empty">${t('wallet.empty')}</div>`;
}
function renderReceipt() {
  document.querySelector('.receipt-top span:last-child').textContent = `NO. ${String(analytics.snapshot().funnel.quoted).padStart(3, '0')}`;
  const container = $('receipt-log');
  if (!log.length) { container.innerHTML = `<div class="empty">${t('receipt.empty')}</div>`; return; }
  container.innerHTML = log.map(item => {
    const params = { ...item.params };
    if (params.message) params.message = errorText(params.message);
    if (params.scenarioId) params.name = t(`scenario.${params.scenarioId}.name`);
    const detail = t(`receipt.event.${item.key}.detail`, params).replace(/ · $/, '');
    return `<div class="receipt-entry new-entry"><div class="receipt-line"><div><time>${time(item.at)}</time><strong>${escapeHTML(t(`receipt.event.${item.key}.title`, params))}</strong></div><span class="receipt-status ${item.status === 'FAILED' ? 'failed' : item.status === 'PENDING' ? 'pending' : ''}">${escapeHTML(t(`receipt.status.${item.status}`))}</span></div><div class="receipt-detail"><pre>${escapeHTML(detail)}</pre></div></div>`;
  }).join('');
}
function renderRecovery() {
  const mode = $('failure-mode').value;
  $('failure-description').textContent = t(`failure.${mode}.description`);
  let buttons = `<button class="button button-outline" data-recovery="start" ${busy ? 'disabled' : ''}>${t('recovery.start')}</button>`;
  if (recovery.mode === mode && recovery.stage === 'topup') buttons = `<button class="button button-dark" data-recovery="topup" ${busy ? 'disabled' : ''}>${t('recovery.topup')}</button>`;
  if (recovery.mode === mode && recovery.stage === 'retry') buttons = `<button class="button button-outline" data-recovery="topup" ${busy ? 'disabled' : ''}>${t('recovery.topup')}</button><button class="button button-dark" data-recovery="retry" ${busy ? 'disabled' : ''}>${t('recovery.retry')}</button>`;
  if (recovery.mode === mode && recovery.stage === 'retry-upstream') buttons = `<button class="button button-dark" data-recovery="upstream" ${busy ? 'disabled' : ''}>${t('recovery.upstream')}</button>`;
  $('recovery-actions').innerHTML = buttons;
}
function renderAll() { renderLanes(); renderWallet(); renderReceipt(); renderRecovery(); if (location.hash === '#/dashboard') renderDashboard(); }

function renderDashboard() {
  const snapshot = analytics.snapshot();
  const funnel = snapshot.funnel;
  const abandoned = [...quotes.values()].filter(item => item.failed);
  const lost = abandoned.reduce((sum, item) => sum + item.quote.amount, 0);
  const stat = (label, value, unit = '') => `<div class="stat"><div class="stat-label">${label}</div><div class="stat-value">${value} <small>${unit}</small></div></div>`;
  const laneRows = listLanes().map(lane => {
    const bucket = snapshot.revenueByLane[lane.id] || { income: 0, requests: 0 };
    return `<tr><td><strong>${escapeHTML(lane.name)}</strong><br><span class="mono">${escapeHTML(lane.id)}</span></td><td>${hbar(bucket.income)} HBAR</td><td>${count(bucket.requests)}</td><td>${hbar(lane.price)} HBAR</td><td><span class="tag ${bucket.requests ? '' : 'muted'}">${bucket.requests ? t('dashboard.online') : t('dashboard.noTraffic')}</span></td></tr>`;
  }).join('');
  const paymentRows = payments.map(item => `<tr><td>${hbar(item.amount)} HBAR</td><td>${escapeHTML(item.laneId)}</td><td class="mono">${escapeHTML(item.payer)}</td><td>${escapeHTML(new Date(item.at).toLocaleString())}</td><td class="mono">${escapeHTML(item.txHash)} <span class="tag">${t('dashboard.simulated')}</span></td></tr>`).join('');
  $('dashboard-content').innerHTML = `<div class="stats">${stat(t('dashboard.stat.income'), hbar(snapshot.totalIncome), 'HBAR')}${stat(t('dashboard.stat.delivered'), count(snapshot.totalRequests))}${stat(t('dashboard.stat.settlementAverage'), hbar(snapshot.avgPrice), 'HBAR')}${stat(t('dashboard.stat.deliveryAverage'), hbar(snapshot.avgDeliveredPrice), 'HBAR')}${stat(t('dashboard.stat.balance'), hbar(wallet.balance), 'HBAR')}</div>
    <div class="chart-grid"><div class="chart-box"><div class="chart-title">${t('dashboard.chart.endpoint')}</div><canvas role="img" id="chart-endpoint" aria-label="${t('dashboard.chart.endpoint')}"></canvas></div><div class="chart-box"><div class="chart-title">${t('dashboard.chart.hour')}</div><canvas role="img" id="chart-hour" aria-label="${t('dashboard.chart.hour')}"></canvas></div><div class="chart-box"><div class="chart-title">${t('dashboard.chart.payer')}</div><canvas role="img" id="chart-payer" aria-label="${t('dashboard.chart.payer')}"></canvas></div></div>
    <div class="dashboard-grid"><section class="panel wide"><div class="section-heading"><div><span class="section-index">${t('dashboard.funnel.index')}</span><h2>${t('dashboard.funnel.heading')}</h2></div><span class="stamp">${t('dashboard.funnel.session')}</span></div><div class="funnel"><div><span>${t('dashboard.funnel.quoted')}</span><strong>${count(funnel.quoted)}</strong></div><div><span>${t('dashboard.funnel.paid')}</span><strong>${count(funnel.paid)}</strong></div><div><span>${t('dashboard.funnel.delivered')}</span><strong>${count(funnel.delivered)}</strong></div><div><span>${t('dashboard.funnel.failed')}</span><strong>${count(funnel.failed)}</strong></div></div><div class="funnel-meta"><span>${t('dashboard.funnel.paidRate')} <b>${percent(funnel.paidRate)}</b></span><span>${t('dashboard.funnel.deliveredRate')} <b>${percent(funnel.deliveredRate)}</b></span><span>${t('dashboard.funnel.blocked')} <b>${count(funnel.blocked)}</b></span><span>${t('dashboard.funnel.recovered')} <b>${count(funnel.recovered)}</b></span></div><div class="abandoned">${escapeHTML(t('dashboard.abandoned', { count: count(funnel.abandoned), amount: hbar(lost) }))}<p class="fine-print">${t('dashboard.abandoned.help')}</p>${abandoned.length ? `<ul>${abandoned.map(item => `<li>${escapeHTML(item.quote.id)} · ${escapeHTML(item.laneId)} · ${hbar(item.quote.amount)} HBAR</li>`).join('')}</ul>` : `<div class="empty">${t('dashboard.abandoned.empty')}</div>`}</div></section>
    <section class="panel wide"><div class="section-heading"><div><span class="section-index">${t('dashboard.payments.index')}</span><h2>${t('dashboard.payments.heading')}</h2></div><span class="stamp">${t('pricing.simulation')}</span></div><p>${t('dashboard.payments.intro')}</p>${paymentRows ? `<div class="table-scroll"><table><thead><tr><th>${t('dashboard.table.amount')}</th><th>${t('dashboard.table.lane')}</th><th>${t('dashboard.table.buyer')}</th><th>${t('dashboard.table.time')}</th><th>${t('dashboard.table.hash')}</th></tr></thead><tbody>${paymentRows}</tbody></table></div>` : `<div class="empty">${t('dashboard.payments.empty')}</div>`}</section>
    <section class="panel wide"><div class="section-heading"><div><span class="section-index">${t('dashboard.lanes.index')}</span><h2>${t('dashboard.lanes.heading')}</h2></div><span class="stamp">${t('dashboard.total', { count: count(listLanes().length) })}</span></div><div class="table-scroll"><table><thead><tr><th>${t('dashboard.table.lane')}</th><th>${t('dashboard.table.income')}</th><th>${t('dashboard.table.requests')}</th><th>${t('dashboard.table.basePrice')}</th><th>${t('dashboard.table.status')}</th></tr></thead><tbody>${laneRows}</tbody></table></div></section></div>`;
  drawChart('chart-endpoint', snapshot.byEndpoint.map(item => ({ label: item.key, value: item.value })));
  drawChart('chart-hour', snapshot.byHour.map((value, hour) => ({ label: String(hour).padStart(2, '0'), value })), true);
  drawChart('chart-payer', snapshot.byPayer.map(item => ({ label: item.payer, value: item.spend })));
}
function drawChart(id, items, hourly = false) {
  const canvas = $(id);
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(ratio, ratio);
  ctx.clearRect(0, 0, width, height);
  ctx.font = '10px ui-monospace, monospace';
  ctx.fillStyle = '#8b8479';
  if (!items.length || items.every(item => !item.value)) { ctx.fillText(t('dashboard.noData'), 0, height / 2); return; }
  const shown = hourly ? items : items.slice(0, 8);
  const max = Math.max(...shown.map(item => item.value), 1e-9);
  const chartHeight = height - 36;
  const barSpace = width / shown.length;
  ctx.strokeStyle = '#cfc7b8'; ctx.beginPath(); ctx.moveTo(0, chartHeight + 1); ctx.lineTo(width, chartHeight + 1); ctx.stroke();
  shown.forEach((item, index) => {
    const x = index * barSpace;
    const barHeight = Math.max(item.value ? 2 : 0, item.value / max * (chartHeight - 12));
    ctx.fillStyle = '#2e7d4f';
    ctx.fillRect(x + 2, chartHeight - barHeight, Math.max(1, barSpace - (hourly ? 3 : 10)), barHeight);
    if (item.value) { ctx.fillStyle = '#1c1a16'; ctx.save(); ctx.beginPath(); ctx.rect(x, 0, Math.max(1, barSpace - 1), chartHeight); ctx.clip(); ctx.fillText(hbar(item.value), x + 2, Math.max(11, chartHeight - barHeight - 3)); ctx.restore(); }
    if (!hourly || index % 4 === 0) {
      ctx.fillStyle = '#777166';
      ctx.save(); ctx.beginPath(); ctx.rect(x, chartHeight + 3, Math.max(1, barSpace - 2), 28); ctx.clip();
      ctx.fillText(item.label, x + 2, chartHeight + 16); ctx.restore();
    }
  });
}

function inputNumber(id) { const value = Number($(id).value); return Number.isFinite(value) && value >= 0 ? value : 0; }
function renderPricing() {
  const margin = inputNumber('margin');
  $('margin-value').textContent = `${margin}%`;
  const result = suggestPrice({ costPerCall: inputNumber('cost'), callsPerMonth: inputNumber('calls'), markup: margin / 100, fixedMonthlyCost: inputNumber('fixed-cost') });
  $('estimate-results').innerHTML = `<div><span>${t('pricing.result.suggested')}</span><strong>${unitPrice(result.suggested)}</strong></div><div><span>${t('pricing.result.margin')}</span><strong>${percent(result.margin)}</strong></div><div><span>${t('pricing.result.revenue')}</span><strong>${money(result.monthlyRevenue)}</strong></div><div><span>${t('pricing.result.breakEven')}</span><strong>${count(result.breakEvenCalls)}</strong></div>`;
  const cost = inputNumber('cost'); const profit = Math.max(0, result.suggested - cost);
  $('pricing-lens').innerHTML = `<p>${t('pricing.lens', { cost: unitPrice(cost), price: unitPrice(result.suggested), profit: unitPrice(profit), margin: percent(result.margin), markup: percent(result.markup) })}</p><div class="lens-bar" aria-label="${t('pricing.lens.label')}"><span class="lens-cost" style="width:${result.suggested ? cost / result.suggested * 100 : 0}%"></span><span class="lens-profit" style="width:${result.suggested ? profit / result.suggested * 100 : 0}%"></span></div>`;
  const price = inputNumber('per-call');
  const comparison = comparePlans({ callsPerMonth: inputNumber('compare-calls'), subscriptionPrice: inputNumber('subscription'), perCallPrice: price });
  const verdict = t(comparison.cheaper === 'equal' ? 'pricing.verdict.equal' : comparison.cheaper === 'pay-per-call' ? 'pricing.verdict.perCall' : 'pricing.verdict.subscription');
  $('comparison-results').innerHTML = `<div class="table-scroll"><table><thead><tr><th>${t('pricing.plan')}</th><th>${t('pricing.monthlyCost')}</th></tr></thead><tbody><tr><td>${t('pricing.subscription')}</td><td>${money(comparison.subscriptionCost)}</td></tr><tr><td>${t('pricing.perCall')}</td><td>${money(comparison.payPerCallCost)}</td></tr><tr><td>${t('pricing.breakEven')}</td><td>${price > 0 ? `${count(comparison.breakEvenCalls)} · ${unitPrice(comparison.breakEvenTotalCost)}` : t('pricing.undefined')}</td></tr></tbody></table></div><p class="verdict">${verdict}</p>`;
}
function route() {
  window.scrollTo(0, 0);
  let name = location.hash.slice(2);
  if (!['wrap', 'dashboard', 'pricing', 'tour'].includes(name)) {
    name = 'wrap';
    if (location.hash !== '#/wrap') location.hash = '#/wrap';
  }
  document.querySelectorAll('.view').forEach(view => { view.hidden = view.id !== `view-${name}`; });
  document.querySelectorAll('[data-route]').forEach(link => {
    const active = link.dataset.route === name;
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  });
  if (name === 'dashboard') renderDashboard();
  if (name === 'pricing') renderPricing();
}

$('scenario').innerHTML = SCENARIOS.map(scenario => `<option value="${escapeHTML(scenario.id)}">${escapeHTML(scenario.name)}</option>`).join('');
$('scenario').addEventListener('change', event => switchScenario(event.target.value));
$('example-command').addEventListener('click', () => { $('command').value = example; $('command').focus(); });
$('command-form').addEventListener('submit', event => {
  event.preventDefault();
  const config = parseX402ifyCommand($('command').value);
  if (config.error) { message('command-message', 'error.invalidCommand'); return; }
  const lane = registerLane(config);
  selectedLane = lane.id;
  message('command-message', 'register.success', { name: lane.name, id: lane.id });
  renderAll();
});
$('lane').addEventListener('change', event => { selectedLane = event.target.value; renderLanes(); });
$('verification-only').addEventListener('change', event => { const lane = getLane(selectedLane); if (lane) lane.humanVerifiedOnly = event.target.checked; });
$('verified').addEventListener('change', renderLanes);
$('coach').addEventListener('click', event => { if (event.target.id === 'coach-retry' && !busy && coachContext) { wallet.topUp(1); renderWallet(); runCall(true); } else if (event.target.id === 'coach-retry-upstream' && !busy) { retryUpstream(); } });
$('xray-steps').addEventListener('click', event => { const button = event.target.closest('[data-xray]'); if (button) { xraySelected = Number(button.dataset.xray); renderXray(); } });
$('guide-replay').addEventListener('click', () => { location.hash = '#/wrap'; guideStep = 0; showGuide(); });
$('guide-next').addEventListener('click', () => { if (guideStep === 2) closeGuide(); else { guideStep++; renderGuide(); } });
$('guide-close').addEventListener('click', closeGuide);
$('call-api').addEventListener('click', () => runCall());
document.querySelectorAll('[data-topup]').forEach(button => button.addEventListener('click', () => { wallet.topUp(Number(button.dataset.topup)); renderWallet(); }));
$('failure-mode').addEventListener('change', event => { if (['topup', 'retry', 'retry-upstream'].includes(recovery.stage)) { event.target.value = recovery.mode; recovery.changeBlocked = true; message('recovery-message', 'recovery.pending'); } else { recovery = { mode: event.target.value, stage: 'ready', changeBlocked: false }; $('recovery-message').textContent = ''; recoveryMessage = null; } renderRecovery(); });
$('recovery-actions').addEventListener('click', event => {
  const action = event.target.closest('[data-recovery]')?.dataset.recovery;
  if (action === 'start') demonstrateFailure();
  if (action === 'topup') { wallet.topUp(1); recovery.stage = 'retry'; message('recovery-message', 'recovery.added'); renderWallet(); renderRecovery(); }
  if (action === 'retry') runCall(true);
  if (action === 'upstream') retryUpstream();
});
['cost', 'calls', 'fixed-cost', 'margin', 'compare-calls', 'subscription', 'per-call'].forEach(id => $(id).addEventListener('input', renderPricing));
window.addEventListener('hashchange', route);
window.addEventListener('resize', () => { if (location.hash === '#/dashboard') renderDashboard(); });
renderXray();
switchScenario('paid-success');
try { if (!localStorage.getItem('glassbox-guide-seen')) showGuide(); } catch { showGuide(); }
renderPricing();
route();

applyLanguage();
