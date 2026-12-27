import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ReplyStyleSchema, type ReplyStyle, type ReplyStyleChange } from '@hi-harness/contracts';
import { useLocale } from '../../i18n/locale';
import { useChatCoordinator } from '../../session/chat-coordinator';
import { isAuthError, useConnection } from '../../session/connection-manager';
import { useTheme } from '../../theme/theme';
import { AppBottomSheet, Button, ListRow } from '../../ui';
import {
  saveStyle,
  styleChange,
  styleFields,
  styleOptions,
  styleValue,
  type StyleField,
  type StyleValue,
} from './reply-style';

export function ReplyStyleSetting({ assistantName }: { assistantName: string }) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  return (
    <>
      <ListRow
        title={t('replyStyle.title')}
        subtitle={t('replyStyle.scope', { assistant: assistantName })}
        icon="chat"
        showChevron
        onPress={() => setOpen(true)}
      />
      {open ? (
        <ReplyStyleSheet assistantName={assistantName} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}

function ReplyStyleSheet({ assistantName, onClose }: { assistantName: string; onClose(): void }) {
  const { t } = useLocale();
  const {
    theme: { colors, typography },
  } = useTheme();
  const { session, appState, isOfflineBrowsing, isNetworkOnline, handleAuthInvalidated } =
    useConnection();
  const { client } = useChatCoordinator();
  const [current, setCurrent] = useState<ReplyStyle>();
  const [choice, setChoice] = useState<ReplyStyleChange>();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<'load' | 'save' | 'conflict'>();
  const [saving, setSaving] = useState(false);
  const writing = useRef<symbol | null>(null);
  const visible = useRef(true);
  const offline = !session || !client || isOfflineBrowsing || !isNetworkOnline;
  useLayoutEffect(() => {
    setSaving(false);
    return () => {
      writing.current = null;
    };
  }, [client, offline, session?.epoch]);
  useEffect(() => {
    if (!client || !session || offline) return;
    let active = true;
    const live = () => active && visible.current && appState.isEpochCurrent(session.epoch);
    setCurrent(undefined);
    setError(undefined);
    setChoice(undefined);
    void client
      .replyStyle()
      .then((style) => ReplyStyleSchema.parse(style))
      .then(
        (style) => {
          if (live()) setCurrent(style);
        },
        (reason) => {
          if (!live()) return;
          if (isAuthError(reason)) void handleAuthInvalidated(session, reason.message);
          else setError('load');
        },
      );
    return () => {
      active = false;
    };
  }, [appState, attempt, client, handleAuthInvalidated, offline, session]);

  function label(field: StyleField, value: StyleValue) {
    const setting = styleChange(field, value);
    if (setting.key === 'voice') return t(`replyStyle.voice.${setting.value}`);
    return t(`replyStyle.level.${setting.value ?? 'default'}`);
  }
  function example(option: ReplyStyleChange, style: ReplyStyle) {
    if (option.key === 'voice') return t(`replyStyle.sample.${option.value}`);
    if (!option.value) return t(`replyStyle.sample.${style.voice ?? 'default'}`);
    if (option.key === 'visual') return t('replyStyle.sample.minimal');
    if (option.key === 'emoji') return t(`replyStyle.sample.emoji.${option.value}`);
    return t(`replyStyle.sample.${option.key}.${option.value}`);
  }
  const back = () => {
    setChoice(undefined);
    setError(undefined);
  };
  async function save() {
    if (offline || !session || !client || !current || !choice || writing.current) return;
    const request = Symbol();
    writing.current = request;
    setSaving(true);
    setError(undefined);
    const active = () =>
      writing.current === request && visible.current && appState.isEpochCurrent(session.epoch);
    try {
      const result = await saveStyle(client, current, choice, active);
      if (!result || !active()) return;
      setCurrent(result.style);
      setChoice(undefined);
      if (result.conflict) setError('conflict');
    } catch (reason) {
      if (!active()) return;
      if (isAuthError(reason)) void handleAuthInvalidated(session, reason.message);
      else setError('save');
    } finally {
      if (active()) {
        writing.current = null;
        setSaving(false);
      }
    }
  }
  const muted = [typography.subtext, { color: colors.inkSecondary }];
  return (
    <AppBottomSheet
      visible
      title={choice ? t(`replyStyle.field.${choice.key}`) : t('replyStyle.title')}
      onClose={onClose}
      onClosing={() => {
        visible.current = false;
      }}
      onBack={choice && !saving ? back : undefined}
    >
      <View style={styles.content}>
        <Text style={muted}>{t('replyStyle.scope', { assistant: assistantName })}</Text>
        {offline ? (
          <Text style={muted}>{t('replyStyle.offline')}</Text>
        ) : (
          <>
            {error ? (
              <Text
                accessibilityRole="alert"
                style={[typography.subtext, { color: colors.danger }]}
              >
                {t(
                  error === 'save'
                    ? 'common.saveFailed'
                    : error === 'load'
                      ? 'common.loadError'
                      : 'replyStyle.conflict',
                )}
              </Text>
            ) : null}
            {!current ? (
              error === 'load' ? (
                <Button
                  variant="outline"
                  label={t('common.retry')}
                  onPress={() => setAttempt(attempt + 1)}
                />
              ) : (
                <Text style={muted}>{t('common.loading')}</Text>
              )
            ) : choice ? (
              <>
                <View style={[styles.example, { backgroundColor: colors.surfaceSubtle }]}>
                  <Text style={muted}>{t('replyStyle.example')}</Text>
                  <Text style={[typography.body, { color: colors.ink }]}>
                    {example(choice, current)}
                  </Text>
                </View>
                <Text style={muted}>{t(`replyStyle.hint.${choice.key}`)}</Text>
                <View>
                  {styleOptions(choice.key).map((value) => (
                    <ListRow
                      key={value}
                      title={label(choice.key, value)}
                      selected={value === (choice.value ?? 'default')}
                      onPress={
                        saving
                          ? undefined
                          : () => {
                              setChoice(styleChange(choice.key, value));
                              setError(undefined);
                            }
                      }
                    />
                  ))}
                </View>
                <Button
                  label={t(saving ? 'common.loading' : 'common.save')}
                  disabled={
                    saving || styleValue(current, choice.key) === (choice.value ?? 'default')
                  }
                  onPress={() => void save()}
                />
              </>
            ) : (
              <View>
                {styleFields.map((field) => (
                  <ListRow
                    key={field}
                    title={t(`replyStyle.field.${field}`)}
                    trailingText={label(field, styleValue(current, field))}
                    showChevron
                    showDivider={field !== 'headings'}
                    onPress={() => {
                      setError(undefined);
                      setChoice(styleChange(field, styleValue(current, field)));
                    }}
                  />
                ))}
              </View>
            )}
          </>
        )}
      </View>
    </AppBottomSheet>
  );
}

const styles = StyleSheet.create({
  content: { gap: 12 },
  example: { gap: 6, padding: 14, borderRadius: 12 },
});
