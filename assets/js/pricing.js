const round6 = value => Math.round((value + Number.EPSILON) * 1e6) / 1e6;

export function suggestPrice({ costPerCall, callsPerMonth, markup, margin, fixedMonthlyCost = 0 }) {
  const suggested = round6(costPerCall * (1 + (markup ?? margin)));
  const profit = suggested - costPerCall;
  return { suggested, markup: markup ?? margin, margin: suggested ? profit / suggested : 0, monthlyRevenue: round6(suggested * callsPerMonth), breakEvenCalls: !fixedMonthlyCost ? 0 : suggested > costPerCall ? Math.ceil(fixedMonthlyCost / profit) : Infinity };
}

export function comparePlans({ callsPerMonth, subscriptionPrice, perCallPrice }) {
  const subscriptionCost = round6(subscriptionPrice);
  const payPerCallCost = round6(perCallPrice * callsPerMonth);
  const difference = payPerCallCost - subscriptionCost;
  return { subscriptionCost, payPerCallCost, cheaper: Math.abs(difference) <= 1e-9 ? 'equal' : difference < 0 ? 'pay-per-call' : 'subscription', breakEvenCalls: Math.ceil(subscriptionPrice / perCallPrice), breakEvenTotalCost: round6(Math.ceil(subscriptionPrice / perCallPrice) * perCallPrice) };
}
