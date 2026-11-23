const caller = verified => ({ verified, payer: '0.0.1001' });
const standardFunnel = { quoted: 1, paid: 1, delivered: 1, failed: 0, abandoned: 0, recovered: 0 };

export const SCENARIOS = [
  {
    id: 'paid-success', name: 'Paid call succeeds', description: 'Pay a weather quote and receive the mock response.',
    initialWallet: { address: '0.0.1001', balance: 10 }, lanes: ['weather'],
    steps: [{ do: 'call', lane: 'weather', caller: caller(true) }],
    expected: { balance: 9.99, totalIncome: 0.01, totalRequests: 1, funnel: { ...standardFunnel } }
  },
  {
    id: 'insufficient-then-recover', name: 'Insufficient funds and recovery', description: 'Top up after a failed payment and retry.',
    initialWallet: { address: '0.0.1001', balance: 0.005 }, lanes: ['jokes'],
    steps: [{ do: 'callExpectFail', lane: 'jokes', caller: caller(true), code: 'INSUFFICIENT_FUNDS' }, { do: 'topUp', amount: 1 }, { do: 'call', lane: 'jokes', caller: caller(true) }, { do: 'recovered' }],
    expected: { balance: 0.995, totalIncome: 0.01, totalRequests: 1, funnel: { quoted: 2, paid: 1, delivered: 1, failed: 1, abandoned: 1, recovered: 1 } }
  },
  {
    id: 'human-vs-bot', name: 'Human and unverified pricing', description: 'Compare verified and unverified prices and a verification-only lane.',
    initialWallet: { address: '0.0.1001', balance: 10 }, lanes: ['token-price'],
    steps: [{ do: 'call', lane: 'token-price', caller: caller(true) }, { do: 'call', lane: 'token-price', caller: caller(false) }, { do: 'callBlocked', lane: 'token-price', caller: caller(false), code: 'human_verification_required', laneOverrides: { humanVerifiedOnly: true, blockBots: true } }],
    expected: { balance: 9.78, totalIncome: 0.22, totalRequests: 2, funnel: { quoted: 2, paid: 2, delivered: 2, failed: 0, abandoned: 0, recovered: 0, blocked: 1 } }
  },
  {
    id: 'pricing-points', name: 'Pricing points', description: 'Call the GraphQL lane and compare pricing plans.',
    initialWallet: { address: '0.0.1001', balance: 10 }, lanes: ['uniswap-pools'],
    steps: [{ do: 'call', lane: 'uniswap-pools', caller: caller(true) }],
    expected: { balance: 9.98, totalIncome: 0.02, totalRequests: 1, pricing: { suggestPrice: { input: { costPerCall: 0.002, callsPerMonth: 10000, markup: 0.5 }, output: { suggested: 0.003, markup: 0.5, margin: 1 / 3, monthlyRevenue: 30, breakEvenCalls: 0 } }, comparePlans: { input: { callsPerMonth: 10000, subscriptionPrice: 20, perCallPrice: 0.003 }, output: { subscriptionCost: 20, payPerCallCost: 30, cheaper: 'subscription', breakEvenCalls: 6667, breakEvenTotalCost: 20.001 } } }, funnel: { ...standardFunnel } }
  },
  {
    id: 'quote-expired', name: 'Expired quote', description: 'Verify an expired quote, then obtain a fresh quote and call successfully.',
    initialWallet: { address: '0.0.1001', balance: 10 }, lanes: ['weather'],
    steps: [{ do: 'verifyExpired' }, { do: 'call', lane: 'weather', caller: caller(true) }],
    expected: { balance: 9.99, totalIncome: 0.01, totalRequests: 1, funnel: { ...standardFunnel } }
  }
];

export function getScenario(id) {
  const scenario = SCENARIOS.find(item => item.id === id);
  return scenario ? JSON.parse(JSON.stringify(scenario)) : undefined;
}
