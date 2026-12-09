/* ============================================================
   Exile Cheats — staff requests that wait for approval.

   staff_requests/{auto id}: {
     action: 'ban' | 'unban' | 'delete' | 'generate' | 'add-time' | 'add-time-all',
     params, reason, summary, target: { uid, email, name } | null,
     by: { uid, email }, byUid, status: 'pending' | 'running' | 'approved' | 'rejected' | 'failed',
     createdAt, decidedAt, decidedBy: { uid, email } | null, note, outcome, error }
   Written by the server only. Approving runs the saved action right then,
   as it was asked for (see lib/permissions.mjs NEEDS_APPROVAL for who may
   approve what).
   ============================================================ */
import { fail } from './http.mjs';
import { toIso } from './config.mjs';
import { NEEDS_APPROVAL, approvalFor } from './permissions.mjs';
import { banAccount, unbanAccount, deleteAccountByStaff } from './accounts.mjs';
import { generateKeys } from './generate.mjs';
import { applyKeyAction } from './key-actions.mjs';
import { createKeyAuth, keyauthConfigured, keyauthNotConfigured } from './keyauth.mjs';
import { recordChange } from './staff.mjs';

const requests = (db) => db.collection('staff_requests');
const LIST_LIMIT = 50;

/* Who an action is about, for the approval list. */
export async function targetOfUid(db, auth, uid) {
  const [record, profile] = await Promise.all([
    auth.getUser(uid).catch(() => null),
    db.collection('forum_users').doc(uid).get().catch(() => null)
  ]);
  const name = profile && profile.exists && typeof profile.data().name === 'string' ? profile.data().name : '';
  return { uid, email: record && record.email ? record.email : '', name };
}

export async function targetOfKey(db, key) {
  const doc = await db.collection('account_keys').doc(key).get();
  if (!doc.exists || !doc.data().uid) return null;
  const uid = doc.data().uid;
  const profile = await db.collection('forum_users').doc(uid).get().catch(() => null);
  return { uid, email: '', name: profile && profile.exists ? String(profile.data().name || '') : '', key };
}

/* Runs an action. → { message, ...details } */
export async function runAction(db, auth, action, params, { reason, by }) {
  switch (action) {
    case 'ban': return banAccount(db, auth, { uid: params.uid, reason, by });
    case 'unban': return unbanAccount(db, auth, { uid: params.uid, reason, by });
    case 'delete': return deleteAccountByStaff(db, auth, { uid: params.uid });
    case 'generate': return generateKeys(db, auth, params, { by });
    case 'add-time': {
      await applyKeyAction({ key: params.key, action: 'add-time', amount: params.amount, unit: 'days', reason, by }, db);
      return { message: `Added ${params.amount} ${params.amount === 1 ? 'day' : 'days'} to ${params.key}.` };
    }
    case 'add-time-all': {
      if (!keyauthConfigured()) throw keyauthNotConfigured();
      await createKeyAuth().addDaysToAllActive(params.days);
      await recordChange(db, { key: '*', action: 'add-time-all', amount: params.days, unit: 'days', reason, by });
      return { message: `Added ${params.days} ${params.days === 1 ? 'day' : 'days'} to every active key.` };
    }
    default: fail('invalid', 'Unknown action.');
  }
}

/* Saves a request. A second identical pending request from the same
   person isn't made again: the first one comes back. */
export async function createRequest(db, user, { action, params, reason, target = null, summary }) {
  const mine = await requests(db).where('byUid', '==', user.uid).get();
  const same = mine.docs.find(d => d.data().status === 'pending' && d.data().action === action && d.data().summary === summary);
  if (same) return toRequest(same.id, same.data());
  const data = {
    action, params, reason, summary, target,
    by: { uid: user.uid, email: user.email || '' }, byUid: user.uid,
    status: 'pending', createdAt: new Date(), decidedAt: null, decidedBy: null, note: '', outcome: '', error: ''
  };
  const ref = await requests(db).add(data);
  return toRequest(ref.id, data);
}

export function toRequest(id, d) {
  return {
    id,
    action: d.action,
    label: (NEEDS_APPROVAL[d.action] || {}).label || d.action,
    summary: d.summary || '',
    reason: d.reason || '',
    target: d.target || null,
    by: d.by ? d.by.email || d.by.uid : '',
    byUid: d.by ? d.by.uid : '',
    status: d.status,
    createdAt: toIso(d.createdAt),
    decidedAt: toIso(d.decidedAt),
    decidedBy: d.decidedBy ? d.decidedBy.email || d.decidedBy.uid : '',
    note: d.note || '',
    outcome: d.outcome || '',
    error: d.error || ''
  };
}

const newestFirst = (a, b) => (Date.parse(b.createdAt || 0) || 0) - (Date.parse(a.createdAt || 0) || 0);

/* What this person sees on the Approvals page: what they can decide,
   and their own requests. */
export async function listRequests(db, user) {
  const all = await requests(db).get();
  const list = all.docs.map(d => toRequest(d.id, d.data())).sort(newestFirst);
  const mayDecide = (r) => approvalFor(user, r.action) === 'do';
  return {
    pending: list.filter(r => r.status === 'pending' && mayDecide(r)),
    decided: list.filter(r => r.status !== 'pending' && mayDecide(r)).slice(0, LIST_LIMIT),
    mine: list.filter(r => r.byUid === user.uid).slice(0, LIST_LIMIT)
  };
}

/* Approves (and runs) or rejects a request. */
export async function decide(db, auth, user, { id, decision, note }) {
  const ref = requests(db).doc(String(id || 'none'));
  const cleanNote = String(note ?? '').trim().slice(0, 300);
  if (decision !== 'approve' && decision !== 'reject') fail('invalid', 'Approve or reject.');

  // Claim it first, so two approvers can't both run it.
  const claimed = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { error: 'gone' };
    const d = snap.data();
    if (d.status !== 'pending') return { error: 'decided', status: d.status };
    if (approvalFor(user, d.action) !== 'do') return { error: 'forbidden' };
    if (d.by && d.by.uid === user.uid && !user.isAdmin) return { error: 'own' };
    tx.update(ref, {
      status: decision === 'approve' ? 'running' : 'rejected',
      decidedAt: new Date(), decidedBy: { uid: user.uid, email: user.email || '' }, note: cleanNote
    });
    return { data: d };
  });
  if (claimed.error === 'gone') fail('not-found', 'That request no longer exists.');
  if (claimed.error === 'decided') fail('invalid', `Someone already ${claimed.status === 'rejected' ? 'rejected' : 'approved'} that request.`);
  if (claimed.error === 'forbidden') fail('forbidden', "Your role can't approve this kind of request.");
  if (claimed.error === 'own') fail('forbidden', "You can't approve your own request.");

  const d = claimed.data;
  if (decision === 'reject') return { request: toRequest(id, (await ref.get()).data()) };

  const by = `${d.by.email || d.by.uid} (approved by ${user.email || user.uid})`;
  try {
    const result = await runAction(db, auth, d.action, d.params || {}, { reason: d.reason, by });
    await ref.update({ status: 'approved', outcome: result.message || 'Done.' });
  } catch (e) {
    const message = e && e.message ? e.message : 'It failed.';
    await ref.update({ status: 'failed', error: message.slice(0, 300) });
    if (!e || !e.code) console.error('[requests] an approved request failed:', e);
  }
  return { request: toRequest(id, (await ref.get()).data()) };
}
