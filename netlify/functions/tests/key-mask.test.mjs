import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskKey, keyHtml, createRevealer, REVEAL_MS } from '../../../js/key-mask.js';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

test('maskKey keeps the first and last group only', () => {
  assert.equal(maskKey('EXILE-PRVW1-ACTIV-7K2M9-QF4XD'), 'EXILE-•••••-•••••-•••••-QF4XD');
  assert.equal(maskKey('ABCD1234WXYZ'), 'ABCD••••WXYZ');
  assert.equal(maskKey('ABCDEF'), '••••••');
  assert.equal(maskKey(''), '');
  assert.equal(maskKey(null), '');
});

test('keyHtml prints the masked key with Show and Copy, never the key as text', () => {
  const html = keyHtml('EXILE-PRVW1-ACTIV-7K2M9-QF4XD', esc);
  assert.match(html, /EXILE-•••••-•••••-•••••-QF4XD/);
  assert.match(html, /data-key-show/);
  assert.match(html, /data-key-copy/);
  assert.ok(!/>EXILE-PRVW1-ACTIV-7K2M9-QF4XD</.test(html), 'the full key is not visible text');
});

test('a revealed key hides itself again after 30 seconds', () => {
  assert.equal(REVEAL_MS, 30000);
  const timers = [];
  const el = { textContent: 'EXILE-•••••-•••••-•••••-QF4XD', dataset: { key: 'EXILE-PRVW1-ACTIV-7K2M9-QF4XD' }, button: { textContent: 'Show' } };
  const view = { text: (e, t) => { e.textContent = t; }, label: (e, t) => { e.button.textContent = t; } };
  const r = createRevealer({ setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimer: () => {}, view });
  r.toggle(el);
  assert.equal(el.textContent, 'EXILE-PRVW1-ACTIV-7K2M9-QF4XD');
  assert.equal(el.button.textContent, 'Hide');
  assert.equal(timers[0].ms, 30000);
  timers[0].fn();
  assert.equal(el.textContent, 'EXILE-•••••-•••••-•••••-QF4XD');
  assert.equal(el.button.textContent, 'Show');
  r.toggle(el); r.toggle(el);
  assert.equal(el.textContent, 'EXILE-•••••-•••••-•••••-QF4XD', 'Hide masks it at once');
});

test('compact keys for tables: first and last group only', () => {
  const html = keyHtml('EXILE-PRVW1-ACTIV-7K2M9-QF4XD', esc, { compact: true });
  assert.match(html, />EXILE…QF4XD</);
  assert.match(html, /data-key="EXILE-PRVW1-ACTIV-7K2M9-QF4XD"/, 'Show and Copy still use the whole key');
  assert.match(html, /data-compact/);
});
