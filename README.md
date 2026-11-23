# Glassbox402

> Turn any API into an x402 pay-per-call API. Track it all in one place.

A self-contained static web demo (GitHub Pages, no login, no API keys, no
real wallet). All code here is written from scratch.

## What it is

A self-contained static web demo (GitHub Pages, no login, no API keys, no real wallet):

- **`npx x402ify` command simulator** — type the command, register a lane, and watch the full 402 loop run live: request → 402 quote → pay → verify → settle → 200 with data.
- **Revenue dashboard** — income, payments, analytics, and a quote → paid → delivered conversion funnel.
- **"Price my API" estimator** — suggest a per-call price from upstream cost, volume and margin; before/after comparison vs subscriptions.
- **Payment-failure recovery simulator** — insufficient funds, expired quotes, facilitator timeouts, each with a guided recovery path.
- **Product walkthrough** (`#/tour`, in Chinese) — the problem and how to use the demo.

## Real vs simulated

- **Real**: the 402 negotiation state machine, the demo wallet, pricing math, analytics aggregation, and every scenario assertion all run as real code in the browser.
- **Simulated (labelled in the demo)**: on-chain settlement (demo wallet + mock facilitator, demo transaction hashes), World ID human verification, and HBAR itself. No real funds move.

## Design highlights

1. Zero-setup demo: no Hedera account, API keys, Railway deploy or MetaMask — open the page and play.
2. "Price my API" estimator — sellers usually have to guess a price; this computes one from upstream cost, volume and margin.
3. Conversion funnel analytics — shows income and where money is lost (quotes never paid, failed payments).
4. Payment-failure recovery paths — each failure comes with a guided recovery path instead of a bare error.
5. Built-in demo wallet with one-click top-up — no pre-funded wallet needed.
6. Single-chain focus (Hedera testnet-style, HBAR) — one complete loop, done deeply.

## Repo layout

```
index.html            demo app (#/wrap, #/dashboard, #/pricing, #/tour)
assets/css/style.css  "receipt / ledger" visual identity
assets/js/            x402.js, wallet.js, lanes.js, analytics.js, pricing.js, scenarios.js, app.js
test-data/            scenario fixtures + expected results
scripts/verify.mjs    Node verification: runs every scenario, asserts expected vs actual
```

## Spec

See the workspace spec file for the full analysis and feature spec.

## License

MIT
