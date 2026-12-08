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

// ...and this long between two edits of the same post, or two flips of "solved" on the same
// thread. firestore.rules enforces the same number.
export const EDIT_GAP_SECONDS = 10;

const NAME_PATTERN = /^[A-Za-z0-9_]{3,20}$/;

/* Names that could pass for the team are refused for everyone but staff: any name that
   contains one of these words, also with underscores between the letters (ad_min) or with
   look-alike digits (adm1n, st4ff, 3xile), plus "mod" on its own.
   firestore.rules has the same pattern written out (reservedName); keep the two in step. */
const RESERVED_WORDS = ['admin', 'staff', 'moderator', 'support', 'exile'];
const LOOKALIKES = { a: 'a4', e: 'e3', i: 'i1l', l: 'l1i', o: 'o0', s: 's5', t: 't7' };
export const RESERVED_NAME_SOURCE = RESERVED_WORDS
  .map(word => [...word].map(ch => (LOOKALIKES[ch] ? `[${LOOKALIKES[ch]}]` : ch)).join('_*'))
  .join('|');
const RESERVED_PATTERN = new RegExp(RESERVED_NAME_SOURCE);
const RESERVED_EXACT = ['mod'];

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
  const lower = clean.toLowerCase();
  if (!isStaff && (RESERVED_EXACT.includes(lower) || RESERVED_PATTERN.test(lower))) {
    throw new ForumError('forum/name-reserved', 'That username looks like a staff name, so it’s reserved. Pick another one.');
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

/* Search. The database can't search inside text, so every thread stores the words of its
   title (`keywords`) and a search asks for the threads that have a given word.
   A word is letters and digits only, lower case, 3 to 40 characters; a title keeps its
   first 20 different words. firestore.rules checks the same shape (validKeywords). */
export const KEYWORDS = { minLength: 3, maxLength: 40, maxCount: 20 };

// Search never returns more than this many threads.
export const SEARCH_MAX = 50;

// "Café-Setup v2" -> "cafe setup v2": lower case, accents dropped, everything else a space.
const plainText = (text) => String(text || '')
  .normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function keywordsOf(text) {
  const words = [];
  for (const word of plainText(text).split(' ')) {
    if (word.length < KEYWORDS.minLength || word.length > KEYWORDS.maxLength || words.includes(word)) continue;
    words.push(word);
    if (words.length === KEYWORDS.maxCount) break;
  }
  return words;
}

// Does this thread match a search for `words` (what keywordsOf made of the search text)?
// The first word has to be one of the title's words; the others may be part of a word.
export function threadMatches(thread, words) {
  if (!words.length) return false;
  const stored = Array.isArray(thread.keywords) ? thread.keywords : keywordsOf(thread.title);
  if (!stored.includes(words[0])) return false;
  const title = plainText(thread.title);
  return words.every(word => title.includes(word));
}
