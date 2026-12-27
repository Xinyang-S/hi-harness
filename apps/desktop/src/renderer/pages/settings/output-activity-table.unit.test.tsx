import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { initializeLanguage } from '../../i18n/locale.js';
import { OutputActivityTable } from './output-activity-table.js';

test('the activity report separates unfinished reminders from the completed total in both languages', () => {
  const nativeWindow = { localStorage: { getItem: () => language } };
  let language = 'en';
  Object.defineProperties(globalThis, {
    window: { value: nativeWindow, configurable: true },
    document: { value: { documentElement: { lang: '' } }, configurable: true },
  });
  try {
    initializeLanguage();
    const rows = [
      {
        decision: 'now' as const,
        conversationMessage: 3,
        conversationViewedOnly: 1,
        noConversationActivity: 4,
        pending: 8,
      },
      {
        decision: 'digest' as const,
        conversationMessage: 1,
        conversationViewedOnly: 0,
        noConversationActivity: 1,
        pending: 2,
      },
    ];
    const render = () => renderToStaticMarkup(<OutputActivityTable rows={rows} />);
    assert.match(render(), /5 of 10 tracked/);
    assert.match(render(), /scope="col">Digest/);
    assert.match(render(), /scope="row">With activity<\/th><td>50%<\/td><td>50%/);
    assert.match(render(), /scope="row">Pending<\/th><td>8<\/td><td>2/);
    assert.match(renderToStaticMarkup(<OutputActivityTable rows={[]} />), /No tracked/);
    language = 'zh-CN';
    initializeLanguage();
    assert.match(render(), /已结束的 10 条提醒中，5 条/);
    assert.match(render(), /不能据此判断/);
    assert.match(
      renderToStaticMarkup(
        <OutputActivityTable
          rows={[
            {
              decision: 'inapp',
              conversationMessage: 0,
              conversationViewedOnly: 0,
              noConversationActivity: 0,
              pending: 1,
            },
          ]}
        />,
      ),
      /观察还未结束/,
    );
  } finally {
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'document');
  }
});
