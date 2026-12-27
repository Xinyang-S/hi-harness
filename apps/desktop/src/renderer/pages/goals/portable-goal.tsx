import { Checkbox } from '@heroui/react/checkbox';
import { Input } from '@heroui/react/input';
import { Label } from '@heroui/react/label';
import { TextArea } from '@heroui/react/textarea';
import type { FollowGoalInput } from '@hi-harness/contracts';
import { useState, useLayoutEffect, useRef } from 'react';
import { desktopIdentity } from '../../host/account-client.js';
import { desktopBridge } from '../../host/desktop-bridge.js';
import { t } from '../../i18n/locale.js';
import { FeedbackToast } from '../../ui/result-toast.js';
import {
  fillGoalTemplate,
  readGoalTemplate,
  templateTextLimit,
  writeGoalTemplate,
} from './goal-template-text.js';
import './portable-goal.css';

function label(index: number) {
  return index === 0
    ? t('desktop.goal.name')
    : index === 1
      ? t('desktop.goal.description')
      : t('desktop.goal.ruleNumber', { number: index - 1 });
}

function contents(goal: FollowGoalInput) {
  return [goal.title, goal.description, ...goal.rules];
}

function Preview({ goal }: { goal: FollowGoalInput }) {
  return (
    <div className="portable-goal-preview">
      {contents(goal).map((text, index) => (
        <div key={index}>
          <strong>{label(index)}</strong>
          <p>{text}</p>
        </div>
      ))}
    </div>
  );
}

export function ExportGoalTemplate({ goal, back }: { goal: FollowGoalInput; back(): void }) {
  const [fields, setFields] = useState(() =>
    contents(goal).map((text) => ({ text, included: false })),
  );
  const [review, setReview] = useState(false);
  const [status, setStatus] = useState<'ready' | 'copying' | 'copied' | 'error'>('ready');
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    heading.current?.focus();
  }, [review]);
  const [title, description, ...rules] = fields;
  const selected = title?.included && description?.included;
  const text = selected
    ? writeGoalTemplate({
        title: title.text,
        description: description.text,
        rules: rules.filter((row) => row.included).map((row) => row.text),
      })
    : undefined;

  async function copy() {
    if (!review || !text || status === 'copying') return;
    setStatus('copying');
    try {
      const bridge = desktopBridge();
      if (bridge)
        await bridge.postMessage({ method: 'copyText', text, identity: desktopIdentity() });
      else await navigator.clipboard.writeText(text);
      setStatus('copied');
    } catch {
      setStatus('error');
    }
  }
  return (
    <section className="goal-create-form portable-goal">
      <div className="goal-edit-fields" key={String(review)}>
        <h3 ref={heading} tabIndex={-1}>
          {t(review ? 'desktop.portable.review' : 'desktop.portable.share')}
        </h3>
        <p>{t('desktop.portable.privacy')}</p>
        {review ? (
          <>
            <TextArea
              variant="secondary"
              fullWidth
              readOnly
              rows={9}
              value={text}
              aria-label={t('desktop.portable.text')}
            />
            {status === 'error' && (
              <FeedbackToast placement="top" tone="danger">
                {t('desktop.decisionRequest.copyFailed')}
              </FeedbackToast>
            )}
            {status === 'copied' && (
              <FeedbackToast placement="top">{t('desktop.portable.copied')}</FeedbackToast>
            )}
          </>
        ) : (
          <>
            <p>{t('desktop.portable.select')}</p>
            {fields.map(({ included, text }, index) => {
              const update = (next: { included: boolean; text: string }) =>
                setFields((rows) => rows.map((row, i) => (i === index ? next : row)));
              return (
                <div key={index} className="portable-goal-row">
                  <Checkbox
                    isSelected={included}
                    onChange={(checked) => update({ included: checked, text })}
                  >
                    <Checkbox.Content className="portable-goal-check">
                      <Checkbox.Control>
                        <Checkbox.Indicator />
                      </Checkbox.Control>
                      <Label>{label(index)}</Label>
                    </Checkbox.Content>
                  </Checkbox>
                  {included ? (
                    <TextArea
                      variant="secondary"
                      fullWidth
                      rows={index === 0 ? 1 : 3}
                      aria-label={label(index)}
                      spellCheck={false}
                      value={text}
                      onChange={(event) => update({ included, text: event.target.value })}
                    />
                  ) : (
                    <p>{text}</p>
                  )}
                </div>
              );
            })}
            {selected && !text && <p role="alert">{t('desktop.portable.limits')}</p>}
          </>
        )}
      </div>
      <footer>
        <button
          type="button"
          className="pill"
          disabled={status === 'copying'}
          onClick={() => {
            if (!review) return back();
            setReview(false);
            setStatus('ready');
          }}
        >
          {t('desktop.portable.back')}
        </button>
        <button
          type="button"
          className="pill primary"
          disabled={!text || status === 'copying'}
          onClick={() => (review ? void copy() : setReview(true))}
        >
          {t(review ? 'desktop.portable.copy' : 'desktop.portable.review')}
        </button>
      </footer>
    </section>
  );
}

export function ImportGoalTemplate({
  apply,
  back,
}: {
  apply(goal: FollowGoalInput): void;
  back(): void;
}) {
  const [text, setText] = useState('');
  const [tooLong, setTooLong] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [values, setValues] = useState(new Map<string, string>());
  const template = readGoalTemplate(text);
  const filled = template && fillGoalTemplate(template, values);
  const complete = template?.keys.every((key) => values.get(key)?.trim());
  const paste = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    paste.current?.focus();
  }, []);
  return (
    <section className="goal-create-form portable-goal">
      <div className="goal-edit-fields">
        <label>
          {t('desktop.portable.paste')}
          <TextArea
            ref={paste}
            variant="secondary"
            fullWidth
            rows={4}
            value={text}
            spellCheck={false}
            onChange={(event) => {
              const value = event.target.value;
              setValues(new Map());
              setConfirmed(false);
              setTooLong(value.length > templateTextLimit);
              setText(value.length > templateTextLimit ? '' : value);
            }}
          />
        </label>
        <p>{t('desktop.portable.trust')}</p>
        {(tooLong || (!!text && !template)) && <p role="alert">{t('desktop.portable.invalid')}</p>}
        {template?.keys.map((key) => (
          <label key={key}>
            {key}
            <Input
              variant="secondary"
              fullWidth
              autoComplete="off"
              spellCheck={false}
              value={values.get(key) ?? ''}
              onChange={(event) => {
                setValues(new Map(values).set(key, event.target.value));
                setConfirmed(false);
              }}
            />
          </label>
        ))}
        {complete && !filled && <p role="alert">{t('desktop.portable.limits')}</p>}
        {template && (
          <>
            <h3>{t(filled ? 'desktop.portable.filled' : 'desktop.portable.unfilled')}</h3>
            <Preview goal={filled ?? template.draft} />
            {filled && (
              <Checkbox isSelected={confirmed} onChange={setConfirmed}>
                <Checkbox.Content className="portable-goal-check">
                  <Checkbox.Control>
                    <Checkbox.Indicator />
                  </Checkbox.Control>
                  <Label>{t('desktop.portable.confirmed')}</Label>
                </Checkbox.Content>
              </Checkbox>
            )}
          </>
        )}
      </div>
      <footer>
        <button type="button" className="pill" onClick={back}>
          {t('desktop.portable.back')}
        </button>
        <button
          type="button"
          className="pill primary"
          disabled={!filled || !confirmed}
          onClick={() => filled && confirmed && apply(filled)}
        >
          {t('desktop.portable.apply')}
        </button>
      </footer>
    </section>
  );
}
