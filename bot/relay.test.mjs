import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventFor, outcomeFor, sendToSite } from './relay.mjs';

const CHANNEL = '900000000000000009';
const base = { authorIsBot: false, authorId: '200000000000000002', isThread: true, parentId: CHANNEL, threadId: '800000000000000001', id: '600000000000000001', content: 'Hello', hasAttachments: false };

test('replies in a chat thread become message events', () => {
  assert.deepEqual(eventFor(base, CHANNEL), { type: 'message', threadId: base.threadId, messageId: base.id, discordUserId: base.authorId, body: 'Hello' });
});

test('everything else is ignored: bots, other channels, staff notes, empty messages', () => {
  assert.equal(eventFor({ ...base, authorIsBot: true }, CHANNEL), null);
  assert.equal(eventFor({ ...base, isThread: false }, CHANNEL), null);
  assert.equal(eventFor({ ...base, parentId: '123' }, CHANNEL), null);
  assert.equal(eventFor({ ...base, content: '// checking their order first' }, CHANNEL), null);
  assert.equal(eventFor({ ...base, content: '   ' }, CHANNEL), null);
  assert.match(eventFor({ ...base, content: '', hasAttachments: true }, CHANNEL).note, /Only text/);
});

test('!close closes', () => {
  assert.deepEqual(eventFor({ ...base, content: '!close thanks' }, CHANNEL), { type: 'close', threadId: base.threadId, discordUserId: base.authorId });
});

test('what staff see after the site answers', () => {
  const msg = { type: 'message' };
  assert.deepEqual(outcomeFor(msg, { ok: true, accepted: true }), { react: '✅' });
  assert.equal(outcomeFor({ type: 'close' }, { ok: true, accepted: true }).react, '🔒');
  assert.match(outcomeFor(msg, { ok: true, accepted: false, reason: 'not-staff' }).reply, /Not sent/);
  assert.equal(outcomeFor(msg, null).react, '⚠️');
  assert.equal(outcomeFor(msg, { ok: false, code: 'unauthenticated' }).react, '⚠️');
});

test('sends with the secret and retries server errors, but not refusals', async () => {
  const calls = [];
  const answers = [new Response('{}', { status: 502 }), new Response(JSON.stringify({ ok: true, accepted: true }), { status: 200 })];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return answers.shift(); };
  const result = await sendToSite({ type: 'message' }, { siteUrl: 'https://example.test/', secret: 's3cret', fetchImpl, wait: async () => {} });
  assert.deepEqual(result, { ok: true, accepted: true });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://example.test/api/chat-bot-event');
  assert.equal(calls[0].init.headers['x-chat-bot-secret'], 's3cret');

  const refused = [];
  const once = async () => { refused.push(1); return new Response(JSON.stringify({ ok: false, code: 'unauthenticated' }), { status: 401 }); };
  assert.equal((await sendToSite({}, { siteUrl: 'https://example.test', secret: 'x', fetchImpl: once, wait: async () => {} })).code, 'unauthenticated');
  assert.equal(refused.length, 1);
});
