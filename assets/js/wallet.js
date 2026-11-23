const round6 = value => Math.round((value + Number.EPSILON) * 1e6) / 1e6;

export function createWallet({ address = '0.0.1001', balance = 10 } = {}) {
  const wallet = {
    address,
    balance,
    history: [],
    topUp(amount) {
      if (!(amount > 0) || !Number.isFinite(amount)) {
        return { ok: false, code: 'INVALID_AMOUNT' };
      }
      wallet.balance = round6(wallet.balance + amount);
      wallet.history.push({ type: 'topUp', amount, at: new Date().toISOString(), balanceAfter: wallet.balance });
      return { ok: true, balance: wallet.balance };
    },
    charge(amount) {
      if (wallet.balance < amount) return { ok: false, code: 'INSUFFICIENT_FUNDS' };
      if (!(amount >= 0) || !Number.isFinite(amount)) return { ok: false, code: 'INVALID_AMOUNT' };
      wallet.balance = round6(wallet.balance - amount);
      wallet.history.push({ type: 'charge', amount, at: new Date().toISOString(), balanceAfter: wallet.balance });
      return { ok: true, balance: wallet.balance };
    }
  };
  return wallet;
}
