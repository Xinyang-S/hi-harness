import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@heroui/react/button';
import { Input } from '@heroui/react/input';
import { t } from '../../i18n/locale.js';
import { desktopStorageScope } from '../../host/account-client.js';
import { Drawer } from '../../ui/components.js';
import { OverlayPresence } from '../../ui/overlay-presence.js';
import { CardChoice } from './cards/card-choice.js';
import {
  appendDictation,
  applyTermMatches,
  dictationMatches,
  duplicateTerm,
  maxTerms,
  saveTerms,
  termLength,
  termSnapshot,
  validTerm,
  type TermSnapshot,
} from './dictation-terms.js';
import './dictation-glossary.css';

type Review = { original: string; text: string } & ReturnType<typeof dictationMatches>;
type Panel = { snapshot: TermSnapshot; review?: Review };

function glossaryKey() {
  const scope = desktopStorageScope();
  return scope && 'hh.dictation-terms.v1.' + scope;
}

export function useDictationGlossary(
  getDraft: () => string,
  onText: (text: string) => void,
  disabled: boolean,
  onError: (error: string) => void,
) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const close = () => setPanel(null);
  function open(original?: string, text?: string) {
    try {
      const key = glossaryKey();
      if (!key) throw Error('missing_scope');
      const snapshot = termSnapshot(localStorage, key);
      if (original === undefined || text === undefined) setPanel({ snapshot });
      else if (snapshot.terms.length) {
        const review = { original, text, ...dictationMatches(text, snapshot.terms) };
        if (review.matches.length) setPanel({ snapshot, review });
      }
    } catch {
      // Optional review must never block keeping the original transcript.
      if (text === undefined) onError(t('desktop.glossary.storage'));
    }
  }
  return {
    open,
    close,
    dialog:
      typeof document === 'undefined'
        ? null
        : createPortal(
            <OverlayPresence>
              {panel && (
                <Drawer
                  placement="center"
                  className="dictation-glossary"
                  title={t(panel.review ? 'desktop.glossary.review' : 'desktop.glossary.title')}
                  onClose={close}
                >
                  {panel.review ? (
                    <ReviewTerms
                      review={panel.review}
                      disabled={disabled}
                      close={close}
                      apply={(next) => {
                        const { snapshot, review } = panel;
                        if (
                          !review ||
                          disabled ||
                          glossaryKey() !== snapshot.key ||
                          localStorage.getItem(snapshot.key) !== snapshot.saved ||
                          getDraft() !== appendDictation(review.original, review.text)
                        )
                          return false;
                        onText(appendDictation(review.original, next));
                        close();
                        return true;
                      }}
                    />
                  ) : (
                    <EditTerms snapshot={panel.snapshot} close={close} />
                  )}
                </Drawer>
              )}
            </OverlayPresence>,
            document.body,
          ),
  };
}

function EditTerms({ snapshot, close }: { snapshot: TermSnapshot; close: () => void }) {
  const [terms, setTerms] = useState(snapshot.terms);
  const [input, setInput] = useState('');
  const [output, setOutput] = useState('');
  const [error, setError] = useState('');
  const heard = input.trim(),
    written = output.trim();
  const duplicate = duplicateTerm(terms, heard);
  const full = terms.length >= maxTerms;
  const ready = validTerm(heard, written) && !duplicate && !full;
  function save() {
    try {
      if (glossaryKey() !== snapshot.key || !saveTerms(localStorage, snapshot, terms))
        setError(t('desktop.glossary.changed'));
      else close();
    } catch {
      setError(t('desktop.glossary.storage'));
    }
  }
  return (
    <>
      <p>{t('desktop.glossary.help')}</p>
      <div className="dictation-entry">
        <label>
          {t('desktop.glossary.heard')}
          <Input
            variant="secondary"
            value={input}
            maxLength={termLength}
            onChange={(e) => setInput(e.target.value)}
          />
        </label>
        <label>
          {t('desktop.glossary.written')}
          <Input
            variant="secondary"
            value={output}
            maxLength={termLength}
            onChange={(e) => setOutput(e.target.value)}
          />
        </label>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          isDisabled={!ready}
          onPress={() => {
            setTerms([...terms, { heard, written }]);
            setInput('');
            setOutput('');
          }}
        >
          {t('desktop.glossary.add')}
        </Button>
      </div>
      {(duplicate || full || (heard && written && !ready)) && (
        <p role="status">
          {t(
            duplicate
              ? 'desktop.glossary.duplicate'
              : full
                ? 'desktop.glossary.full'
                : 'desktop.glossary.invalid',
          )}
        </p>
      )}
      {terms.length > 0 && (
        <ul className="dictation-list">
          {terms.map((term, i) => (
            <li key={term.heard}>
              <span>
                <bdi>{term.heard}</bdi> →{' '}
                <strong>
                  <bdi>{term.written}</bdi>
                </strong>
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-label={t('desktop.glossary.remove') + ' ' + term.heard}
                onPress={() => setTerms(terms.filter((_, index) => i !== index))}
              >
                {t('desktop.glossary.remove')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="dictation-actions">
        <span>
          {terms.length} / {maxTerms}
        </span>
        <Button type="button" size="sm" variant="secondary" onPress={close}>
          {t('desktop.glossary.cancel')}
        </Button>
        <Button
          type="button"
          size="sm"
          isDisabled={!!(heard || written) || terms === snapshot.terms}
          onPress={save}
        >
          {t('desktop.glossary.save')}
        </Button>
      </div>
    </>
  );
}

function ReviewTerms({
  review,
  apply,
  close,
  disabled,
}: {
  review: Review;
  apply: (text: string) => boolean;
  close: () => void;
  disabled: boolean;
}) {
  const { text, matches, limited } = review;
  const [selected, setSelected] = useState(new Set<number>());
  const [error, setError] = useState('');
  const preview = applyTermMatches(text, matches, selected);
  function confirm() {
    try {
      if (!apply(preview)) setError(t('desktop.glossary.stale'));
    } catch {
      setError(t('desktop.glossary.storage'));
    }
  }
  return (
    <>
      <p>
        {t('desktop.glossary.instructions')} {limited && t('desktop.glossary.limited')}
      </p>
      <ul className="dictation-list">
        {matches.map(({ start, end, term }) => (
          <li key={start}>
            <CardChoice
              label={text.slice(start, end) + ' → ' + term.written}
              selected={selected.has(start)}
              onChange={(enabled) => {
                const next = new Set(selected);
                if (enabled) next.add(start);
                else next.delete(start);
                setSelected(next);
              }}
            />
            <small dir="auto">
              {start > 20 && '…'}
              {text.slice(Math.max(0, start - 20), start)}
              <strong>{text.slice(start, end)}</strong>
              {text.slice(end, end + 20)}
              {text.length > end + 20 && '…'}
            </small>
          </li>
        ))}
      </ul>
      <strong>{t('desktop.glossary.preview')}</strong>
      <div className="dictation-preview" dir="auto" tabIndex={0}>
        {preview}
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="dictation-actions">
        <Button type="button" size="sm" variant="secondary" onPress={close}>
          {t('desktop.glossary.keep')}
        </Button>
        <Button
          type="button"
          size="sm"
          isDisabled={disabled || !selected.size || !!error}
          onPress={confirm}
        >
          {t('desktop.glossary.apply')} ({selected.size})
        </Button>
      </div>
    </>
  );
}
