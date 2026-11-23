const round6 = value => Math.round((value + Number.EPSILON) * 1e6) / 1e6;
const knownTypes = new Set(['request_in', 'quote_402', 'payment_submitted', 'settled', 'delivered', 'failed', 'blocked', 'recovered']);

export function createAnalytics() {
  const counts = { quoted: 0, paid: 0, delivered: 0, failed: 0, blocked: 0, recovered: 0 };
  const lanes = new Map();
  const payers = new Map();
  const hours = Array(24).fill(0);
  let deliveredIncome = 0;
  const countKey = { quote_402: 'quoted', settled: 'paid', delivered: 'delivered', failed: 'failed', blocked: 'blocked', recovered: 'recovered' };

  function ingest(event) {
    if (!event || !knownTypes.has(event.type)) return;
    if (countKey[event.type]) counts[countKey[event.type]]++;
    if ((event.type === 'settled' || event.type === 'delivered') && event.laneId != null) {
      if (!lanes.has(event.laneId)) lanes.set(event.laneId, { income: 0, requests: 0 });
      const lane = lanes.get(event.laneId);
      if (event.type === 'settled') lane.income = round6(lane.income + (event.amount ?? 0));
      else lane.requests++;
    }
    if (event.type === 'settled' && event.payer) {
      if (!payers.has(event.payer)) payers.set(event.payer, { spend: 0, calls: 0 });
      const payer = payers.get(event.payer);
      payer.spend = round6(payer.spend + (event.amount ?? 0));
      payer.calls++;
    }
    if (event.type === 'delivered') {
      deliveredIncome = round6(deliveredIncome + (event.amount ?? 0));
      const hour = new Date(event.at ?? Date.now()).getHours();
      if (!Number.isNaN(hour)) hours[hour]++;
    }
  }

  function snapshot() {
    const revenueByLane = Object.fromEntries([...lanes].map(([id, bucket]) => [id, { ...bucket }]));
    const buckets = Object.values(revenueByLane);
    const totalIncome = round6(buckets.reduce((sum, bucket) => sum + bucket.income, 0));
    const totalRequests = buckets.reduce((sum, bucket) => sum + bucket.requests, 0);
    return {
      totalIncome, totalRequests, avgPrice: counts.paid ? round6(totalIncome / counts.paid) : 0, deliveredIncome, avgDeliveredPrice: totalRequests ? round6(deliveredIncome / totalRequests) : 0,
      byEndpoint: [...lanes].map(([key, bucket]) => ({ key, value: bucket.requests })).sort((a, b) => b.value - a.value),
      byHour: hours.slice(),
      byPayer: [...payers].map(([payer, bucket]) => ({ payer, ...bucket })).sort((a, b) => b.spend - a.spend),
      funnel: { ...counts, abandoned: Math.max(0, counts.quoted - counts.paid), paidRate: counts.quoted ? counts.paid / counts.quoted : 0, deliveredRate: counts.paid ? counts.delivered / counts.paid : 0 },
      revenueByLane
    };
  }
  return { ingest, snapshot };
}
