import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import send, { config as sendConfig } from '../chat-send.mjs';
import seen, { config as seenConfig } from '../chat-seen.mjs';
import close, { config as closeConfig } from '../chat-close.mjs';
import botEvent, { config as botConfig } from '../chat-bot-event.mjs';
import saveMember from '../staff-save-member.mjs';
import { world, call, captureErrors, ADMIN } from '../lib/testing/fakes.mjs';

let w;
afterEach(() => { if (w) w.close(); w = null; });

const SECRET = 'test-bot-secret-0123456789';
const OWNER_DISCORD = '100000000000000001';
const HELPER_DISCORD = '200000000000000002';
const STRANGER_DISCORD = '300000000000000003';
const CHAT_ENV = { DISCORD_BOT_TOKEN: 'test-bot-token', DISCORD_CHAT_CHANNEL_ID: '900000000000000009', DISCORD_OWNER_ID: OWNER_DISCORD, CHAT_BOT_SECRET: SECRET };

function setUp({ env = CHAT_ENV, discord } = {}) {
  w = world({
    env,
    discord,
    seed: {
      forum_users: { 'cust-1': { name: 'Buyer', nameLower: 'buyer' }, 'helper-1': { name: 'Helper', nameLower: 'helper' } },
      account_keys: { 'EXILE-CHAT-TEST-00001': { uid: 'cust-1', productId: 'exile-rr', planDays: 30 } }
    }
  });
  return {
    owner: w.auth.addUser({ uid: ADMIN, email: 'owner@example.test' }),
    customer: w.auth.addUser({ uid: 'cust-1', email: 'buyer@example.test' }),
    unnamed: w.auth.addUser({ uid: 'cust-2', email: 'new@example.test' }),
    helper: w.auth.addUser({ uid: 'helper-1', email: 'helper@example.test' })
  };
}

const say = (token, body) => call(send, '/api/chat-send', { token, body: { body } });
const bot = (body, secret = SECRET) => call(botEvent, '/api/chat-bot-event', { body, headers: { 'x-chat-bot-secret': secret } });
const chatMessages = () => w.db.all('chat_messages');
let nextId = 500000000000000000n;
const reply = (discordUserId, body) => bot({ type: 'message', threadId: w.net.discord.threads[0].id.replace('thread-', '80000000000000000'), messageId: String(nextId++), discordUserId, body });

test('paths', () => {
  assert.equal(sendConfig.path, '/api/chat-send');
  assert.equal(seenConfig.path, '/api/chat-seen');
  assert.equal(closeConfig.path, '/api/chat-close');
  assert.equal(botConfig.path, '/api/chat-bot-event');
});

