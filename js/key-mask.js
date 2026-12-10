/* ============================================================
   Exile Cheats — license keys are hidden until someone presses Show,
   for customers and staff alike (safe with the screen on stream).
     maskKey(key)            'EXILE-•••••-•••••-•••••-QF4XD'
     keyHtml(key, esc)       the masked key with Show and Copy buttons
     installKeyReveal(opts)  one click handler for the whole page
   Show reveals the key for 30 seconds, then it hides itself again.
   Copy copies the whole key without showing it.
   ============================================================ */
export const REVEAL_MS = 30000;
const DOTS = '•••••';

export function maskKey(key) {
  const k = key == null ? '' : String(key);
  if (!k) return '';
  const parts = k.split('-');
  if (parts.length >= 3) return [parts[0], ...parts.slice(1, -1).map(() => DOTS), parts[parts.length - 1]].join('-');
  if (k.length <= 8) return '•'.repeat(k.length);
  return k.slice(0, 4) + '•'.repeat(Math.min(k.length - 8, 8)) + k.slice(-4);
}

/* For narrow table cells: 'EXILE…QF4XD'. */
export function shortKey(key) {
  const k = key == null ? '' : String(key);
  const parts = k.split('-');
  return parts.length >= 3 ? `${parts[0]}…${parts[parts.length - 1]}` : maskKey(k);
}
const hiddenText = (el) => (el.dataset.compact !== undefined ? shortKey(el.dataset.key) : maskKey(el.dataset.key));

/* esc: the page's HTML escaper. The key itself only goes in a data attribute.
   compact: the short form, for table cells. */
export function keyHtml(key, esc, { copyLabel = 'Copy', compact = false } = {}) {
  if (!key) return '';
  return `<span class="kmask${compact ? ' kmask--compact' : ''}" data-kmask data-key="${esc(key)}"${compact ? ' data-compact' : ''}>` +
    `<code class="kmask-text" data-key-text>${esc(compact ? shortKey(key) : maskKey(key))}</code>` +
    `<span class="kmask-actions">` +
    `<button type="button" class="tool-btn" data-key-show aria-label="Show the license key">Show</button>` +
    `<button type="button" class="tool-btn" data-key-copy aria-label="Copy the license key">${esc(copyLabel)}</button>` +
    `</span></span>`;
}

/* The reveal/hide logic, apart from the page so it can be tested.
   view.text(el, text) and view.label(el, text) change what the element shows. */
export function createRevealer({ setTimer = setTimeout, clearTimer = clearTimeout, revealMs = REVEAL_MS, view }) {
  const open = new Map();   // element → timer
  const hide = (el) => {
    if (open.has(el)) clearTimer(open.get(el));
    open.delete(el);
    view.text(el, hiddenText(el));
    view.label(el, 'Show');
  };
  const show = (el) => {
    view.text(el, el.dataset.key);
    view.label(el, 'Hide');
    open.set(el, setTimer(() => hide(el), revealMs));
  };
  return { toggle: (el) => (open.has(el) ? hide(el) : show(el)), hide };
}

/* copy(text) → Promise<boolean>. Call once per page. */
export function installKeyReveal({ copy }) {
  const revealer = createRevealer({
    view: {
      text: (el, t) => { const c = el.querySelector('[data-key-text]'); if (c) c.textContent = t; },
      label: (el, t) => { const b = el.querySelector('[data-key-show]'); if (b) b.textContent = t; }
    }
  });
  document.addEventListener('click', async (e) => {
    const show = e.target.closest('[data-key-show]');
    const copyBtn = e.target.closest('[data-key-copy]');
    const box = (show || copyBtn) && (show || copyBtn).closest('[data-kmask]');
    if (!box) return;
    e.preventDefault();
    e.stopPropagation();
    if (show) return revealer.toggle(box);
    const ok = await copy(box.dataset.key);
    const before = copyBtn.textContent;
    copyBtn.textContent = ok ? 'Copied' : 'Copy failed';
    setTimeout(() => { copyBtn.textContent = before; }, 1500);
  });
}
