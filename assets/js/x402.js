import { fetchUpstream } from './lanes.js';

const round6 = value => Math.round((value + Number.EPSILON) * 1e6) / 1e6;
let quoteCounter = 0;
const issuedPayments = new Map();
const usedPayments = new Set();
const randomHex = () => Math.floor(Math.random() * Number.MAX_SAFE_INTEGER).toString(16);

export function effectivePrice(lane, verified) {
  const multiplier = !verified && lane.humanPricing !== false ? 10 : 1;
  return { amount: round6(lane.price * multiplier), multiplier };
}

export function createQuote(lane, caller = {}) {
  const verified = caller.verified ?? caller.humanVerified ?? false;
  if (lane.humanVerifiedOnly && !verified) {
    return { error: { code: 'human_verification_required', status: 403, message: 'Human verification is required for this lane.' } };
  }
  if (!Number.isFinite(lane.price) || lane.price < 0.000001) return { error: { code: 'PRICE_BELOW_MINIMUM_UNIT', message: 'price below minimum unit' } };
  return { id: `q-${++quoteCounter}-${randomHex()}`, status: 402, laneId: lane.id, payer: caller.payer ?? null, amount: effectivePrice(lane, verified).amount, asset: 'HBAR', payTo: lane.payTo ?? lane.wallet ?? '0.0.9999', network: 'hedera:testnet', expiresAt: Date.now() + 180000, maxTimeoutSeconds: 180 };
}

export function payQuote(quote, wallet, now = Date.now()) {
  if (quote.payer && quote.payer !== wallet.address) return { error: { code: 'PAYER_MISMATCH' } };
  if (now > quote.expiresAt) return { error: { code: 'QUOTE_EXPIRED' } };
  if (wallet.balance < quote.amount) return { error: { code: 'INSUFFICIENT_FUNDS', message: 'The wallet balance is insufficient for this quote.' } };
  if (typeof wallet.charge === 'function') {
    const result = wallet.charge(quote.amount);
    if (result && result.ok === false) return { error: { code: result.code, message: 'The wallet could not pay this quote.' } };
  } else wallet.balance = round6(wallet.balance - quote.amount);
  const payment = { id: `p-${randomHex()}`, payer: wallet.address, amount: quote.amount, quoteId: quote.id, payTo: quote.payTo, network: quote.network, signature: `demo-sig-${randomHex()}-${randomHex()}` };
  issuedPayments.set(payment.id, JSON.stringify(payment));
  return { payment };
}

export function verifyPayment(quote, payment, now = Date.now()) {
  const time = now instanceof Date ? now.getTime() : typeof now === 'object' && now !== null ? now.now : now;
  if (new Date(time).getTime() > quote.expiresAt) return { ok: false, code: 'QUOTE_EXPIRED' };
  if (payment && usedPayments.has(payment.id)) return { ok: false, code: 'PAYMENT_REPLAYED' };
  if (!payment || issuedPayments.get(payment.id) !== JSON.stringify(payment) || (quote.payer && payment.payer !== quote.payer) || payment.quoteId !== quote.id || payment.amount !== quote.amount || payment.payTo !== quote.payTo || payment.network !== quote.network) return { ok: false, code: 'BAD_SIGNATURE' };
  return { ok: true };
}

export function settlePayment(quote, payment) {
  const verification = verifyPayment(quote, payment);
  if (!verification.ok) return { error: verification };
  usedPayments.add(payment.id);
  return { receipt: { txHash: `demo-tx-${randomHex()}`, amount: quote.amount, payTo: quote.payTo, from: payment.payer, settledAt: new Date().toISOString(), simulated: true } };
}

export async function callPaidApi(lane, caller, wallet, onEvent) {
  const laneId = lane.id;
  const emit = (type, detail) => onEvent?.({ type, at: new Date().toISOString(), detail });
  emit('request_in', { laneId });
  const quote = createQuote(lane, caller);
  if (quote.error) {
    emit('blocked', { laneId, error: quote.error });
    return { ok: false, error: quote.error };
  }
  emit('quote_402', { laneId, quote });
  const { payment, error } = payQuote(quote, wallet);
  if (error) {
    emit('failed', { laneId, quote, error });
    return { ok: false, error };
  }
  emit('payment_submitted', { laneId, quote, payment });
  const verification = verifyPayment(quote, payment);
  if (!verification.ok) {
    const failure = { code: verification.code };
    emit('failed', { laneId, quote, payment, error: failure });
    return { ok: false, error: failure };
  }
  const { receipt } = settlePayment(quote, payment);
  emit('settled', { laneId, quote, payment, receipt });
  try {
    const data = await fetchUpstream(lane);
    emit('delivered', { laneId, quote, payment, receipt, data });
    return { ok: true, status: 200, data, receipt, payment, quote };
  } catch (cause) {
    const failure = { code: cause?.code ?? 'UPSTREAM_DELIVERY_FAILED' };
    emit('failed', { laneId, quote, payment, receipt, error: failure });
    return { ok: false, error: failure };
  }
}
