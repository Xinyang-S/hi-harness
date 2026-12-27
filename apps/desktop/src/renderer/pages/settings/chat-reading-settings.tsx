import { useState } from 'react';
import { t } from '../../i18n/locale.js';
import { UiSelect } from '../../ui/ui-select.js';
import { UiSwitch } from '../../ui/ui-switch.js';
import {
  readingAttributes,
  readingSizes,
  readingWidths,
  readingSpacing,
  defaultReading,
  useChatReading,
  sameReading,
  saveChatReading,
  type ChatReading,
} from '../chat/chat-reading.js';
import '../chat/chat-reading.css';
import './chat-reading-settings.css';

function ReadingSample({ value }: { value: ChatReading }) {
  return (
    <div
      className="reading-sample"
      role="group"
      aria-label={t('desktop.reading.sample')}
      {...readingAttributes(value)}
    >
      <div className="message-group user">
        <div className="bubble user">
          <div className="user-message-text">{t('desktop.reading.prompt')}</div>
        </div>
      </div>
      <div className="message-group assistant">
        <div className="bubble assistant">
          <div className="message-markdown">
            <h3>{t('desktop.reading.heading')}</h3>
            <p>{t('desktop.reading.reply')}</p>
            <div className="code-block">
              <pre>
                <code>
                  {'const visible = requests.filter((request) => request.status === "pending");'}
                </code>
              </pre>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function ChatReadingSettings() {
  const saved = useChatReading();
  const [draft, setDraft] = useState<{ base: ChatReading; value: ChatReading }>();
  const [error, setError] = useState<'changed' | 'failed'>();
  function start() {
    setError(undefined);
    setDraft({ base: saved, value: saved });
  }
  function change(patch: Partial<ChatReading>) {
    setError(undefined);
    setDraft((current) => current && { ...current, value: { ...current.value, ...patch } });
  }
  const current = draft?.value ?? saved;
  const changed = draft && (!sameReading(draft.base, saved) || error === 'changed');
  return (
    <div className="reading-settings">
      <div className="skin-actions">
        <strong>{t('desktop.reading.title')}</strong>
        {!draft && (
          <span className="reading-current">
            {saved.size} px · {t(`desktop.reading.${saved.spacing}`)} ·{' '}
            {t(`desktop.reading.${saved.width}`)}
          </span>
        )}
        <button
          type="button"
          aria-expanded={!!draft}
          onClick={() => (draft ? setDraft(undefined) : start())}
        >
          {t(draft ? 'desktop.action.cancel' : 'desktop.reading.edit')}
        </button>
      </div>
      {draft && (
        <>
          <div className="reading-options">
            <UiSelect
              label={t('desktop.reading.size')}
              value={String(current.size)}
              options={readingSizes.map((size) => ({ value: String(size), label: size + ' px' }))}
              onChange={(value) =>
                change({
                  size: readingSizes.find((size) => String(size) === value) ?? current.size,
                })
              }
            />
            <UiSelect
              label={t('desktop.reading.spacing')}
              value={current.spacing}
              options={readingSpacing.map((value) => ({
                value,
                label: t(`desktop.reading.${value}`),
              }))}
              onChange={(value) =>
                change({ spacing: readingSpacing.find((v) => v === value) ?? current.spacing })
              }
            />
            <UiSelect
              label={t('desktop.reading.width')}
              value={current.width}
              options={readingWidths.map((value) => ({
                value,
                label: t(`desktop.reading.${value}`),
              }))}
              onChange={(value) =>
                change({ width: readingWidths.find((v) => v === value) ?? current.width })
              }
            />
          </div>
          <UiSwitch checked={current.wrap} onClick={() => change({ wrap: !current.wrap })}>
            {t('desktop.reading.wrap')}
          </UiSwitch>
          <ReadingSample value={current} />
          <span className="reading-current">{t('desktop.reading.note')}</span>
          {changed ? (
            <div className="skin-actions">
              <span role="alert">{t('desktop.reading.changed')}</span>
              <button type="button" onClick={start}>
                {t('desktop.reading.reload')}
              </button>
            </div>
          ) : (
            error === 'failed' && <span role="alert">{t('desktop.reading.failed')}</span>
          )}
          <div className="skin-actions reading-save">
            <button
              type="button"
              disabled={sameReading(current, defaultReading)}
              onClick={() => change(defaultReading)}
            >
              {t('desktop.reading.reset')}
            </button>
            <button
              type="button"
              disabled={!!changed || sameReading(current, saved)}
              onClick={() => {
                const result = saveChatReading(current, draft.base);
                if (result === 'saved') setDraft(undefined);
                else setError(result);
              }}
            >
              {t('desktop.action.save')}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
