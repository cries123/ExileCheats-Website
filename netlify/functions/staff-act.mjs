/* POST /api/staff-act — staff, body { action, reason, ... }.
     ban | unban | delete   { uid }
     generate               { destination: 'stock' | 'customer', amount, mask,
                              character, level, note, productId, planId,
                              uid or email (for a customer) }
   → { done: true, message, ...details } when the caller may do it
   → { requested: true, request } when it needs approval first
   Who may do what: lib/permissions.mjs NEEDS_APPROVAL. */
import { handler, fail, requireString, EMAIL } from './lib/http.mjs';
import { getDb, getAuth } from './lib/admin.mjs';
import { NEEDS_APPROVAL, approvalFor } from './lib/permissions.mjs';
import { runAction, createRequest, targetOfUid } from './lib/requests.mjs';
import { cleanGenerate } from './lib/generate.mjs';
import { assertCustomer, UID } from './lib/accounts.mjs';
import { getProduct } from './lib/catalog.mjs';

const ACTIONS = new Set(['ban', 'unban', 'delete', 'generate']);

export default handler(async ({ body: input, user }) => {
  let body = input;
  const action = String(body.action ?? '');
  if (!ACTIONS.has(action)) fail('invalid', 'Unknown action.');
  const reason = requireString(body.reason, { name: 'The reason', min: 3, max: 300 });
  const db = getDb();
  const auth = getAuth();

  let params;
  let target = null;
  let summary;
  if (action === 'generate') {
    if (body.destination === 'customer' && !body.uid && typeof body.email === 'string') {
      // From the Key stock page, the customer is named by email.
      const email = body.email.trim().toLowerCase();
      if (!EMAIL.test(email)) fail('invalid', 'Enter the customer’s email.');
      const record = await auth.getUserByEmail(email).catch(() => null);
      if (!record) fail('not-found', 'No account uses that email. The customer has to sign up first.');
      body = { ...body, uid: record.uid };
    }
    params = cleanGenerate(body);
    const product = await getProduct(db, params.productId);
    if (params.uid) target = await targetOfUid(db, auth, params.uid);
    const plan = product && Array.isArray(product.plans) ? product.plans.find(p => p.id === params.planId) : null;
    const length = plan && plan.days ? `${plan.days}-day` : params.planId;
    summary = `${params.amount} ${product ? product.name : params.productId} ${length} ${params.amount === 1 ? 'key' : 'keys'} ${params.destination === 'stock' ? 'into stock' : `for ${target && target.email ? target.email : 'a customer'}`}`;
  } else {
    const uid = String(body.uid ?? '');
    if (!UID.test(uid)) fail('invalid', 'Choose an account.');
    if (action !== 'unban') await assertCustomer(db, uid, action === 'ban' ? 'banned' : 'deleted');
    params = { uid };
    target = await targetOfUid(db, auth, uid);
    if (!target.email) fail('not-found', 'That account no longer exists.');
    summary = `${NEEDS_APPROVAL[action].label}: ${target.name ? `${target.name} (${target.email})` : target.email}`;
  }

  if (approvalFor(user, action) === 'ask') {
    return { requested: true, request: await createRequest(db, user, { action, params, reason, target, summary }) };
  }
  const result = await runAction(db, auth, action, params, { reason, by: user.email || user.uid });
  return { done: true, ...result };
}, { auth: 'staff', permission: (body) => (NEEDS_APPROVAL[body && body.action] || {}).act });

export const config = { path: '/api/staff-act' };
