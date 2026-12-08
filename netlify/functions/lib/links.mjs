/* ============================================================
   Exile Cheats — links for the confirm-email and reset-password
   emails. Firebase makes a link to its own hosted page; only the
   one-time code (oobCode) is kept and put on our own page:
     {SITE_URL}/account.html?mode=verifyEmail&oobCode=…
     {SITE_URL}/account.html?mode=resetPassword&oobCode=…
   ============================================================ */

export function oobCodeOf(firebaseLink) {
  let code = '';
  try {
    code = new URL(String(firebaseLink)).searchParams.get('oobCode') || '';
  } catch { /* not an address */ }
  if (!code) throw new Error('Firebase returned an action link without an oobCode');
  return code;
}

export function actionLink(site, mode, firebaseLink) {
  return `${site}/account.html?mode=${encodeURIComponent(mode)}&oobCode=${encodeURIComponent(oobCodeOf(firebaseLink))}`;
}
