/* ============================================================
   Exile Cheats — the Staff page of the dashboard (owner only).
   Who is on the team, which role each person has, any change for
   one person on top of their role, and the roles themselves.
   Everything is read and saved through the server:
     staff-list, staff-save-member, staff-remove-member,
     staff-save-role, staff-delete-role
   The server only lets the owner use them; this page is shown to
   the owner only.
   ============================================================ */
import { api } from './api.js';
import { PERMISSION_GROUPS, PERMISSIONS } from './staff-permissions.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => s == null ? '' : String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const errorText = (e) => (e && e.message) || 'Something went wrong. Try again.';
const dayDate = (iso) => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : '—';
};
const LABEL = Object.fromEntries(PERMISSION_GROUPS.flatMap(g => g.permissions.map(p => [p.id, p.label])));

const team = {
  loaded: false,
  failed: '',
  roles: [],
  members: [],
  memberForm: null,     // null, or { uid|null, email, roleId, discordId, grant: Set, revoke: Set }
  roleForm: null,       // null, or { id|null, name, permissions: Set }
  removing: null,       // uid waiting for "Yes, remove"
  deletingRole: null,   // role id waiting for "Yes, delete"
  notes: { members: null, roles: null, memberForm: null, roleForm: null }  // { text, kind }
};

const roleById = (id) => team.roles.find(r => r.id === id) || null;
const sortedRoles = () => [...team.roles].sort((a, b) => a.name.localeCompare(b.name));

function note(which) {
  const n = team.notes[which];
  return `<p class="admin-msg${n && n.kind === 'error' ? ' is-error' : ''}${n && n.kind === 'ok' ? ' is-ok' : ''}" role="status">${n ? esc(n.text) : ''}</p>`;
}
function setNote(which, text, kind) { team.notes[which] = text ? { text, kind } : null; }

// ---- Loading ----
async function load() {
  try {
    const res = await api('staff-list', {});
    team.roles = Array.isArray(res.roles) ? res.roles : [];
    team.members = Array.isArray(res.members) ? res.members : [];
    team.failed = '';
  } catch (e) {
    team.failed = e && e.code === 'not-configured'
      ? 'The team can’t be loaded until the server side of the site is switched on.'
      : 'The team couldn’t be loaded. ' + errorText(e);
  }
  team.loaded = true;
  render();
}

// ---- Rendering ----
function changesText(m) {
  const plus = (m.grant || []).filter(p => LABEL[p]).map(p => '+ ' + LABEL[p]);
  const minus = (m.revoke || []).filter(p => LABEL[p]).map(p => '− ' + LABEL[p]);
  return [...plus, ...minus];
}

function membersCard() {
  const rows = [...team.members].sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email)).map(m => {
    const changes = changesText(m);
    const confirming = team.removing === m.uid;
    return `
      <tr>
        <td data-label="Name" class="cell-strong">${esc(m.name || 'No username yet')}<span class="cell-sub cell-email">${esc(m.email)}</span></td>
        <td data-label="Role">${esc(m.roleName || (roleById(m.roleId) || {}).name || 'No role')}${m.discordId ? `<span class="cell-sub">${(m.permissions || []).includes('chat.answer') ? 'Answers chat from Discord' : 'Discord ID saved, but their role can’t answer chat'}</span>` : ''}</td>
        <td data-label="Changes for this person">${changes.length ? `<ul class="team-changes">${changes.map(c => `<li>${esc(c)}</li>`).join('')}</ul>` : '<span class="cell-sub">None, the role as it is</span>'}</td>
        <td data-label="Added" class="cell-num">${esc(dayDate(m.addedAt))}</td>
        <td class="cell-actions">
          ${confirming
            ? `<span class="team-confirm">Remove ${esc(m.name || m.email)} from the team?
                 <button type="button" class="btn btn-primary btn-sm" data-team="remove-yes" data-uid="${esc(m.uid)}">Yes, remove</button>
                 <button type="button" class="btn btn-ghost btn-sm" data-team="remove-no">Cancel</button></span>`
            : `<button type="button" class="btn btn-ghost btn-sm" data-team="edit-member" data-uid="${esc(m.uid)}">Edit</button>
               <button type="button" class="btn btn-ghost btn-sm" data-team="remove" data-uid="${esc(m.uid)}">Remove</button>`}
        </td>
      </tr>`;
  }).join('');
  return `
    <section class="glass-card admin-card" aria-labelledby="teamMembersTitle">
      <div class="admin-card-head">
        <h2 id="teamMembersTitle">Team</h2>
        <button type="button" class="btn btn-primary btn-sm" data-team="add-member"${team.memberForm && !team.memberForm.uid ? ' hidden' : ''}>Add staff member</button>
      </div>
      ${team.members.length
        ? `<div class="admin-table-wrap"><table class="admin-table">
             <thead><tr><th>Name</th><th>Role</th><th>Changes for this person</th><th>Added</th><th></th></tr></thead>
             <tbody>${rows}</tbody>
           </table></div>`
        : '<p class="admin-help">No staff yet. Add someone by the email of their account on the site.</p>'}
      ${note('members')}
    </section>`;
}

