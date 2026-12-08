/* Moderation decisions, kept apart from discord.js so they can be tested. */

/* May the caller (and the bot) act on the target?
   Positions are each member's highest role position. → null or a reason. */
export function refusal({ callerId, targetId, ownerId, botId, callerTop, targetTop, botTop }) {
  if (targetId === botId) return "I can't do that to myself.";
  if (targetId === ownerId) return "The server owner can't be moderated.";
  if (targetId === callerId) return "You can't do that to yourself.";
  if (callerId !== ownerId && targetTop >= callerTop) return 'Their highest role is the same as or above yours.';
  if (targetTop >= botTop) return "Their highest role is the same as or above mine. Move my role higher in Server Settings → Roles.";
  return null;
}

/* The four permissions a lock turns off, by our short names. */
export const LOCKED = ['send', 'threads', 'publicThreads', 'privateThreads'];
export const FLAG_NAMES = {
  send: 'SendMessages',
  threads: 'SendMessagesInThreads',
  publicThreads: 'CreatePublicThreads',
  privateThreads: 'CreatePrivateThreads'
};
const BIT = {
  send: 1n << 11n,
  threads: 1n << 38n,
  publicThreads: 1n << 35n,
  privateThreads: 1n << 36n
};
export const STAFF_BITS = (1n << 3n) | (1n << 13n) | (1n << 40n);   // Administrator, Manage Messages, Moderate Members

const stateOf = (allow, deny, bit) => (allow & bit ? 'allow' : deny & bit ? 'deny' : 'neutral');

/* Which roles to deny, and what they were before.
   overwrites: [{ id, type: 0 role | 1 member, allow: bigint, deny: bigint }]
   rolePermissions: Map roleId → bigint (server-wide permissions)
   keep: role IDs never to deny (the bot's own)
   → { [roleId]: { send, threads, publicThreads, privateThreads } } */
export function lockPlan({ everyoneId, overwrites, rolePermissions, keep = new Set() }) {
  const plan = {};
  const byId = new Map(overwrites.filter(o => o.type === 0).map(o => [o.id, o]));
  const take = (id) => {
    const o = byId.get(id) || { allow: 0n, deny: 0n };
    plan[id] = Object.fromEntries(LOCKED.map(k => [k, stateOf(o.allow, o.deny, BIT[k])]));
  };
  take(everyoneId);
  for (const o of byId.values()) {
    if (o.id === everyoneId || keep.has(o.id) || !(o.allow & BIT.send)) continue;   // keep: the bot's own roles
    if ((rolePermissions.get(o.id) || 0n) & STAFF_BITS) continue;   // staff keep talking
    take(o.id);
  }
  return plan;
}

/* For discord.js permissionOverwrites.edit: locking denies all four. */
export const lockedEdit = () => Object.fromEntries(LOCKED.map(k => [FLAG_NAMES[k], false]));
export const restoreEdit = (state) =>
  Object.fromEntries(LOCKED.map(k => [FLAG_NAMES[k], state[k] === 'allow' ? true : state[k] === 'deny' ? false : null]));

/* Message ID from a link (https://discord.com/channels/g/c/m) or a bare ID. */
export function messageIdFrom(text) {
  const m = /(\d{15,22})\s*$/.exec(String(text ?? '').trim());
  return m ? m[1] : null;
}
