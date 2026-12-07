/* ============================================================
   Exile Cheats — forum structure and input checks, shared by the
   pages and by both data backends.
   ============================================================ */

// The forum's structure. A section's slug is its address in the database,
// so add new sections here AND to the list in firestore.rules.
// In a "help" section the person who asked can mark their thread solved.
export const CATEGORIES = [
  {
    name: 'Announcements',
    sections: [
      { slug: 'news', name: 'News', desc: 'Releases, updates and notices from the Exile team.', staffOnly: true, icon: 'megaphone' }
    ]
  },
  {
    name: 'Exile RR',
    sections: [
      { slug: 'rr-general', name: 'General discussion', desc: 'Talk about Exile RR and ROB RUN.', icon: 'chat' },
      { slug: 'rr-configs', name: 'Configs and guides', desc: 'Share your settings, colour setups and how-tos.', icon: 'sliders' }
    ]
  },
  {
    name: 'Help',
    sections: [
      { slug: 'presale', name: 'Pre-sale questions', desc: 'Ask before you buy.', icon: 'cart', help: true },
      { slug: 'support', name: 'Support', desc: 'Setup trouble, keys and HWID resets.', icon: 'lifebuoy', help: true }
    ]
  }
];

export const SECTIONS = CATEGORIES.flatMap(c => c.sections);
export const sectionBySlug = (slug) => SECTIONS.find(s => s.slug === slug) || null;

export const LIMITS = { titleMin: 3, titleMax: 120, bodyMax: 8000 };

// Threads and replies are loaded this many at a time.
export const PAGE_SIZE = 20;

// A member has to wait this long between posts. firestore.rules enforces the same number.
export const POST_GAP_SECONDS = 15;

const NAME_PATTERN = /^[A-Za-z0-9_]{3,20}$/;
const RESERVED_NAMES = ['admin', 'administrator', 'staff', 'exile', 'exilecheats', 'moderator', 'mod', 'support'];

// An error the pages can show as-is.
export class ForumError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// Returns the cleaned-up name, or throws a ForumError saying what's wrong with it.
export function checkName(name, { isStaff = false } = {}) {
  const clean = String(name || '').trim();
  if (!NAME_PATTERN.test(clean)) {
    throw new ForumError('forum/bad-name', 'Usernames are 3 to 20 characters: letters, numbers and underscores only.');
  }
  if (!isStaff && RESERVED_NAMES.includes(clean.toLowerCase())) {
    throw new ForumError('forum/name-reserved', 'That username is reserved. Pick another one.');
  }
  return clean;
}

export function checkThread(title, body) {
  const t = String(title || '').trim();
  if (t.length < LIMITS.titleMin) throw new ForumError('forum/bad-title', 'Give the thread a title of at least 3 characters.');
  if (t.length > LIMITS.titleMax) throw new ForumError('forum/bad-title', `Keep the title under ${LIMITS.titleMax} characters.`);
  return { title: t, body: checkBody(body) };
}

export function checkBody(body) {
  const b = String(body || '').trim();
  if (!b) throw new ForumError('forum/bad-body', 'Write a message first.');
  if (b.length > LIMITS.bodyMax) throw new ForumError('forum/bad-body', `Keep the message under ${LIMITS.bodyMax} characters.`);
  return b;
}
