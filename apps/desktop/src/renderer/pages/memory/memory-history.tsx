import { useState } from 'react';
import type { MemoryEntry } from '@hi-harness/client-sdk';
import { desktopLanguage, t } from '../../i18n/locale.js';
import { changedRegion, reviewWording, type WordingDraft } from './memory-wording.js';
import './memory-history.css';

function Passage({
  diff,
  side,
}: {
  diff: ReturnType<typeof changedRegion>;
  side: 'current' | 'earlier';
}) {
  return (
    <>
      {diff.prefix}
      {diff[side] && <mark>{diff[side]}</mark>}
      {diff.suffix}
    </>
  );
}

function CompareWording({ entry, draft }: { entry: MemoryEntry; draft: WordingDraft }) {
  const title = changedRegion(entry.title, draft.title);
  const content = changedRegion(entry.content, draft.content);
  return (
    <div className="memory-wording-comparison">
      {(['current', 'earlier'] as const).map((side) => (
        <section key={side}>
          <h3>{side === 'current' ? t('memory.history.current') : t('memory.history.earlier')}</h3>
          <strong>
            <Passage diff={title} side={side} />
          </strong>
          <p>
            <Passage diff={content} side={side} />
          </p>
        </section>
      ))}
    </div>
  );
}

export function MemoryHistory({
  entry,
  disabled,
  onRestore,
}: {
  entry: MemoryEntry;
  disabled: boolean;
  onRestore(draft: WordingDraft): void;
}) {
  const [comparing, setComparing] = useState<number>();
  if (!entry.changes?.length) return null;
  return (
    <details className="memory-history memory-sources ui-disclosure">
      <summary>{t('desktop.memory.editHistory')}</summary>
      <ul>
        {[...entry.changes].reverse().map((change, index) => {
          const review = reviewWording(entry, change);
          const comparingThis = comparing === index && review.state === 'available';
          const time = new Date(change.at).toLocaleString(desktopLanguage());
          return (
            <li key={index}>
              <div className="memory-history-row">
                <time dateTime={change.at}>{t('memory.history.before', { time })}</time>
                {review.state === 'available' && (
                  <button
                    className="pill"
                    type="button"
                    aria-expanded={comparingThis}
                    onClick={() => setComparing(comparingThis ? undefined : index)}
                  >
                    {comparingThis ? t('memory.history.hide') : t('memory.history.compare')}
                  </button>
                )}
              </div>
              {comparingThis ? (
                <>
                  <CompareWording entry={entry} draft={review.draft} />
                  <button
                    type="button"
                    className="pill"
                    disabled={disabled}
                    onClick={() => onRestore(review.draft)}
                  >
                    {t('memory.history.draft')}
                  </button>
                </>
              ) : (
                <>
                  <strong>{change.previousTitle}</strong>
                  <p>{change.previousContent}</p>
                  {review.state !== 'available' && (
                    <p className="memory-detail-note">
                      {review.state === 'same'
                        ? t('memory.history.same')
                        : review.state === 'preview'
                          ? t('memory.history.preview')
                          : t('memory.history.invalid')}
                    </p>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>
    </details>
  );
}
