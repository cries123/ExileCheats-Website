/* ============================================================
   Exile Cheats — what staff can be allowed to do.
   The same list is in netlify/functions/lib/permissions.mjs (the
   server's copy, which is the one that counts) and in the Firestore
   and Storage rules. Keep all of them in step.

   The owner (the one admin account) can do everything, and alone can
   add staff, change roles and permissions, send test emails and use
   the panel's settings.
   ============================================================ */
export const PERMISSION_GROUPS = Object.freeze([
  {
    id: 'support', label: 'Customer support', permissions: [
      { id: 'customers.view', label: 'Look up customers and keys', help: 'Search by order, email, key or username and see the key’s details and staff log.' },
      { id: 'keys.reset', label: 'Reset HWIDs', help: 'Unlock a key from its PC. Doesn’t use up the customer’s own reset.' },
      { id: 'keys.time', label: 'Add or remove time', help: 'Change how long one key has left. Adding time needs approval unless they can approve time.' },
      { id: 'keys.ban', label: 'Ban and unban keys', help: 'Stop or restart a key in KeyAuth.' },
      { id: 'keys.time-all', label: 'Add time to every active key', help: 'The downtime make-good for everyone at once. Needs approval unless they can approve time.' },
      { id: 'chat.answer', label: 'Answer live chat', help: 'Reply to customers’ live chats (from the staff chat channel) and read past chats.' }
    ]
  },
  {
    id: 'accounts', label: 'Accounts and keys', permissions: [
      { id: 'accounts.ban', label: 'Ban and unban accounts', help: 'Block sign-in and ban every key on the account in KeyAuth, or undo it. Needs approval unless they can approve bans.' },
      { id: 'accounts.delete', label: 'Delete accounts', help: 'Delete a customer’s account and personal data. Needs approval unless they can approve account deletions.' },
      { id: 'keys.generate', label: 'Generate keys', help: 'Make new keys in KeyAuth, into stock or for a customer. Needs approval unless they can approve keys.' }
    ]
  },
  {
    id: 'approvals', label: 'Approvals', permissions: [
      { id: 'approve.bans', label: 'Approve bans and unbans', help: 'Approve other staff’s ban and unban requests, and ban or unban without asking.' },
      { id: 'approve.accounts', label: 'Approve account deletions', help: 'Approve requests to delete accounts, and delete without asking.' },
      { id: 'approve.keys', label: 'Approve generated keys', help: 'Approve requests for new keys, and generate them without asking.' },
      { id: 'approve.time', label: 'Approve added time', help: 'Approve requests to add time (one key or everyone), and add time without asking.' }
    ]
  },
  {
    id: 'forum', label: 'Forum moderation', permissions: [
      { id: 'forum.moderate', label: 'Moderate the forum', help: 'Pin, lock, edit and delete threads and posts, post in News, and show the Staff badge.' },
      { id: 'forum.ban', label: 'Ban forum users', help: 'Stop a member posting, or let them post again.' }
    ]
  },
  {
    id: 'store', label: 'Store', permissions: [
      { id: 'orders.view', label: 'See orders', help: 'The order list with customers’ emails and keys, and order counts.' },
      { id: 'sales.view', label: 'See sales', help: 'Revenue totals, the revenue chart and best-selling plans. Totals only: no emails or keys.' },
      { id: 'orders.manage', label: 'Create orders and resend keys', help: 'Make an order by hand and resend a delivery email.' },
      { id: 'stock.manage', label: 'Manage key stock', help: 'Add keys to stock and remove unsold ones.' },
      { id: 'codes.manage', label: 'Manage discount codes', help: 'Create, change and turn off codes.' }
    ]
  },
  {
    id: 'products', label: 'Products and status', permissions: [
      { id: 'products.manage', label: 'Edit products and downloads', help: 'Details, plans and prices, requirements, setup steps and the download file.' },
      { id: 'status.manage', label: 'Run the status page', help: 'Change a product’s status and post updates.' }
    ]
  }
]);

export const PERMISSIONS = Object.freeze(PERMISSION_GROUPS.flatMap(g => g.permissions.map(p => p.id)));

/* The roles a new site starts with. The owner can change or delete them. */
const SUPPORT = ['customers.view', 'keys.reset', 'keys.time', 'chat.answer', 'forum.moderate', 'accounts.ban', 'accounts.delete', 'keys.generate'];
export const DEFAULT_ROLES = Object.freeze([
  { id: 'support', name: 'Support', permissions: [...SUPPORT] },
  { id: 'moderator', name: 'Moderator', permissions: ['forum.moderate', 'forum.ban'] },
  // Support's work, plus approving (and doing directly) bans, deletions and new keys,
  // and the sales figures (totals only, no orders).
  { id: 'manager', name: 'Manager', permissions: [...SUPPORT, 'approve.bans', 'approve.accounts', 'approve.keys', 'sales.view'] },
  { id: 'owner', name: 'Owner', permissions: [...PERMISSIONS] }
]);

/* What a session may do: the owner everything, staff their list. */
export const can = (session, permission) =>
  Boolean(session && (session.owner || (Array.isArray(session.permissions) && session.permissions.includes(permission))));
