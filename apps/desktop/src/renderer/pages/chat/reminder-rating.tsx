import { useEffect, useMemo, useRef, useState } from 'react';
import { OutputRatingSchema } from '@hi-harness/contracts';
import type { ChatMessage, ChatSnapshot, OutputRating } from '@hi-harness/contracts';
import { client } from '../../host/chat-client.js';
import { t } from '../../i18n/locale.js';
import { LoadingLabel } from '../../ui/loading.js';
import { ratingForMessage, reminderTargets, sameRatingTarget } from './reminder-ratings.js';
import './reminder-rating.css';

const ratingBatch = OutputRatingSchema.array().max(20);
const labels = {
  helpful: 'chat.rating.helpful',
  poor_timing: 'chat.rating.timing',
  unneeded: 'chat.rating.unneeded',
} as const;

function ReminderRating({ initial }: { initial: OutputRating }) {
  const toggle = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(initial);
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const current = saved.revision > initial.revision ? saved : initial;
  async function submit(value?: OutputRating['value']) {
    if (pending) return;
    const { requestId, messageId, conversationId, runId, revision } = current;
    const target = { runId, messageId };
    // Saving disables or removes the selected button. Keep keyboard focus in the panel.
    toggle.current?.focus({ preventScroll: true });
    setPending(true);
    try {
      const [next] = ratingBatch.parse(
        await client.outputRatings(
          value === undefined
            ? { action: 'read', conversationId, targets: [target] }
            : {
                action: 'set',
                conversationId,
                target,
                requestId,
                expectedRevision: revision,
                value,
              },
        ),
      );
      if (
        !next ||
        !sameRatingTarget(current, next) ||
        next.revision < revision ||
        (value !== undefined && (next.value !== value || next.revision === revision))
      ) {
        setUncertain(true);
        return;
      }
      setSaved(next);
      setUncertain(false);
    } catch {
      // A lost response may follow a committed write. Require a fresh read.
      setUncertain(true);
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="reminder-rating">
      <button
        type="button"
        ref={toggle}
        className="reminder-rating-toggle"
        aria-live="polite"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {uncertain
          ? t('chat.rating.unconfirmed')
          : current.value
            ? t('chat.rating.saved', { choice: t(labels[current.value]) })
            : t('chat.rating.open')}
      </button>
      {open && (
        <div className="reminder-rating-panel">
          {uncertain ? (
            <>
              <p role="status">{t('chat.rating.changed')}</p>
              <button
                type="button"
                className="pill"
                disabled={pending}
                onClick={() => void submit()}
              >
                {t('chat.rating.reload')}
              </button>
            </>
          ) : (
            <>
              <div
                className="reminder-rating-actions"
                role="group"
                aria-label={t('chat.rating.open')}
              >
                {(Object.keys(labels) as (keyof typeof labels)[]).map((value) => (
                  <button
                    type="button"
                    key={value}
                    className="pill"
                    aria-pressed={current.value === value}
                    disabled={pending || current.value === value}
                    onClick={() => void submit(value)}
                  >
                    {t(labels[value])}
                  </button>
                ))}
                {current.value && (
                  <button
                    type="button"
                    className="pill"
                    disabled={pending}
                    onClick={() => void submit(null)}
                  >
                    {t('chat.rating.clear')}
                  </button>
                )}
              </div>
              <p>{t('chat.rating.scope')}</p>
            </>
          )}
          {pending && (
            <span role="status">
              <LoadingLabel>{t('chat.rating.wait')}</LoadingLabel>
            </span>
          )}
        </div>
      )}
    </div>
  );
}

export function useReminderRatings(scopeKey: string, chat?: ChatSnapshot) {
  const conversationId = chat?.conversationId;
  const messages = chat?.messages;
  const runs = chat?.runs;
  // Stable across stream updates and presence changes. One scoped lookup
  // covers the most recent candidates, without submitting their text.
  const candidates = useMemo(
    () =>
      conversationId && messages
        ? reminderTargets({ conversationId, messages, ...(runs && { runs }) })
        : [],
    [conversationId, messages, runs],
  );
  const targets = JSON.stringify(candidates);
  // A chat update may arrive before the output service confirms its write.
  // Check again when that run settles, without polling through streaming updates.
  const writing =
    chat?.status === 'running' && candidates.some(({ runId }) => runId === chat.runId);
  const [loaded, setLoaded] = useState<{
    scopeKey: string;
    conversationId: string;
    ratings: OutputRating[];
  }>();
  useEffect(() => {
    let active = true;
    if (!conversationId || targets === '[]') {
      setLoaded(undefined);
      return;
    }
    void client
      .outputRatings({ action: 'read', conversationId, targets: JSON.parse(targets) })
      .then(
        (ratings) => {
          if (!active) return;
          const result = ratingBatch.safeParse(ratings);
          setLoaded(
            result.success ? { scopeKey, conversationId, ratings: result.data } : undefined,
          );
        },
        () => {
          if (active) setLoaded(undefined);
        },
      );
    return () => {
      active = false;
    };
  }, [scopeKey, conversationId, targets, writing]);
  return (message: ChatMessage) => {
    if (
      !conversationId ||
      loaded?.scopeKey !== scopeKey ||
      loaded.conversationId !== conversationId
    )
      return null;
    const row = ratingForMessage(loaded.ratings, conversationId, message);
    return row ? (
      <ReminderRating
        key={JSON.stringify([scopeKey, conversationId, row.requestId])}
        initial={row}
      />
    ) : null;
  };
}
