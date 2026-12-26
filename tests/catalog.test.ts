import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  orderChain,
  processPriceCents,
  quoteChain,
  formatCents,
  formatRate,
} from '../lib/catalog.js';
import { generateAgentKey, hashAgentKey, agentKeyPrefix } from '../lib/keys.js';
import { buildPlug } from '../lib/plug.js';

test('price math mirrors the app: rate x seconds, rounded to cents', () => {
  assert.equal(processPriceCents('soundtrack', 44), 44); // $0.01/s x 44s
  assert.equal(processPriceCents('captions', 44), 9); // $0.002/s x 44s = $0.088 -> 9c
  assert.equal(processPriceCents('cut', 44), 0); // house step
  assert.equal(processPriceCents('soundtrack', null), null); // unknown length is unpriced
});

test('chain order is the panel grid order, not press order', () => {
  assert.deepEqual(orderChain(['soundtrack', 'captions']), ['captions', 'soundtrack']);
});

test('quote totals the available steps', () => {
  const quote = quoteChain({ chain: ['soundtrack'], durationSeconds: 30 });
  assert.equal(quote.ok, true);
  if (quote.ok) {
    assert.equal(quote.totalCents, 30);
    assert.equal(quote.lines[0].label, 'SOUNDTRACK');
  }
});

test('quote refuses a stub step by name, and styles by name', () => {
  const blur = quoteChain({ chain: ['blur'], durationSeconds: 30 });
  assert.equal(blur.ok, false);
  if (!blur.ok) assert.match(blur.error, /BLUR cannot run through the Plug yet/);
  const styles = quoteChain({ chain: ['styles'], durationSeconds: 30 });
  assert.equal(styles.ok, false);
  if (!styles.ok) assert.match(styles.error, /designed state only/);
});

test('quote refuses a paid step on an unknown-length video', () => {
  const quote = quoteChain({ chain: ['soundtrack'], durationSeconds: null });
  assert.equal(quote.ok, false);
  if (!quote.ok) assert.match(quote.error, /length is not known/);
});

test('quote refuses unknown processes and empty chains', () => {
  assert.equal(quoteChain({ chain: ['nope'], durationSeconds: 10 }).ok, false);
  assert.equal(quoteChain({ chain: [], durationSeconds: 10 }).ok, false);
});

test('money shapes match the app', () => {
  assert.equal(formatCents(30), '$0.30');
  assert.equal(formatCents(0), '$0.00');
  assert.equal(formatRate(0.01), '$0.01/s');
  assert.equal(formatRate(0.002), '$0.002/s');
  assert.equal(formatRate(0.07), '$0.07/s');
});

test('keys: sc_ shape, sha256 hash, display prefix', () => {
  const generated = generateAgentKey();
  assert.match(generated.raw, /^sc_[A-Za-z0-9_-]{43}$/);
  assert.equal(generated.keyHash, hashAgentKey(generated.raw));
  assert.equal(generated.keyHash.length, 64);
  assert.equal(agentKeyPrefix(generated.raw), `${generated.raw.slice(0, 8)}…${generated.raw.slice(-4)}`);
});

test('the plug carries the key exactly once and names the flow', () => {
  const plug = buildPlug({ rawKey: 'sc_TESTKEY', organizationName: 'Acme' });
  assert.equal(plug.split('sc_TESTKEY').length - 1, 1); // the key appears exactly once
  assert.match(plug, /api\/plug\/manifest/);
  assert.match(plug, /api\/plug\/quote/);
  assert.match(plug, /No run starts without the user approving the chain total/);
});
