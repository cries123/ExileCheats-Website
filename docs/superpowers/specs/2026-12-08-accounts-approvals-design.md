# Customer accounts, bans, key generation and approvals

Approved by the owner on 2026-12-08 ("Yes, build it").

## Why

Staff need to find any customer quickly, see everything about their account in one place, and act on it: ban them for chargebacks or key sharing, delete the account, or make keys for them. Those actions are serious, so staff below a certain level ask first, and an owner or manager approves.

## What was built

- **Master search** (Customers page): an email, username, key or order number finds the account, even one with no purchases. Keys no account has linked still show as key cards. Endpoint: `/api/staff-search`.
- **Account page**: the account details (joined, last sign-in, confirmed email, ban), its orders, and its keys with the existing key tools below. Actions: Ban or Unban, Delete account, Generate keys for them. Opened from the search or the All accounts list. Endpoint: `/api/staff-account`.
- **Full ban**: Firebase sign-in disabled and sessions revoked, a forum ban (only if there wasn't one already), and every key on the account banned in KeyAuth. A license ban works on unused keys too (`type=ban`, `userToo=0`), and `banuser` covers used keys. A reason is required. Unban reverses all of it, but leaves a forum ban that existed before. The record is kept in `account_bans/{uid}`.
- **Delete** reuses the customer's own delete (`lib/accounts.mjs eraseAccount`).
- **Generate keys** asks KeyAuth's questions: how many, mask, letters (upper, lower, mixed), level, note. The length is the plan's length (so stock never sells as the wrong plan). Keys go to one of two places:
  - **into stock**, up to 100;
  - **to a customer**, up to 10, one free emailed order per key.

  The new keys are shown at the end for copying. Endpoint: `/api/staff-act`. It is opened from Key stock or from the account page.
- **Approvals**: an action needs approval unless the person holds the matching approve permission. These are in `lib/permissions.mjs NEEDS_APPROVAL`:

  | Action | Asking needs | Approving (or doing directly) needs |
  |---|---|---|
  | Ban, unban | accounts.ban | approve.bans |
  | Delete | accounts.delete | approve.accounts |
  | Generate keys | keys.generate | approve.keys |
  | Add time, add time to everyone | keys.time, keys.time-all | approve.time |

  A request is saved in `staff_requests`. Approving claims it in a transaction and runs it right then. The asker sees the result on the Approvals page. A failed run is marked failed with the error. Nobody approves their own request (the main owner account aside). HWID resets, removing time, the search, chat and forum stay as they were.
- **Roles**:
  - Manager gets everything except approve.time.
  - A new Owner role gets every permission.
  - Support can now ask for bans, deletions and keys.
  - Existing roles are upgraded once, when the owner next opens the dashboard (`staff_meta/roles` version 2).
  - Only the main owner manages staff, so only they can give someone the Owner role.

## Calls made by the builder

- Keys made "for a customer" are put into stock first and then handed out the normal way, so stock and orders stay consistent.
- Staff accounts can't be banned or deleted. Remove them from the staff first.
- A banned account's ID token can still work for up to an hour. Sign-in, refresh and new sessions stop at once.
