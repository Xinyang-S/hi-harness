import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { UserInputReply } from '@hi-harness/contracts';
import type { Runtime, Snapshot } from './runtime';
import { useCopy } from './ui/index';
import {
  answerLimit,
  answerRequest,
  answerValue,
  buildAnswers,
  pendingQuestions,
  requestKey,
  type AnswerState,
  type Draft,
  type QuestionRequest,
} from './run-questions';
import './run-questions.css';

type Props = { api: Runtime; chat: Snapshot; disabled: boolean; refresh: () => void };

export function receiptLabel(
  status: UserInputReply['receipt']['status'],
  t: ReturnType<typeof useCopy>,
) {
  return status === 'accepted'
    ? t('运行时已接收', 'Accepted by runtime')
    : status === 'not_supported'
      ? t('运行时不支持答复', 'Reply unsupported')
      : t('已保存，送达未确认', 'Saved, delivery unconfirmed');
}

export function RunQuestions(props: Props) {
  return pendingQuestions(props.chat).map((request) => (
    <QuestionCard key={requestKey(request)} {...props} request={request} />
  ));
}

function QuestionCard({
  api,
  chat,
  request,
  disabled,
  refresh,
}: Props & { request: QuestionRequest }) {
  const t = useCopy();
  const group = useId();
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [step, setStep] = useState(0);
  const heading = useRef<HTMLElement>(null);
  const question = request.questions[step]!;
  const last = step + 1 === request.questions.length;
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<AnswerState>();
  const lock = useRef(false);
  const mounted = useRef(false);
  const enabled = useRef(!disabled);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useLayoutEffect(() => {
    enabled.current = !disabled;
  }, [disabled]);
  const answers = buildAnswers(request, drafts);
  const editable = !state || state === 'verifyFailed';
  const complete = state === 'accepted' || state === 'recorded' || state === 'changed';

  function move(index: number, reviewing = false) {
    setStep(index);
    setReview(reviewing);
    setState(undefined);
    requestAnimationFrame(() => heading.current?.focus());
  }

  function change(index: number, choice: Draft['choice'], text?: string) {
    if (lock.current || !editable) return;
    setDrafts((old) => {
      const next = old.slice();
      next[index] = { choice, text: text ?? old[index]?.text ?? '' };
      return next;
    });
  }
  async function submit() {
    if (!answers || disabled || lock.current || !review || complete) return;
    const check = state === 'uncertain';
    setBusy(true);
    lock.current = true;
    try {
      const result = await answerRequest(
        api,
        chat.conversationId,
        request,
        answers,
        check ? 'check' : 'send',
        () => mounted.current && enabled.current,
      );
      if (!mounted.current) return;
      // After any possible submission, freeze this payload until a read confirms its state.
      const next =
        result === 'cancelled' || (result === 'verifyFailed' && !editable) ? 'uncertain' : result;
      setState(next);
      if (next === 'accepted' || next === 'recorded' || next === 'changed') refresh();
    } catch {
      if (mounted.current) setState('uncertain');
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const messages = {
    verifyFailed: t(
      '未能核对最新问题，尚未发送。请重试。',
      'Could not verify the latest request. Nothing was sent. Try again.',
    ),
    uncertain: t(
      '尚未确认答复。请先检查状态，此操作不会再次发送。',
      'Delivery unconfirmed. Check status before trying again. Checking sends no answers.',
    ),
    pending: t(
      '问题仍在等待答复。可以再次发送相同内容。',
      'Still waiting for a reply. You can retry the same answers.',
    ),
    changed: t(
      '问题已变化、结束或已在别处回答。请刷新会话。',
      'The request changed, ended or was answered elsewhere. Refresh the chat.',
    ),
    accepted: t('运行时已接收答复。', 'The runtime accepted the answers.'),
    recorded: t(
      '答复已保存，运行时尚未确认接收。',
      'Answers saved. The runtime has not confirmed delivery.',
    ),
    cancelled: '',
  };
  return (
    <section className="run-questions" aria-label={t('运行时提问', 'Runtime questions')}>
      <strong tabIndex={-1} ref={heading} aria-live="polite">
        {review
          ? t('核对答复', 'Review answers')
          : t('助手需要你的答复', 'Your assistant needs input') +
            ' · ' +
            (step + 1) +
            ' / ' +
            request.questions.length}
      </strong>
      <fieldset disabled={disabled || busy || complete}>
        {(review ? request.questions : [question]).map((question, i) => {
          const index = review ? i : step;
          const value = drafts[index];
          const name = group + '-' + index;
          const text = value?.text ?? '';
          const tooLong = value?.choice === 'text' && text.length > answerLimit;
          return (
            <fieldset key={question.id} className="run-question">
              <legend>
                {index + 1}. {question.header && <b>{question.header} · </b>}
                {question.question}
              </legend>
              {review && answers ? (
                <p className="run-answer">
                  {answers[question.id]!.answers[0] ?? t('已跳过', 'Skipped')}
                </p>
              ) : (
                <>
                  {question.options?.map((option, i) => (
                    <label className="run-option" key={i}>
                      <input
                        type="radio"
                        name={name}
                        checked={value?.choice === i}
                        onChange={() => change(index, i)}
                      />
                      <span>
                        {option.label}
                        {option.description && <small>{option.description}</small>}
                      </span>
                    </label>
                  ))}
                  <label className="run-option">
                    <input
                      type="radio"
                      name={name}
                      checked={value?.choice === 'text'}
                      onChange={() => change(index, 'text')}
                    />
                    {t('填写答复', 'Write an answer')}
                  </label>
                  <textarea
                    rows={2}
                    value={text}
                    disabled={disabled || busy}
                    aria-label={question.question}
                    placeholder={t('输入你的答复', 'Enter your answer')}
                    aria-invalid={tooLong}
                    onChange={(event) => change(index, 'text', event.target.value)}
                  />
                  {tooLong && (
                    <small role="alert">
                      {t('答复最多 32,000 个字符。', 'Limit your answer to 32,000 characters.')}
                    </small>
                  )}
                  <label className="run-option">
                    <input
                      type="radio"
                      name={name}
                      checked={value?.choice === 'skip'}
                      onChange={() => change(index, 'skip')}
                    />
                    {t('跳过此题', 'Skip this question')}
                  </label>
                </>
              )}
            </fieldset>
          );
        })}
      </fieldset>
      {!!state && <p role="status">{messages[state]}</p>}
      <div className="run-actions">
        {complete ? (
          <button onClick={refresh}>{t('刷新会话', 'Refresh chat')}</button>
        ) : review ? (
          <>
            <button disabled={!editable || busy || disabled} onClick={() => move(step)}>
              {t('修改', 'Edit')}
            </button>
            <button
              className="primary"
              disabled={disabled || busy || !answers}
              onClick={() => void submit()}
            >
              {busy
                ? t('正在核对…', 'Checking…')
                : state === 'uncertain'
                  ? t('检查状态', 'Check status')
                  : state === 'pending'
                    ? t('重试相同答复', 'Retry same answers')
                    : t('发送答复', 'Send answers')}
            </button>
          </>
        ) : (
          <>
            {step > 0 && (
              <button disabled={disabled} onClick={() => move(step - 1)}>
                {t('上一题', 'Previous')}
              </button>
            )}
            <button
              className="primary"
              disabled={disabled || (last ? !answers : !answerValue(question, drafts[step]))}
              onClick={() => (last ? move(step, true) : move(step + 1))}
            >
              {last ? t('核对答复', 'Review answers') : t('下一题', 'Next')}
            </button>
          </>
        )}
      </div>
    </section>
  );
}
