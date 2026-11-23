import { createRequire } from 'node:module';
import { readFile, mkdtemp, cp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom');
const dir = await mkdtemp(join(tmpdir(), 'glassbox-smoke-'));
try {
  await cp('assets/js', dir, { recursive: true });
  await writeFile(join(dir, 'package.json'), '{"type":"module"}');
  const dom = new JSDOM(await readFile('index.html', 'utf8'), { url: 'https://example.test/#/wrap', pretendToBeVisual: true });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, location: dom.window.location, localStorage: dom.window.localStorage });
  dom.window.scrollTo = () => {};
  localStorage.setItem('glassbox402.lang', 'zh');
  await import(`file://${join(dir, 'app.js')}`);
  const $ = id => document.getElementById(id);
  const click = id => $(id).click();
  const wait = () => new Promise(resolve => setTimeout(resolve, 500));
  assert.equal($('guide').hidden, false); click('guide-close'); assert.equal($('guide').hidden, true); assert.equal(localStorage.getItem('glassbox-guide-seen'), '1');
  click('guide-replay'); assert.equal($('guide').hidden, false); click('guide-close');
  click('call-api'); await wait(); assert.equal($('interpretation').hidden, false); assert.match($('interpretation').textContent, /本次支付/); assert.equal(document.querySelector('[data-xray="4"]').classList.contains('active'), true);
  const quoteStatuses = () => [...document.querySelectorAll('.receipt-line')].filter(line => line.querySelector('strong')?.textContent === '402 · 需要支付').map(line => line.querySelector('.receipt-status').textContent);
  assert.deepEqual(quoteStatuses(), ['已支付']);
  const balance = $('wallet-balance').textContent; const receipt = $('receipt-log').textContent;
  $('scenario').value = 'insufficient-then-recover'; $('scenario').dispatchEvent(new dom.window.Event('change'));
  assert.equal($('wallet-balance').textContent, balance); assert.ok($('receipt-log').textContent.includes(receipt));
  $('command').value = 'npx x402ify https://api.weather.example --price 10.5 --wallet 0.0.9999'; $('command-form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  click('call-api'); await wait(); assert.equal($('coach').hidden, false); assert.match($('coach').textContent, /余额不足/); assert.equal(document.querySelector('[data-xray="1"]').classList.contains('active'), true);
  click('coach-retry'); await wait(); assert.equal($('coach').hidden, true); assert.match($('interpretation').textContent, /本次支付/); assert.equal(document.querySelector('[data-xray="4"]').classList.contains('active'), true);
  assert.deepEqual(quoteStatuses(), ['已支付', '失败', '已支付']);
  document.querySelector('[data-xray="1"]').click(); assert.match($('xray-detail').textContent, /quote_402/);
  console.log('PASS receipt quote status updates to PAID / FAILED');
  console.log('PASS guide appears, closes and reopens');
  console.log('PASS successful call interpretation and protocol progression');
  console.log('PASS scenario retains wallet and receipt');
  console.log('PASS insufficient funds coach tops up and retries successfully');
  console.log('PASS protocol step details');

  const buttons = [...document.querySelectorAll('.lang-btn')];
  assert.equal(buttons.length, 2);
  const en = buttons.find(button => button.dataset.lang === 'en');
  const zh = buttons.find(button => button.dataset.lang === 'zh');
  assert.ok(en && zh);
  $('command').value = 'npx x402ify https://api.weather.example --price 100 --wallet 0.0.9999';
  $('command-form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  click('call-api'); await wait();
  en.click();
  for (const [element, expected] of [[$('interpretation'), /Interpretation/], [document.querySelector('.receipt-line strong'), /Request received/], [$('coach-title'), /Failure coach/]]) { assert.match(element.textContent, expected); assert.doesNotMatch(element.textContent, /[\u3400-\u9fff]/); }
  assert.equal(en.getAttribute('aria-pressed'), 'true');
  zh.click();
  for (const element of [$('interpretation'), document.querySelector('.receipt-line strong'), $('coach-title')]) assert.match(element.textContent, /[\u3400-\u9fff]/);
  assert.equal(localStorage.getItem('glassbox402.lang'), 'zh');
  async function fresh(language, stored, suffix) {
    const next = new JSDOM(await readFile('index.html', 'utf8'), { url: 'https://example.test/#/wrap', pretendToBeVisual: true });
    Object.defineProperty(next.window.navigator, 'language', { value: language, configurable: true });
    if (stored) next.window.localStorage.setItem('glassbox402.lang', stored);
    Object.assign(globalThis, { window: next.window, document: next.window.document, location: next.window.location, localStorage: next.window.localStorage });
    Object.defineProperty(globalThis, 'navigator', { value: next.window.navigator, configurable: true });
    next.window.scrollTo = () => {};
    await import(`file://${join(dir, 'app.js')}?${suffix}`);
    return next;
  }
  const persisted = localStorage.getItem('glassbox402.lang');
  await fresh('en-US', persisted, 'persist'); assert.equal(document.documentElement.lang, 'zh-CN');
  await fresh('zh-CN', null, 'zh'); assert.equal(document.documentElement.lang, 'zh-CN');
  await fresh('en-US', null, 'en'); assert.equal(document.documentElement.lang, 'en');
  console.log('PASS i18n toggle, receipt, coach, persistence and browser language');

} finally { await rm(dir, { recursive: true, force: true }); }
