import { button, element, showFeedback } from './dom.js';

const copy = {
  title: ['预演消息规则', 'Preview message rules'],
  note: [
    '选择规则中的联系人和群聊，查看决定每种结果的条件。试改不会保存，也不会收发消息。',
    'Choose a sender and group to see which rule wins. Trying a change here never saves settings or sends or reads messages.',
  ],
  person: ['联系人', 'Sender'],
  chat: ['群聊', 'Group chat'],
  otherPerson: ['未列出的联系人', 'Unlisted sender'],
  otherChat: ['未列出的群聊', 'Unlisted group'],
  field: ['试改一条规则', 'Try changing one rule'],
  lane: ['改为', 'Change to'],
  none: ['不修改', 'No change'],
  normal: ['普通 · 15 秒', 'Batch · 15 s'],
  attention: ['特别关注', 'Priority'],
  muted: ['不关注', 'Muted'],
  normalOption: ['普通（移除规则）', 'Normal (remove rule)'],
  scenario: ['消息', 'Message'],
  current: ['当前', 'Current'],
  proposed: ['试改后', 'If changed'],
  plain: ['无提及', 'No mention'],
  'mention-me': ['@我', '@me'],
  'mention-all': ['@全体', '@everyone'],
  both: ['同时提及', 'Both'],
  loading: ['正在预演…', 'Checking rules…'],
  failed: [
    '无法预演。若规则已更改，请重新加载。',
    'Preview unavailable. Reload if the rules have changed.',
  ],
  reload: ['重新加载规则', 'Reload rules'],
};

export function priorityPreview(context, request, policy, reload) {
  const t = (key) => copy[key][context.locale?.startsWith('en') ? 1 : 0];
  const box = element('details', 'rule-preview');
  box.append(element('summary', '', t('title')), element('p', 'description', t('note')));
  const fields = element('div', 'rule-fields');
  function select(label, options) {
    const wrapper = element('label', '', t(label));
    const control = element('select', '');
    for (const [value, text] of options) {
      const option = element('option', '', text);
      option.value = value;
      control.append(option);
    }
    wrapper.append(control);
    fields.append(wrapper);
    control.onchange = refresh;
    return control;
  }
  function sources(type, placeholder) {
    const items = [...policy.attention, ...policy.muted].filter((item) => item.type === type);
    const names = new Set(),
      duplicates = new Set();
    for (const { label } of items) {
      if (names.has(label)) duplicates.add(label);
      names.add(label);
    }
    return select(type, [
      ['', t(placeholder)],
      ...items.map(({ id, label }) => [id, duplicates.has(label) ? label + ' · ' + id : label]),
    ]);
  }
  const person = sources('person', 'otherPerson');
  const chat = sources('chat', 'otherChat');
  const field = select('field', [
    ['', t('none')],
    ...['person', 'chat', 'mention-me', 'mention-all'].map((key) => [key, t(key)]),
  ]);
  const lane = select('lane', [
    ['attention', t('attention')],
    ['muted', t('muted')],
    ['normal', t('normalOption')],
  ]);
  const results = element('div', '');
  results.setAttribute('aria-live', 'polite');
  box.append(fields, results);

  let version = 0;
  async function refresh() {
    lane.parentElement.hidden = !field.value;
    const ticket = ++version;
    results.replaceChildren();
    if (!box.open) return;
    const change = field.value ? { field: field.value, lane: lane.value } : null;
    const stale = () =>
      ticket !== version || context.signal.aborted || !box.isConnected || !box.open;
    results.append(element('small', 'feedback', t('loading')));
    try {
      const { items } = await request('/message-priority/preview', {
        person: person.value || null,
        chat: chat.value || null,
        change,
      });
      if (stale()) return;
      const table = element('table', '');
      table.setAttribute('aria-label', t('title'));
      const columns = change ? ['current', 'proposed'] : ['current'];
      const head = table.createTHead().insertRow();
      for (const key of ['scenario', ...columns]) {
        const title = element('th', '', t(key));
        title.scope = 'col';
        head.append(title);
      }
      const body = table.createTBody();
      for (const item of items) {
        const row = body.insertRow();
        const title = element('th', '', t(item.scenario));
        title.scope = 'row';
        row.append(title);
        for (const key of columns) {
          const decision = item[key];
          const cell = row.insertCell();
          cell.textContent = t(decision.lane);
          if (decision.reason) cell.append(element('small', '', t(decision.reason)));
          if (key === 'proposed' && decision.lane !== item.current.lane) cell.className = 'changed';
        }
      }
      results.replaceChildren(table);
    } catch {
      if (stale()) return;
      const error = element('p', 'feedback');
      results.replaceChildren(error, button(t('reload'), 'text-action', reload));
      showFeedback(context, error, t('failed'), 'danger');
    }
  }
  box.ontoggle = refresh;
  return box;
}
