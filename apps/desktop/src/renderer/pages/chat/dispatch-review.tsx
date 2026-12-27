import { useEffect, useState } from 'react';
import type { createChatClient } from '@hi-harness/client-sdk';
import type { SidechatDispatchReview, SidechatDispatchText } from '@hi-harness/contracts';
import { t, desktopLanguage } from '../../i18n/locale.js';
import { Drawer, Icon } from '../../ui/components.js';
import { LoadingSpinner } from '../../ui/loading.js';
import { UiSelect } from '../../ui/ui-select.js';
import { sidechatDisplayTitle } from './chat-timeline.js';
import { runDuration } from './sidechat-run-steps.js';
import { matchesDispatch, type DispatchCandidate, type dispatchIndex } from './dispatch-index.js';
import './dispatch-review.css';

type Props = {
  index: ReturnType<typeof dispatchIndex>;
  reportId: string;
  read: ReturnType<typeof createChatClient>['reviewSidechatDispatch'];
  onOpen(id: string): Promise<void>;
  onJump(messageId: string): void;
};

export function DispatchReviewButton(props: Props) {
  const [open, setOpen] = useState(false);
  const cited = props.index.reports.get(props.reportId);
  if (!cited?.length) return null;
  return (
    <>
      <div className="message-reference-chips">
        <button
          className="chat-reference-chip"
          type="button"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
        >
          <Icon name="sidechats" />
          {t('desktop.dispatch.review', { count: cited.length })}
        </button>
      </div>
      {open && <ReviewDialog {...props} cited={cited} close={() => setOpen(false)} />}
    </>
  );
}

function received(item: DispatchCandidate) {
  return t('desktop.dispatch.receipt', {
    time: formatTime(item.receivedAt),
    turn: item.turnId.slice(-8),
  });
}
function label(item: DispatchCandidate) {
  return {
    value: item.turnId,
    label: sidechatDisplayTitle(item.title),
    detail: received(item),
  };
}

