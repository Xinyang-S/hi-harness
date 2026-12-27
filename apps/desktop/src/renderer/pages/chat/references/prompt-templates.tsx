import { useState, useEffect } from 'react';
import { Button } from '@heroui/react/button';
import { Input } from '@heroui/react/input';
import { TextArea } from '@heroui/react/textarea';
import {
  fillPrompt,
  promptFields,
  PromptTemplateContentSchema,
  promptTemplateLimits,
  type PromptTemplate,
  type PromptTemplateChange,
  type PromptTemplateList,
} from '@hi-harness/contracts';
import { desktopIdentity } from '../../../host/account-client.js';
import { client } from '../../../host/chat-client.js';
import { t } from '../../../i18n/locale.js';
import { Drawer } from '../../../ui/components.js';
import { FeedbackToast } from '../../../ui/result-toast.js';
import { LoadingLabel } from '../../../ui/loading.js';
import { UiSearchField } from '../../../ui/ui-search-field.js';
import './prompt-templates.css';

type Props = {
  unavailable: boolean;
  remaining: number;
  onClose(): void;
  onInsert(text: string): boolean;
};

export function PromptTemplates({ unavailable, remaining, onClose, onInsert }: Props) {
  const [identity] = useState(desktopIdentity);
  const [list, setList] = useState<PromptTemplateList>();
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState<PromptTemplate>();
  const [editor, setEditor] = useState<{ name: string; text: string }>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<'failed' | 'conflict'>();
  const [discard, setDiscard] = useState<'back' | 'close' | 'reload'>();
  const [remove, setRemove] = useState(false);
  const [values, setValues] = useState(new Map<string, string>());
  const [changed, setChanged] = useState(false);
  useEffect(() => {
    window.addEventListener('hh-identity-changed', onClose);
    return () => window.removeEventListener('hh-identity-changed', onClose);
  }, [onClose]);
  useEffect(() => {
    let active = true;
    setFailed(false);
    void client.promptTemplates().then(
      (data) => {
        if (active && identity === desktopIdentity()) setList(data);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [attempt, identity]);

  function leave(action: 'back' | 'close' | 'reload', confirmed = false) {
    if (saving) return;
    if (
      !confirmed &&
      editor &&
      (editor.name !== (chosen?.name ?? '') || editor.text !== (chosen?.text ?? ''))
    ) {
      setDiscard(action);
      return;
    }
    setDiscard(undefined);
    setRemove(false);
    setError(undefined);
    if (action === 'close') {
      onClose();
      return;
    }
    if (action === 'reload') {
      setList(undefined);
      setAttempt(attempt + 1);
    }
    if (!editor || action === 'reload') {
      setChosen(undefined);
      setValues(new Map());
    }
    setEditor(undefined);
  }
  async function save(command: PromptTemplateChange) {
    if (saving || identity !== desktopIdentity()) return;
    setSaving(true);
    setError(undefined);
    try {
      const next = await client.promptTemplates(command);
      if (identity !== desktopIdentity()) return;
      setList(next);
      setEditor(undefined);
      setChosen(
        command.action === 'remove'
          ? undefined
          : command.action === 'create'
            ? next.items[0]
            : next.items.find((item) => item.id === command.id),
      );
      setValues(new Map());
      setSearch('');
    } catch (cause) {
      const conflict =
        cause instanceof Error &&
        (cause.message === 'conflict' || ('code' in cause && cause.code === 'conflict'));
      setError(conflict ? 'conflict' : 'failed');
    } finally {
      setRemove(false);
      setSaving(false);
    }
  }
  const fields = chosen ? promptFields(chosen.text) : [];
  const preview = chosen ? fillPrompt(chosen.text, values) : undefined;
  const problem =
    unavailable || changed
      ? t('desktop.templates.changed')
      : preview === undefined
        ? t('desktop.templates.missing')
        : /[\u0000\ufffc]/u.test(preview)
          ? t('desktop.templates.plain')
          : preview.length > remaining
            ? t('desktop.templates.long')
            : '';
  const filtered =
    list?.items.filter((item) =>
      (item.name + ' ' + item.text).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
    ) ?? [];
  const valid = PromptTemplateContentSchema.safeParse(editor);
  return (
    <Drawer
      title={
        editor
          ? chosen
            ? t('desktop.templates.edit')
            : t('desktop.templates.new')
          : (chosen?.name ?? t('desktop.templates.title'))
      }
      className="prd-dialog prompt-templates"
      focusTitleOnOpen
      {...(editor || chosen
        ? {
            onBack: () => leave('back'),
            backLabel: editor ? t('desktop.templates.cancel') : t('desktop.templates.back'),
          }
        : {})}
      onClose={() => leave('close')}
    >
      <div className="prompt-templates-content">
        {!list ? (
          failed ? (
            <>
              <p role="alert">{t('desktop.templates.loadFailed')}</p>
              <Button variant="secondary" onPress={() => setAttempt(attempt + 1)}>
                {t('settings.connections.retry')}
              </Button>
            </>
          ) : (
            <LoadingLabel>{t('settings.memory.loading')}</LoadingLabel>
          )
        ) : editor ? (
          <>
            <label>
              {t('desktop.templates.name')}
              <Input
                value={editor.name}
                readOnly={saving}
                maxLength={promptTemplateLimits.name}
                onChange={(event) => setEditor({ ...editor, name: event.target.value })}
              />
            </label>
            <label>
              {t('desktop.templates.body')}
              <TextArea
                value={editor.text}
                readOnly={saving}
                maxLength={promptTemplateLimits.text}
                rows={6}
                placeholder={t('desktop.templates.example')}
                onChange={(event) => setEditor({ ...editor, text: event.target.value })}
              />
            </label>
            <p>{t('desktop.templates.fields')}</p>
            <p>{t('desktop.templates.scope')}</p>
            {editor.text && editor.name && !valid.success && (
              <p role="alert">{t('desktop.templates.limit')}</p>
            )}
            <div className="prompt-templates-actions">
              <Button variant="secondary" isDisabled={saving} onPress={() => leave('back')}>
                {t('desktop.templates.cancel')}
              </Button>
              <Button
                isDisabled={!valid.success || saving || !!error}
                onPress={() => {
                  if (!valid.success) return;
                  void save(
                    chosen
                      ? {
                          action: 'edit',
                          expectedRevision: list.revision,
                          id: chosen.id,
                          template: valid.data,
                        }
                      : { action: 'create', expectedRevision: list.revision, template: valid.data },
                  );
                }}
              >
                {t('desktop.templates.save')}
              </Button>
            </div>
          </>
        ) : chosen ? (
          <>
            {fields.map((field) => (
              <label key={field}>
                {field}
                <Input
                  maxLength={500}
                  value={values.get(field) ?? ''}
                  onChange={(event) => setValues(new Map(values).set(field, event.target.value))}
                />
              </label>
            ))}
            <strong>{t('desktop.templates.preview')}</strong>
            <pre>{!problem && preview ? preview : chosen.text}</pre>
            {problem && <p role="status">{problem}</p>}
            <div className="prompt-templates-actions">
              <Button variant="ghost" isDisabled={saving} onPress={() => setRemove(true)}>
                {t('desktop.templates.remove')}
              </Button>
              <Button
                variant="secondary"
                isDisabled={saving}
                onPress={() => setEditor({ name: chosen.name, text: chosen.text })}
              >
                {t('desktop.templates.edit')}
              </Button>
              <Button
                isDisabled={saving || !!problem || !!error}
                onPress={() => {
                  if (preview && !problem && !onInsert(preview)) setChanged(true);
                }}
              >
                {t('desktop.templates.insert')}
              </Button>
            </div>
          </>
        ) : (
          <>
            {!!list.items.length && (
              <UiSearchField
                value={search}
                onChange={setSearch}
                placeholder={t('desktop.templates.search')}
                ariaLabel={t('desktop.templates.search')}
              />
            )}
            {!filtered.length && (
              <p>
                {list.items.length ? t('desktop.templates.none') : t('desktop.templates.empty')}
              </p>
            )}
            <div className="prompt-templates-list">
              {filtered.map((item) => (
                <button type="button" key={item.id} onClick={() => setChosen(item)}>
                  <strong>{item.name}</strong>
                  <span>{item.text}</span>
                </button>
              ))}
            </div>
            {list.items.length >= promptTemplateLimits.count && (
              <p>{t('desktop.templates.full')}</p>
            )}
            <div className="prompt-templates-actions">
              <Button
                isDisabled={list.items.length >= promptTemplateLimits.count}
                onPress={() => setEditor({ name: '', text: '' })}
              >
                {t('desktop.templates.new')}
              </Button>
            </div>
          </>
        )}
        {error && (
          <>
            <FeedbackToast tone="danger">{t(`desktop.templates.${error}`)}</FeedbackToast>
            <Button variant="secondary" onPress={() => leave('reload')}>
              {t('desktop.templates.reload')}
            </Button>
          </>
        )}
      </div>
      {discard && (
        <Drawer
          title={t('desktop.templates.discard')}
          className="prd-dialog"
          focusTitleOnOpen
          onClose={() => setDiscard(undefined)}
        >
          <div className="prompt-templates-actions">
            <Button variant="secondary" onPress={() => setDiscard(undefined)}>
              {t('desktop.templates.cancel')}
            </Button>
            <Button variant="danger" onPress={() => leave(discard, true)}>
              {t('desktop.templates.yes')}
            </Button>
          </div>
        </Drawer>
      )}
      {remove && chosen && list && (
        <Drawer
          title={t('desktop.templates.removeConfirm', { name: chosen.name })}
          className="prd-dialog"
          focusTitleOnOpen
          onClose={() => {
            if (!saving) setRemove(false);
          }}
        >
          <div className="prompt-templates-actions">
            <Button variant="secondary" isDisabled={saving} onPress={() => setRemove(false)}>
              {t('desktop.templates.cancel')}
            </Button>
            <Button
              variant="danger"
              isDisabled={saving}
              onPress={() =>
                void save({ action: 'remove', id: chosen.id, expectedRevision: list.revision })
              }
            >
              {t('desktop.templates.remove')}
            </Button>
          </div>
        </Drawer>
      )}
    </Drawer>
  );
}
