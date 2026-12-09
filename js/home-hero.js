/* ============================================================
   Exile Cheats — home page top section: the live status of
   Exile RR in the facts strip under it. Everything here comes from the
   `site/status` document (js/status.js); nothing is made up when
   it can't be read.
   ============================================================ */
import { watchStatus, formatUpdated } from './status.js';

const $ = (id) => document.getElementById(id);
const factStatus = $('hhFactStatusText');
const updatedText = $('hhFactUpdated');

if (factStatus) {
  watchStatus((status, meta) => {
    if (!meta) return unavailable();
    const updated = formatUpdated(status);
    factStatus.textContent = meta.label;
    updatedText.textContent = updated ? 'Updated ' + updated : '';
    updatedText.hidden = !updated;
    factStatus.dataset.state = meta.cls;
  }, unavailable);
}

function unavailable() {
  factStatus.textContent = 'See the status page';
  delete factStatus.dataset.state;
  updatedText.hidden = true;
}