function formatTime(iso: string) {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return '';
  return new Intl.DateTimeFormat(desktopLanguage(), {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(time);
}

function ReviewDialog({
  cited,
  close,
  index,
  ...props
}: Props & { cited: DispatchCandidate[]; close(): void }) {
  const [anchor, setAnchor] = useState(cited[0]!.turnId);
  const [other, setOther] = useState(cited[1]?.turnId ?? '');
  const left = cited.find((item) => item.turnId === anchor) ?? cited[0]!;
  const choices = index.available.filter((item) => item.turnId !== left.turnId);
  const right = choices.find((item) => item.turnId === other);
  return (
    <Drawer
      placement="center"
      title={t('desktop.dispatch.title')}
      onClose={close}
      className="dispatch-review"
    >
      <div className="dispatch-selectors">
        {cited.length > 1 && (
          <UiSelect
            appearance="toolbar"
            label={t('desktop.dispatch.fromReport')}
            value={left.turnId}
            options={cited.map(label)}
            onChange={(id) => {
              if (id === right?.turnId) setOther(left.turnId);
              setAnchor(id);
            }}
          />
        )}
        {choices.length > 0 && (
          <UiSelect
            appearance="toolbar"
            label={t('desktop.dispatch.compare')}
            value={right?.turnId ?? '-'}
            options={[{ value: '-', label: t('desktop.dispatch.solo') }, ...choices.map(label)]}
            onChange={setOther}
          />
        )}
      </div>
      <div className="dispatch-columns">
        {[left, ...(right ? [right] : [])].map((candidate) => (
          <ReviewColumn key={candidate.turnId} {...props} candidate={candidate} close={close} />
        ))}
      </div>
    </Drawer>
  );
}

function summary({ status, execution }: SidechatDispatchReview) {
  const start = Date.parse(execution?.startedAt ?? '');
  const end = Date.parse(execution?.endedAt ?? '');
  return [
    t(
      status === 'succeeded'
        ? 'desktop.chat.completed'
        : status === 'failed'
          ? 'desktop.chat.failed'
          : status === 'cancelled'
            ? 'desktop.graph.cancelled'
            : 'desktop.dispatch.unknown',
    ),
    execution?.kind,
    execution?.modelId,
    end >= start && runDuration((end - start) / 1000),
    execution?.totalTokens !== undefined &&
      t('desktop.dispatch.tokens', {
        count: execution.totalTokens.toLocaleString(desktopLanguage()),
      }),
  ]
    .filter(Boolean)
    .join(' · ');
}

function TextBlock({ title, body }: { title: string; body: SidechatDispatchText | undefined }) {
  const [expanded, setExpanded] = useState(false);
  const text = body?.text ?? t('desktop.dispatch.noText');
  const preview = text
    .slice(0, 400)
    .split('\n', 8)
    .join('\n')
    .replace(/[\uD800-\uDBFF]$/, '');
  return (
    <section>
      <h4>{title}</h4>
      <p>{expanded || text === preview ? text : preview + '…'}</p>
      {text !== preview && (
        <button
          className="chat-reference-chip"
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {t(expanded ? 'desktop.items.collapse' : 'desktop.items.expand')}
        </button>
      )}
      {body?.truncated && <small>{t('desktop.dispatch.truncated')}</small>}
    </section>
  );
}

function ReviewColumn({
  candidate,
  reportId,
  read,
  onOpen,
  onJump,
  close,
}: Omit<Props, 'index'> & { candidate: DispatchCandidate; close(): void }) {
  const [attempt, retry] = useState(0);
  const [review, setReview] = useState<SidechatDispatchReview | null>();
  const { conversationId, turnId, reportMessageId } = candidate;
  useEffect(() => {
    const request = new AbortController();
    setReview(undefined);
    void read({ conversationId, turnId }, request.signal)
      .then((value) => {
        if (!request.signal.aborted)
          setReview(
            matchesDispatch(
              { conversationId, turnId, ...(reportMessageId && { reportMessageId }) },
              value,
            )
              ? value
              : null,
          );
      })
      .catch(() => {
        if (!request.signal.aborted) setReview(null);
      });
    return () => request.abort();
  }, [read, conversationId, turnId, reportMessageId, attempt]);
  const messageId =
    review?.handoff.status === 'reported' ? review.handoff.reportMessageId : undefined;
  return (
    <article className="dispatch-column">
      <header>
        <h3>{sidechatDisplayTitle(candidate.title)}</h3>
        <small>{received(candidate)}</small>
      </header>
      {review === undefined ? (
        <span role="status">
          <LoadingSpinner />
          {t('desktop.dispatch.loading')}
        </span>
      ) : !review ? (
        <div role="alert">
          {t('desktop.dispatch.unavailable')}
          <button
            type="button"
            className="button button--sm button--secondary"
            onClick={() => retry(attempt + 1)}
          >
            {t('desktop.dispatch.retry')}
          </button>
        </div>
      ) : (
        <>
          <p className="dispatch-stats">{summary(review)}</p>
          <div className="dispatch-actions">
            <button
              type="button"
              className="chat-reference-chip"
              onClick={() => {
                close();
                void onOpen(conversationId);
              }}
            >
              {t('desktop.dispatch.open')} <Icon name="chevron" />
            </button>
            {messageId && messageId !== reportId ? (
              <button
                type="button"
                className="chat-reference-chip"
                onClick={() => {
                  close();
                  onJump(messageId);
                }}
              >
                {t('desktop.dispatch.report')} <Icon name="chevron" />
              </button>
            ) : (
              <small>{t(messageId ? 'desktop.dispatch.cited' : 'desktop.dispatch.received')}</small>
            )}
          </div>
          <TextBlock title={t('desktop.dispatch.instruction')} body={review.instruction} />
          <TextBlock title={t('desktop.dispatch.result')} body={review.result} />
        </>
      )}
    </article>
  );
}