test('a customer\'s first message opens a thread with who they are, then posts the message without pings', async () => {
  const { customer } = setUp();
  const { status } = await say(customer, 'Hi @everyone, my key won\'t start');
  assert.equal(status, 200);
  const d = w.net.discord;
  assert.equal(d.threads.length, 1);
  assert.equal(d.threads[0].parent, CHAT_ENV.DISCORD_CHAT_CHANNEL_ID);
  assert.equal(d.threads[0].auth, 'Bot test-bot-token');
  assert.match(d.threads[0].name, /^#1 · Buyer/);
  assert.equal(d.messages.length, 2);
  assert.match(d.messages[0].content, /buyer@example\.test/);
  assert.match(d.messages[0].content, /EXILE-…0001/);
  assert.ok(!d.messages[0].content.includes('EXILE-CHAT-TEST-00001'), 'the full key stays out of Discord');
  assert.match(d.messages[1].content, /\*\*Buyer:\*\* Hi @everyone/);
  for (const m of d.messages) assert.deepEqual(m.allowed_mentions, { parse: [] });

  const chat = w.db._read('chats/cust-1');
  assert.equal(chat.status, 'open');
  assert.equal(chat.threadId, 'thread-1');
  assert.equal(chatMessages().length, 1);
  assert.equal(chatMessages()[0].from, 'customer');

  // The next message goes into the same thread.
  await new Promise(r => setTimeout(r, 1100));
  await say(customer, 'Still stuck');
  assert.equal(d.threads.length, 1);
  assert.equal(d.messages.length, 3);
});

test('sending needs a username, a message, and some patience', async () => {
  const { customer, unnamed } = setUp();
  assert.equal((await call(send, '/api/chat-send', { body: { body: 'hi' } })).status, 401);
  const noName = await say(unnamed, 'hi');
  assert.equal(noName.status, 400);
  assert.match(noName.data.message, /username/);
  assert.equal((await say(customer, '   ')).status, 400);
  assert.equal((await say(customer, 'x'.repeat(2001))).status, 400);
  assert.equal((await say(customer, 'one')).status, 200);
  const fast = await say(customer, 'two');
  assert.equal(fast.status, 429);
});

test('without Discord set up chat is refused; when Discord fails, the message is still saved', async () => {
  const { customer } = setUp({ env: { ...CHAT_ENV, DISCORD_BOT_TOKEN: null } });
  const closed = await say(customer, 'hello');
  assert.equal(closed.status, 503);
  assert.match(closed.data.message, /isn't open yet/);
  assert.equal(chatMessages().length, 0);
  w.close();

  const second = setUp({ discord: { fail: true } });
  const logged = captureErrors();
  try {
    assert.equal((await say(second.customer, 'hello')).status, 200);
  } finally { logged.restore(); }
  assert.equal(w.db._read('chats/cust-1').relayFailed, true);
  assert.ok(!logged.lines.join(' ').includes('test-bot-token'));
});

test('the bot event needs the secret', async () => {
  setUp();
  assert.equal((await bot({ type: 'message' }, 'wrong')).status, 401);
  assert.equal((await call(botEvent, '/api/chat-bot-event', { body: { type: 'message' } })).status, 401);
  w.close();
  setUp({ env: { ...CHAT_ENV, CHAT_BOT_SECRET: null } });
  assert.equal((await bot({ type: 'message' })).status, 503);
});

test('only linked staff with "Answer live chat" can reply; replies are emailed when the customer is away', async () => {
  const { owner, customer } = setUp();
  await say(customer, 'Help please');
  // The fake hands out thread-1; the bot sends Discord's numeric thread id. Point the chat at one.
  const threadId = '800000000000000001';
  w.db._update('chats/cust-1', { threadId });
  w.net.discord.threads[0].id = 'thread-1';

  const stranger = await reply(STRANGER_DISCORD, 'I am not staff');
  assert.deepEqual(stranger.data, { ok: true, accepted: false, reason: 'not-staff' });

  // A staff member without a linked Discord ID can't answer; once linked, with chat.answer, they can.
  await call(saveMember, '/api/staff-save-member', { token: owner, body: { email: 'helper@example.test', roleId: 'support', grant: [], revoke: [], discordId: HELPER_DISCORD } });
  const badId = await call(saveMember, '/api/staff-save-member', { token: owner, body: { email: 'helper@example.test', roleId: 'support', grant: [], revoke: [], discordId: '12ab' } });
  assert.equal(badId.status, 400);

  const answered = await reply(HELPER_DISCORD, 'Try running it as admin.');
  assert.equal(answered.data.accepted, true);
  const staffMessage = chatMessages().find(m => m.from === 'staff');
  assert.equal(staffMessage.staffName, 'Helper');
  assert.equal(staffMessage.body, 'Try running it as admin.');
  // The customer was seen a moment ago: no email.
  assert.equal(w.net.resend.sent.length, 0);

  // Away for 10 minutes: emailed, once per 15 minutes.
  w.db._update('chats/cust-1', { customerSeenAt: new Date(Date.now() - 10 * 60000) });
  await reply(OWNER_DISCORD, 'Did that work?');
  await reply(OWNER_DISCORD, 'Let us know.');
  assert.equal(w.net.resend.sent.length, 1);
  assert.equal(w.net.resend.sent[0].to[0], 'buyer@example.test');
  assert.match(w.net.resend.sent[0].subject, /replied to your chat/);
  assert.match(w.net.resend.sent[0].html, /Did that work\?/);

  // Never allowed to answer chat any more: refused.
  await call(saveMember, '/api/staff-save-member', { token: owner, body: { email: 'helper@example.test', roleId: 'support', grant: [], revoke: ['chat.answer'] } });
  assert.equal((await reply(HELPER_DISCORD, 'hello?')).data.accepted, false);
});

test('a retried Discord message is saved once; unknown threads are refused', async () => {
  const { customer } = setUp();
  await say(customer, 'Help');
  w.db._update('chats/cust-1', { threadId: '800000000000000001' });
  const event = { type: 'message', threadId: '800000000000000001', messageId: '600000000000000001', discordUserId: OWNER_DISCORD, body: 'Hi!' };
  await bot(event);
  await bot(event);
  assert.equal(chatMessages().filter(m => m.from === 'staff').length, 1);
  const lost = await bot({ ...event, threadId: '800000000000000999', messageId: '600000000000000002' });
  assert.equal(lost.data.reason, 'no-chat');
});

test('closing from Discord or by the customer; a new message reopens', async () => {
  const { customer } = setUp();
  await say(customer, 'Help');
  w.db._update('chats/cust-1', { threadId: '800000000000000001' });
  assert.equal((await bot({ type: 'close', threadId: '800000000000000001', discordUserId: OWNER_DISCORD })).data.accepted, true);
  assert.equal(w.db._read('chats/cust-1').status, 'closed');
  assert.match(chatMessages().at(-1).body, /closed this chat/);

  await new Promise(r => setTimeout(r, 1100));
  await say(customer, 'One more thing');
  assert.equal(w.db._read('chats/cust-1').status, 'open');
  // A new chat is a new ticket, in its own thread; earlier messages keep their ticket
  const chat = w.db._read('chats/cust-1');
  assert.equal(chat.ticket, 2);
  assert.equal(w.net.discord.threads.length, 2);
  assert.match(w.net.discord.threads[1].name, /^#2 · Buyer/);
  assert.match(w.net.discord.messages.find(m => m.content.includes('ticket #2')).content, /New live chat · ticket #2/);
  assert.deepEqual(chatMessages().map(m => [m.ticket, m.from]), [[1, 'customer'], [1, 'system'], [2, 'customer']]);

  assert.equal((await call(close, '/api/chat-close', { token: customer })).status, 200);
  assert.equal(w.db._read('chats/cust-1').status, 'closed');
  assert.match(w.net.discord.messages.at(-1).content, /ended the chat/);
  assert.equal((await call(seen, '/api/chat-seen', { token: customer })).status, 200);
});

test('staff who answer chat can read past chats; others can\'t', async () => {
  const { owner, customer, helper } = setUp();
  await say(customer, 'First question');
  w.db._update('chats/cust-1', { threadId: '800000000000000001' });
  await bot({ type: 'message', threadId: '800000000000000001', messageId: '600000000000000009', discordUserId: OWNER_DISCORD, body: 'Answer' });

  const { default: staffChats, config } = await import('../staff-chats.mjs');
  assert.equal(config.path, '/api/staff-chats');
  assert.equal((await call(staffChats, '/api/staff-chats', { token: customer })).status, 403);
  await call(saveMember, '/api/staff-save-member', { token: owner, body: { email: 'helper@example.test', roleId: 'moderator', grant: [], revoke: [] } });
  assert.equal((await call(staffChats, '/api/staff-chats', { token: helper })).status, 403);

  const list = (await call(staffChats, '/api/staff-chats', { token: owner })).data.chats;
  assert.equal(list.length, 1);
  assert.equal(list[0].name, 'Buyer');
  assert.equal(list[0].status, 'open');
  assert.equal(list[0].lastMessage.body, 'Answer');

  const one = (await call(staffChats, '/api/staff-chats', { token: owner, body: { uid: 'cust-1' } })).data;
  assert.deepEqual(one.messages.map(m => [m.from, m.body]), [['customer', 'First question'], ['staff', 'Answer']]);
  assert.equal((await call(staffChats, '/api/staff-chats', { token: owner, body: { uid: 'nobody' } })).status, 404);
});
