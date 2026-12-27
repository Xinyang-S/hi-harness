const compact = (text) => text.replace(/\s+/gu, ' ').trim();
const fold = (text) => text.normalize('NFKC').toLowerCase();

// Only index the visible passage and its site. Query strings, local paths,
// conversation IDs and task receipts are outside this search.
export function indexAction(item, url) {
  const site = url?.hostname || (url?.protocol === 'file:' ? 'file:' : 'none:');
  const fields = [
    item.source?.quote,
    item.note,
    item.source?.location?.heading,
    item.source?.title,
    url?.hostname,
  ]
    .filter((value) => typeof value === 'string' && value.trim())
    .map((value) => {
      const text = compact(value);
      const key = fold(text);
      return { text: text.length === key.length ? text : text.normalize('NFKC'), key };
    });
  return { site, command: item.command, fields };
}

export function actionMatcher(query, command, site) {
  const term = fold(compact(query));
  return (record) => {
    if ((command && record.command !== command) || (site && record.site !== site)) return null;
    if (!term) return '';
    for (const { text, key } of record.fields) {
      const index = key.indexOf(term);
      if (index < 0) continue;
      const start = Math.max(0, index - 35),
        end = Math.min(text.length, index + Math.min(term.length, 100) + 65);
      return (
        (start ? '…' : '') + text.slice(start, end).toWellFormed() + (end < text.length ? '…' : '')
      );
    }
    return null;
  };
}

export function actionSearch($, t) {
  const query = $('actionQuery'),
    command = $('actionCommand'),
    site = $('actionSite');
  const rows = [],
    reset = $('resetActions'),
    count = $('actionCount');
  const more = $('moreActions'),
    problem = $('actionProblem');
  let hasEarlier = false,
    loading = false;

  function filter() {
    const match = actionMatcher(query.value, command.value, site.value);
    let shown = 0;
    for (const { record, row, snippet } of rows) {
      const excerpt = match(record);
      row.hidden = excerpt === null;
      snippet.hidden = !excerpt;
      snippet.textContent = excerpt || '';
      if (!row.hidden) shown++;
    }
    reset.hidden = !query.value && !command.value && !site.value;
    for (const select of [command, site]) select.title = select.selectedOptions[0].text;
    count.textContent = loading
      ? t('loading')
      : rows.length || hasEarlier
        ? t(hasEarlier ? 'actionMatchesEarlier' : 'actionMatches')
            .replace('{shown}', String(shown))
            .replace('{total}', String(rows.length))
        : problem.hidden
          ? t('noActions')
          : '';
  }

  function options(select, values, label) {
    const selected = select.value;
    select.replaceChildren(select.options[0]);
    const items = [...new Set(values)].map((value) => new Option(label(value), value));
    for (const item of items.sort((a, b) => a.text.localeCompare(b.text))) select.add(item);
    select.value = selected;
  }

  query.oninput = command.onchange = site.onchange = filter;
  reset.onclick = () => {
    query.value = command.value = site.value = '';
    filter();
    query.focus();
  };

  return {
    clear() {
      rows.length = 0;
      hasEarlier = loading = false;
      $('actionRows').replaceChildren();
      query.value = '';
      for (const select of [command, site]) {
        select.replaceChildren(select.options[0]);
        select.title = select.options[0].text;
      }
      more.hidden = problem.hidden = reset.hidden = true;
      count.textContent = problem.textContent = '';
    },
    loading() {
      loading = true;
      more.hidden = problem.hidden = true;
      count.textContent = t('loading');
    },
    failed(message) {
      loading = false;
      problem.hidden = false;
      problem.textContent = message;
      more.hidden = false;
      more.dataset.i18n = 'retry';
      more.textContent = t('retry');
      filter();
    },
    add(item, url, row, label) {
      const snippet = document.createElement('small');
      snippet.className = 'action-snippet';
      label.append(snippet);
      rows.push({ record: indexAction(item, url), row, snippet });
    },
    finish(earlier) {
      loading = false;
      hasEarlier = earlier;
      options(
        command,
        rows.map(({ record }) => record.command),
        t,
      );
      options(
        site,
        rows.map(({ record }) => record.site),
        (value) =>
          value === 'file:' ? t('actionLocal') : value === 'none:' ? t('actionNoSite') : value,
      );
      more.hidden = !earlier;
      more.dataset.i18n = 'moreActions';
      more.textContent = t('moreActions');
      filter();
    },
  };
}