/* One row per permission: what the role gives, and the choice for this person. */
function overridesFieldset(f) {
  const role = roleById(f.roleId);
  const fromRole = new Set(role ? role.permissions : []);
  return `
    <fieldset class="team-perms">
      <legend>Changes for this person</legend>
      <p class="admin-help">Leave everything on “From role” to give them exactly what the role allows. “Never allow” takes a permission away from this person even if their role has it.</p>
      ${PERMISSION_GROUPS.map(g => `
        <div class="team-perm-group">
          <h4>${esc(g.label)}</h4>
          ${g.permissions.map(p => {
            const id = 'tmPerm-' + p.id.replace(/\W/g, '-');
            const value = f.grant.has(p.id) ? 'grant' : (f.revoke.has(p.id) ? 'revoke' : 'role');
            const effective = value === 'grant' || (value === 'role' && fromRole.has(p.id));
            return `
              <div class="team-perm">
                <div class="team-perm-text">
                  <label for="${id}">${esc(p.label)}</label>
                  <span>${esc(p.help)}</span>
                </div>
                <select id="${id}" class="admin-select" data-perm="${esc(p.id)}">
                  <option value="role"${value === 'role' ? ' selected' : ''}>From role (${fromRole.has(p.id) ? 'allowed' : 'not allowed'})</option>
                  <option value="grant"${value === 'grant' ? ' selected' : ''}>Always allow</option>
                  <option value="revoke"${value === 'revoke' ? ' selected' : ''}>Never allow</option>
                </select>
                <span class="team-perm-state ${effective ? 'is-on' : 'is-off'}">${effective ? 'Allowed' : 'Not allowed'}</span>
              </div>`;
          }).join('')}
        </div>`).join('')}
    </fieldset>`;
}

function memberFormCard() {
  const f = team.memberForm;
  if (!f) return '';
  const editing = Boolean(f.uid);
  const roles = sortedRoles();
  return `
    <form class="glass-card admin-card" id="teamMemberForm" novalidate aria-labelledby="teamMemberFormTitle">
      <h2 id="teamMemberFormTitle">${editing ? 'Edit ' + esc(f.label || f.email) : 'Add staff member'}</h2>
      <p class="admin-help">${editing
        ? 'Changes apply the next time they open a page.'
        : 'They need an account on the site already. Ask them to make one first, then enter its email here.'}</p>
      <div class="admin-fields">
        <div class="input-group">
          <label for="tmEmail">Email of their account</label>
          <input type="email" id="tmEmail" maxlength="254" autocomplete="off" spellcheck="false" value="${esc(f.email)}"${editing ? ' disabled' : ''}>
        </div>
        <div class="input-group">
          <label for="tmRole">Role</label>
          <select id="tmRole">
            ${roles.length ? roles.map(r => `<option value="${esc(r.id)}"${r.id === f.roleId ? ' selected' : ''}>${esc(r.name)}</option>`).join('') : '<option value="" disabled selected>Make a role first</option>'}
          </select>
        </div>
        <div class="input-group">
          <label for="tmDiscord">Discord user ID (for live chat)</label>
          <input type="text" id="tmDiscord" inputmode="numeric" maxlength="22" autocomplete="off" spellcheck="false" value="${esc(f.discordId || '')}" placeholder="Leave empty if they don’t answer chat">
          <span class="field-hint">Lets them answer live chat from the staff channel. In Discord, turn on Developer Mode, right-click them and choose Copy User ID.</span>
        </div>
      </div>
      ${overridesFieldset(f)}
      <div class="admin-actions">
        <button type="submit" class="btn btn-primary btn-sm" id="tmSaveBtn">${editing ? 'Save changes' : 'Add to the team'}</button>
        <button type="button" class="btn btn-ghost btn-sm" data-team="cancel-member">Cancel</button>
      </div>
      ${note('memberForm')}
    </form>`;
}

