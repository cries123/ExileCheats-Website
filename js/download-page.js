/* ============================================================
   Exile Cheats — the Download page (download.html).
   The customer enters their license key; /api/update-download
   checks it with KeyAuth on the server and, for an active or
   unused Exile RR key, answers with a link to the latest loader
   that works for five minutes. No account needed.
   ============================================================ */
import { api } from './api.js';

const $ = (id) => document.getElementById(id);

function fileSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '';
  return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
}

function showError(text) {
  $('keyError').textContent = text;
  $('keyError').hidden = !text;
}

$('keyForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const key = $('licenseKey').value.trim();
  showError('');
  if (key.length < 10) { showError('Enter your full license key.'); $('licenseKey').focus(); return; }

  const btn = $('keyBtn');
  btn.disabled = true;
  btn.textContent = 'Checking…';
  try {
    const answer = await api('update-download', { key });
    if (!/^https:\/\//i.test(String(answer.url)) && !String(answer.url).startsWith('#')) throw new Error('The download link wasn’t valid. Try again.');
    $('readyFacts').textContent = ['Version ' + answer.version, fileSize(answer.size), answer.fileName].filter(Boolean).join(' · ');
    $('readyChanges').textContent = answer.changelog ? 'What changed: ' + answer.changelog : '';
    $('readyChanges').hidden = !answer.changelog;
    $('downloadBtn').href = answer.url;
    $('keyForm').hidden = true;
    $('ready').hidden = false;
    $('downloadBtn').focus();
  } catch (err) {
    showError(err && err.message ? err.message : 'Something went wrong. Try again.');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Check key';
  }
});

$('otherKey').addEventListener('click', () => {
  $('ready').hidden = true;
  $('keyForm').hidden = false;
  $('licenseKey').value = '';
  $('licenseKey').focus();
});
