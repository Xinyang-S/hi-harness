import { call } from './shared.js';
import { reviewSiteBatch } from './site-batch.ts';

export function siteBatchEditor(t, refresh) {
  const $ = (id) => document.getElementById('siteBatch' + id);
  const editor = document.getElementById('siteBatch');
  const input = $('Input');
  const rows = $('Rows');
  let blocked = [];
  let reviewed;
  let saving = false;

  function notice(key) {
    $('Notice').hidden = !key;
    $('Notice').textContent = key ? t(key) : '';
  }
  function invalidate(message) {
    reviewed = undefined;
    $('Help').hidden = false;
    $('Review').hidden = true;
    $('Edit').hidden = true;
    input.hidden = false;
    rows.replaceChildren();
    $('Preview').hidden = false;
    $('Preview').disabled = !input.value.trim();
    $('Save').hidden = true;
    notice(message);
  }
  function close(message) {
    input.value = '';
    invalidate(message);
    editor.hidden = true;
    $('Open').hidden = false;
  }
  function preview() {
    invalidate();
    let plan;
    try {
      plan = reviewSiteBatch(input.value, blocked);
    } catch {
      notice('siteBatchTooLarge');
      return;
    }
    for (const row of plan.rows) {
      const item = document.createElement('li');
      const domain = document.createElement('bdi');
      const status = document.createElement('small');
      domain.textContent = row.line + ' · ' + (row.domain ?? t('invalidSite'));
      if (row.domain) {
        status.textContent =
          t(row.status) +
          (row.coveredBy && row.coveredBy !== row.domain ? ' · ' + row.coveredBy : '');
      }
      item.classList.toggle('new-site', row.status === 'siteBatchNew');
      item.append(domain, status);
      rows.append(item);
    }
    rows.scrollTop = 0;
    if (plan.invalid || !plan.additions.length) {
      notice(plan.invalid ? 'siteBatchFix' : 'siteBatchNothing');
      return;
    }
    reviewed = { domains: plan.additions, expected: blocked };
    input.hidden = true;
    $('Help').hidden = true;
    $('Edit').hidden = false;
    $('Review').hidden = false;
    $('Preview').hidden = true;
    $('Save').hidden = false;
    $('Save').textContent = t('siteBatchSave') + ' · ' + plan.additions.length;
    $('Edit').focus();
  }
  $('Open').onclick = () => {
    $('Open').hidden = true;
    editor.hidden = false;
    invalidate();
    input.focus();
  };
  $('Cancel').onclick = () => {
    close();
    $('Open').focus();
  };
  input.oninput = () => invalidate();
  $('Edit').onclick = () => {
    invalidate();
    input.focus();
  };
  $('Preview').onclick = preview;
  $('Save').onclick = async () => {
    if (saving || !reviewed) return;
    saving = true;
    const controls = [input, $('Save'), $('Edit'), $('Cancel'), $('Open')];
    for (const control of controls) control.disabled = true;
    try {
      const result = await call('blockSiteBatch', reviewed);
      close('siteBatchSaved');
      try {
        await refresh();
        if (result.refreshFailed) notice('siteBatchRefresh');
      } catch {
        notice('siteBatchRefresh');
      }
    } catch (error) {
      if (error.message === 'siteBatchChanged') {
        invalidate('siteBatchChanged');
        await refresh().catch(() => notice('siteBatchChanged'));
      } else notice('siteBatchUnconfirmed');
    } finally {
      saving = false;
      for (const control of controls) control.disabled = false;
    }
  };

  return {
    close: () => close(),
    update(sites) {
      const changed =
        sites.length !== blocked.length || sites.some((domain, index) => domain !== blocked[index]);
      blocked = sites;
      if (saving || editor.hidden) return;
      if (changed) invalidate('siteBatchChanged');
      else if (reviewed) preview();
    },
  };
}