function rolesCard() {
  const list = sortedRoles().map(r => {
    const confirming = team.deletingRole === r.id;
    const allowed = PERMISSION_GROUPS.map(g => {
      const names = g.permissions.filter(p => r.permissions.includes(p.id)).map(p => p.label);
      return names.length ? `<li><strong>${esc(g.label)}:</strong> ${esc(names.join(', '))}</li>` : '';
    }).join('');
    return `
      <li class="team-role">
        <div class="team-role-head">
          <h3>${esc(r.name)}</h3>
          <span class="cell-sub">${r.members === 1 ? '1 person' : (Number(r.members) || 0) + ' people'}</span>
          <div class="admin-actions team-role-actions">
            ${confirming
              ? `<span class="team-confirm">Delete the ${esc(r.name)} role?
                   <button type="button" class="btn btn-primary btn-sm" data-team="delete-role-yes" data-role="${esc(r.id)}">Yes, delete</button>
                   <button type="button" class="btn btn-ghost btn-sm" data-team="delete-role-no">Cancel</button></span>`
              : `<button type="button" class="btn btn-ghost btn-sm" data-team="edit-role" data-role="${esc(r.id)}">Edit</button>
                 <button type="button" class="btn btn-ghost btn-sm" data-team="delete-role" data-role="${esc(r.id)}">Delete</button>`}
          </div>
        </div>
        ${allowed ? `<ul class="team-role-perms">${allowed}</ul>` : '<p class="cell-sub">Allows nothing yet.</p>'}
      </li>`;
  }).join('');
  return `
    <section class="glass-card admin-card" aria-labelledby="teamRolesTitle">
      <div class="admin-card-head">
        <h2 id="teamRolesTitle">Roles</h2>
        <button type="button" class="btn btn-ghost btn-sm" data-team="new-role"${team.roleForm && !team.roleForm.id ? ' hidden' : ''}>New role</button>
      </div>
      <p class="admin-help">A role is a set of permissions. Changing a role changes it for everyone who has it.</p>
      ${team.roles.length ? `<ul class="team-roles">${list}</ul>` : '<p class="admin-help">No roles yet.</p>'}
      ${note('roles')}
    </section>`;
}

function roleFormCard() {
  const f = team.roleForm;
  if (!f) return '';
  return `
    <form class="glass-card admin-card" id="teamRoleForm" novalidate aria-labelledby="teamRoleFormTitle">
      <h2 id="teamRoleFormTitle">${f.id ? 'Edit the ' + esc(f.originalName) + ' role' : 'New role'}</h2>
      <div class="input-group team-role-name">
        <label for="trName">Name</label>
        <input type="text" id="trName" maxlength="30" autocomplete="off" value="${esc(f.name)}" placeholder="Support">
        <span class="field-hint">2 to 30 characters. Shown next to the logo in their dashboard.</span>
      </div>
      <fieldset class="team-perms">
        <legend>What this role allows</legend>
        ${PERMISSION_GROUPS.map(g => `
          <div class="team-perm-group">
            <h4>${esc(g.label)}</h4>
            ${g.permissions.map(p => {
              const id = 'trPerm-' + p.id.replace(/\W/g, '-');
              return `
                <div class="team-check">
                  <input type="checkbox" id="${id}" data-role-perm="${esc(p.id)}"${f.permissions.has(p.id) ? ' checked' : ''}>
                  <label for="${id}"><span>${esc(p.label)}</span><small>${esc(p.help)}</small></label>
                </div>`;
            }).join('')}
          </div>`).join('')}
      </fieldset>
      <div class="admin-actions">
        <button type="submit" class="btn btn-primary btn-sm" id="trSaveBtn">${f.id ? 'Save role' : 'Create role'}</button>
        <button type="button" class="btn btn-ghost btn-sm" data-team="cancel-role">Cancel</button>
      </div>
      ${note('roleForm')}
    </form>`;
}

