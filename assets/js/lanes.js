const clone = value => JSON.parse(JSON.stringify(value));

export const LANES = [
  { id: 'weather', name: 'Weather API', upstream: 'https://api.weather.example/current', price: 0.01, method: 'GET', payTo: '0.0.9999', sample: 'GET /current', sampleResponse: { location: 'Singapore', tempC: 31, condition: 'Partly cloudy', humidity: 78 } },
  { id: 'jokes', name: 'Jokes API', upstream: 'https://api.jokes.example/random', price: 0.01, method: 'GET', payTo: '0.0.9999', sample: 'GET /random', sampleResponse: { joke: 'Why do programmers prefer dark mode? Because light attracts bugs.', category: 'programming' } },
  { id: 'token-price', name: 'Token Price API', upstream: 'https://api.tokenprice.example/price?symbol=HBAR', price: 0.02, method: 'GET', payTo: '0.0.9999', humanPricing: true, sample: 'GET /price?symbol=HBAR', sampleResponse: { symbol: 'HBAR', priceUsd: 0.12, change24h: 1.8 } },
  { id: 'uniswap-pools', name: 'Uniswap Pools (GraphQL)', upstream: 'https://api.thegraph.com/subgraphs/name/uniswap/uniswap-v3', price: 0.02, method: 'POST', payTo: '0.0.9999', sample: 'POST { pools { id } }', sampleResponse: { data: { pools: [{ id: '0x1234567890', token0: { symbol: 'USDC' }, token1: { symbol: 'WETH' }, totalValueLockedUSD: '1234567.89' }] } } }
];

let registry;
export function resetLanes() {
  registry = clone(LANES);
}
resetLanes();

export function parseX402ifyCommand(cmd) {
  const invalid = () => ({ error: { code: 'INVALID_COMMAND', message: 'Provide an HTTP URL and a positive --price.' } });
  if (typeof cmd !== 'string') return invalid();
  const tokens = cmd.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g);
  if (!tokens || tokens[0] !== 'npx' || tokens[1] !== 'x402ify') return invalid();
  const args = tokens.slice(2).map(token => token.replace(/"([^"]*)"|'([^']*)'/g, (_, double, single) => double ?? single));
  let upstream;
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith('--')) {
      const equals = arg.indexOf('=');
      const key = equals < 0 ? arg.slice(2) : arg.slice(2, equals);
      const value = equals < 0 ? args[++i] : arg.slice(equals + 1);
      if (!value || value.startsWith('--')) return invalid();
      flags[key] = value;
    } else if (!upstream) {
      upstream = arg;
    } else return invalid();
  }
  let url;
  try { url = new URL(upstream); } catch { return invalid(); }
  const price = Number(flags.price);
  if (!['http:', 'https:'].includes(url.protocol) || !flags.price || !Number.isFinite(price) || price <= 0) return invalid();
  if (flags['human-pricing'] && !['on', 'off'].includes(flags['human-pricing'])) return invalid();
  return { ...(flags['human-pricing'] ? { humanPricing: flags['human-pricing'] !== 'off' } : {}), upstream, price, wallet: flags.wallet ?? '0.0.9999', name: flags.name ?? url.hostname, sample: flags.sample ?? '' };
}

export function registerLane(config) {
  const base = new URL(config.upstream).hostname.toLowerCase().replace(/^www\./, '').replace(/\./g, '-');
  let id = base;
  for (let suffix = 2; getLane(id); suffix++) id = `${base}-${suffix}`;
  const lane = { id, name: config.name, upstream: config.upstream, price: config.price, humanPricing: config.humanPricing, method: config.method ?? 'GET', payTo: config.wallet ?? '0.0.9999', sample: config.sample ?? '', sampleResponse: { upstream: config.upstream, ok: true } };
  registry.push(lane);
  return lane;
}
export function getLane(id) { return registry.find(lane => lane.id === id); }
export function listLanes() { return registry.slice(); }

export async function fetchUpstream(lane, params, options = {}) {
  const resolved = typeof lane === 'string' ? getLane(lane) : lane;
  await new Promise(resolve => setTimeout(resolve, options.latencyMs ?? (150 + Math.floor(Math.random() * 251))));
  if (options.fail) {
    const error = new Error('Upstream request failed');
    error.code = options.failCode ?? 'UPSTREAM_DELIVERY_FAILED';
    throw error;
  }
  if (!resolved) throw new Error('Unknown lane');
  return { ...clone(resolved.sampleResponse), simulated: true, note: 'Sample response; this URL was not requested.' };
}