function render() {
  const body = $('teamBody');
  if (!team.loaded) { body.innerHTML = '<p class="admin-help">Loading the team…</p>'; return; }
  $('teamError').hidden = !team.failed;
  $('teamError').textContent = team.failed;
  if (team.failed) {
    body.innerHTML = '<div class="admin-actions"><button type="button" class="btn btn-ghost btn-sm" data-team="retry">Try again</button></div>';
    return;
  }
  // Keep what was typed in an open form, and the focus, across a re-render
  if (team.memberForm && $('teamMemberForm')) readMemberForm();
  if (team.roleForm && $('teamRoleForm')) readRoleForm();
  const active = document.activeElement && body.contains(document.activeElement) ? document.activeElement.id : '';
  body.innerHTML = membersCard() + memberFormCard() + rolesCard() + roleFormCard();
  if (active && $(active)) $(active).focus();
}

// ---- Reading the forms ----
function readMemberForm() {
  const f = team.memberForm;
  if (!f.uid) f.email = $('tmEmail').value.trim();
  f.roleId = $('tmRole').value;
  f.discordId = $('tmDiscord').value.trim();
  document.querySelectorAll('#teamMemberForm [data-perm]').forEach(sel => {
    const p = sel.dataset.perm;
    f.grant.delete(p);
    f.revoke.delete(p);
    if (sel.value === 'grant') f.grant.add(p);
    if (sel.value === 'revoke') f.revoke.add(p);
  });
}

function readRoleForm() {
  const f = team.roleForm;
  f.name = $('trName').value.trim();
  f.permissions = new Set([...document.querySelectorAll('#teamRoleForm [data-role-perm]')].filter(c => c.checked).map(c => c.dataset.rolePerm));
}

// ---- Saving ----
async function saveMember(btn) {
  readMemberForm();
  const f = team.memberForm;
  setNote('memberForm', '');
  if (!f.uid && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email)) { setNote('memberForm', 'Enter the email of their account on the site.', 'error'); render(); return; }
  if (!f.roleId) { setNote('memberForm', 'Choose a role. Make one under Roles first if there are none.', 'error'); render(); return; }
  if (f.discordId && !/^\d{15,22}$/.test(f.discordId)) { setNote('memberForm', 'A Discord user ID is a long number, like 123456789012345678. Leave it empty if they don’t answer chat.', 'error'); render(); return; }
  btn.disabled = true;
  try {
    const res = await api('staff-save-member', {
      email: f.email, roleId: f.roleId, discordId: f.discordId || '',
      grant: PERMISSIONS.filter(p => f.grant.has(p)),
      revoke: PERMISSIONS.filter(p => f.revoke.has(p))
    });
    const member = res.member;
    const i = team.members.findIndex(m => m.uid === member.uid);
    if (i >= 0) team.members[i] = member; else team.members.push(member);
    team.memberForm = null;
    await refreshCounts();
    setNote('members', `${member.name || member.email} is ${i >= 0 ? 'updated' : 'on the team now'}. They see their new tools the next time they open a page.`, 'ok');
  } catch (e) {
    setNote('memberForm', errorText(e), 'error');
  } finally {
    btn.disabled = false;
  }
  render();
}

async function removeMember(uid, btn) {
  const m = team.members.find(x => x.uid === uid);
  btn.disabled = true;
  try {
    await api('staff-remove-member', { uid });
    team.members = team.members.filter(x => x.uid !== uid);
    team.removing = null;
    if (team.memberForm && team.memberForm.uid === uid) team.memberForm = null;
    await refreshCounts();
    setNote('members', `${m ? (m.name || m.email) : 'They'} ${m ? 'is' : 'are'} off the team. Their account stays a normal customer account.`, 'ok');
  } catch (e) {
    team.removing = null;
    setNote('members', errorText(e), 'error');
  }
  render();
}

async function saveRole(btn) {
  readRoleForm();
  const f = team.roleForm;
  setNote('roleForm', '');
  if (f.name.length < 2 || f.name.length > 30) { setNote('roleForm', 'Give the role a name of 2 to 30 characters.', 'error'); render(); return; }
  const clash = team.roles.find(r => r.id !== f.id && r.name.toLowerCase() === f.name.toLowerCase());
  if (clash) { setNote('roleForm', `There is already a role called ${clash.name}.`, 'error'); render(); return; }
  btn.disabled = true;
  try {
    const body = { name: f.name, permissions: PERMISSIONS.filter(p => f.permissions.has(p)) };
    if (f.id) body.id = f.id;
    const res = await api('staff-save-role', body);
    const role = res.role;
    const i = team.roles.findIndex(r => r.id === role.id);
    if (i >= 0) team.roles[i] = { ...team.roles[i], ...role }; else team.roles.push({ members: 0, ...role });
    team.roleForm = null;
    // Everyone with this role may have new permissions now
    await reloadQuietly();
    setNote('roles', `The ${role.name} role is saved.${i >= 0 ? ' Everyone with it gets the change the next time they open a page.' : ''}`, 'ok');
  } catch (e) {
    setNote('roleForm', errorText(e), 'error');
  } finally {
    btn.disabled = false;
  }
  render();
}

async function deleteRole(id, btn) {
  const r = roleById(id);
  btn.disabled = true;
  try {
    await api('staff-delete-role', { id });
    team.roles = team.roles.filter(x => x.id !== id);
    if (team.roleForm && team.roleForm.id === id) team.roleForm = null;
    setNote('roles', `The ${r ? r.name : ''} role is deleted.`, 'ok');
  } catch (e) {
    setNote('roles', errorText(e), 'error');
  }
  team.deletingRole = null;
  render();
}

/* Member counts per role, and effective permissions, come from the server. */
async function reloadQuietly() {
  try {
    const res = await api('staff-list', {});
    team.roles = Array.isArray(res.roles) ? res.roles : team.roles;
    team.members = Array.isArray(res.members) ? res.members : team.members;
  } catch (e) { /* keep what is shown */ }
}
const refreshCounts = reloadQuietly;

// ---- Clicks ----
function onClick(e) {
  const btn = e.target.closest('[data-team]');
  if (!btn || btn.disabled) return;
  const what = btn.dataset.team;
  // A new action: the messages from the last one go
  Object.keys(team.notes).forEach(k => { team.notes[k] = null; });
  if (what === 'retry') { team.loaded = false; render(); load(); return; }
  if (what === 'add-member') {
    const first = sortedRoles()[0];
    team.memberForm = { uid: null, email: '', roleId: first ? first.id : '', discordId: '', grant: new Set(), revoke: new Set() };
    setNote('memberForm', '');
    render();
    $('tmEmail').focus();
    return;
  }
  if (what === 'edit-member') {
    const m = team.members.find(x => x.uid === btn.dataset.uid);
    if (!m) return;
    team.memberForm = { uid: m.uid, email: m.email, label: m.name || m.email, roleId: m.roleId, discordId: m.discordId || '', grant: new Set(m.grant || []), revoke: new Set(m.revoke || []) };
    setNote('memberForm', '');
    render();
    $('tmRole').focus();
    $('teamMemberForm').scrollIntoView({ block: 'nearest' });
    return;
  }
  if (what === 'cancel-member') { team.memberForm = null; render(); return; }
  if (what === 'remove') { team.removing = btn.dataset.uid; setNote('members', ''); render(); return; }
  if (what === 'remove-no') { team.removing = null; render(); return; }
  if (what === 'remove-yes') { removeMember(btn.dataset.uid, btn); return; }
  if (what === 'new-role') {
    team.roleForm = { id: null, name: '', originalName: '', permissions: new Set() };
    setNote('roleForm', '');
    render();
    $('trName').focus();
    return;
  }
  if (what === 'edit-role') {
    const r = roleById(btn.dataset.role);
    if (!r) return;
    team.roleForm = { id: r.id, name: r.name, originalName: r.name, permissions: new Set(r.permissions) };
    setNote('roleForm', '');
    render();
    $('trName').focus();
    return;
  }
  if (what === 'cancel-role') { team.roleForm = null; render(); return; }
  if (what === 'delete-role') { team.deletingRole = btn.dataset.role; setNote('roles', ''); render(); return; }
  if (what === 'delete-role-no') { team.deletingRole = null; render(); return; }
  if (what === 'delete-role-yes') deleteRole(btn.dataset.role, btn);
}

/* Changing the role or one permission redraws the "Allowed / Not allowed" column. */
function onChange(e) {
  if (e.target.closest('#teamMemberForm') && (e.target.id === 'tmRole' || e.target.dataset.perm)) {
    readMemberForm();
    render();
  }
}

function onSubmit(e) {
  if (e.target.id === 'teamMemberForm') { e.preventDefault(); saveMember($('tmSaveBtn')); }
  if (e.target.id === 'teamRoleForm') { e.preventDefault(); saveRole($('trSaveBtn')); }
}

let started = false;
export async function startTeam() {
  if (started) return;
  started = true;
  const body = $('teamBody');
  body.addEventListener('click', onClick);
  body.addEventListener('change', onChange);
  body.addEventListener('submit', onSubmit);
  render();
  await load();
}
