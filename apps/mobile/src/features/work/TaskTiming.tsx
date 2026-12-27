import { useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { hostTimezone, type Task } from '@hi-harness/contracts';
import { useLocale, type MobileMessageKey } from '../../i18n/locale';
import { isAuthError, useConnection } from '../../session/connection-manager';
import { useChatCoordinator } from '../../session/chat-coordinator';
import { useTheme } from '../../theme/theme';
import { AppBottomSheet, Button, FieldInput } from '../../ui';
import { saveTaskTiming, taskClock, timeFields } from './task-timing';

function start(task: Task) {
  const clock = taskClock(hostTimezone());
  return { base: task, clock, draft: clock.draft(task), review: false };
}

/** Mounted for one assistant and task. Closing the sheet never retries a pending write. */
export function TaskTiming({
  task,
  disabled,
  onTask,
}: {
  task: Task;
  disabled: boolean;
  onTask(updated: Task): void;
}) {
  const { t } = useLocale();
  const {
    theme: { colors, typography },
  } = useTheme();
  const { session, appState, isOfflineBrowsing, isNetworkOnline, handleAuthInvalidated } =
    useConnection();
  const { client } = useChatCoordinator();
  const [editor, setEditor] = useState<ReturnType<typeof start>>();
  const [conflict, setConflict] = useState<Task>();
  const [notice, setNotice] = useState<MobileMessageKey>();
  const [saving, setSaving] = useState(false);
  const writing = useRef(false);
  const mounted = useRef(true);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const offline = !client || !session || isOfflineBrowsing || !isNetworkOnline;
  const change = editor?.clock.review(editor.base, editor.draft);
  const invalid = change && 'invalid' in change ? change.invalid : undefined;
  const plan = change && 'patch' in change ? change : undefined;
  const muted = [typography.subtext, { color: colors.inkSecondary }];
  const label = [typography.bodyStrong, { color: colors.inkStrong }];
  const warning = [typography.subtext, { color: colors.danger }];
  const name = (field: (typeof timeFields)[number]) =>
    t(field === 'checkAt' ? 'timing.check' : 'work.due');
  const show = (iso: string | null) =>
    iso && editor ? editor.clock.display(iso) : t('timing.unset');

  async function save() {
    if (
      !client ||
      !session ||
      offline ||
      disabled ||
      !editor?.review ||
      !plan ||
      conflict ||
      writing.current
    )
      return;
    const current = () => mounted.current && appState.isEpochCurrent(session.epoch);
    if (!current()) return;
    writing.current = true;
    setSaving(true);
    setNotice(undefined);
    try {
      const result = await saveTaskTiming(client, editor.base, plan, current, isAuthError);
      if (!current() || result.kind === 'inactive') return;
      if (result.kind === 'conflict') {
        setConflict(result.task);
        setNotice('timing.changed');
        return;
      }
      onTask(result.task);
      setNotice(
        result.kind === 'observed'
          ? 'timing.observed'
          : result.warning
            ? 'timing.warning'
            : 'timing.saved',
      );
      setEditor(undefined);
    } catch (error) {
      if (!current()) return;
      if (isAuthError(error)) void handleAuthInvalidated(session, error.message);
      else setNotice('timing.failed');
    } finally {
      writing.current = false;
      if (current()) setSaving(false);
    }
  }

  const reload = () => {
    if (!conflict) return;
    onTask(conflict);
    setEditor(start(conflict));
    setConflict(undefined);
    setNotice(undefined);
  };
  const alert = notice ? (
    <Text accessibilityRole="alert" style={muted}>
      {t(notice)}
    </Text>
  ) : null;
  return (
    <View style={styles.group}>
      <Button
        label={t(saving ? 'common.loading' : 'timing.edit')}
        variant="outline"
        leadingIcon="calendar"
        disabled={saving || disabled || offline}
        onPress={() => {
          if (conflict) reload();
          else {
            setEditor(start(task));
            setNotice(undefined);
          }
        }}
      />
      {!editor && (offline ? <Text style={muted}>{t('timing.offline')}</Text> : alert)}
      {editor ? (
        <AppBottomSheet
          visible
          title={t(editor.review ? 'timing.review' : 'timing.edit')}
          onClose={() => setEditor(undefined)}
          onBack={
            editor.review && !saving && !conflict
              ? () => setEditor({ ...editor, review: false })
              : undefined
          }
        >
          <View style={styles.form}>
            <Text numberOfLines={2} style={label}>
              {editor.base.title}
            </Text>
            <Text style={muted}>{t('timing.zone', { timezone: editor.clock.timezone })}</Text>
            {timeFields.map((field) => {
              const update = (value: string | undefined) => {
                if (value === undefined) {
                  setNotice('timing.repeated');
                  return;
                }
                setNotice(undefined);
                setEditor({ ...editor, draft: { ...editor.draft, [field]: value } });
              };
              const changed = plan && field in plan.patch;
              return (
                <View key={field} style={styles.group}>
                  <Text style={label}>{name(field)}</Text>
                  {editor.review && plan ? (
                    <>
                      <Text style={muted}>{show(editor.base[field])}</Text>
                      {changed ? (
                        <Text style={label}>{'→ ' + show(plan.result[field])}</Text>
                      ) : null}
                    </>
                  ) : (
                    <>
                      <Text style={muted}>
                        {t(field === 'checkAt' ? 'timing.checkHint' : 'timing.dueHint')}
                      </Text>
                      <FieldInput
                        value={editor.draft[field]}
                        onChangeText={update}
                        accessibilityLabel={name(field)}
                        placeholder="YYYY-MM-DD HH:mm"
                        placeholderTextColor={colors.inkMuted}
                        autoCapitalize="none"
                        autoCorrect={false}
                        style={[
                          typography.body,
                          styles.field,
                          { color: colors.ink, backgroundColor: colors.inputBackground },
                        ]}
                      />
                      <View style={styles.actions}>
                        <Button
                          size="pill-sm"
                          variant="outline"
                          label={t('timing.hour')}
                          onPress={() => update(editor.clock.shortcut('hour', new Date()))}
                        />
                        <Button
                          size="pill-sm"
                          variant="outline"
                          label={t('timing.tomorrow')}
                          onPress={() => update(editor.clock.shortcut('tomorrow', new Date()))}
                        />
                        <Button
                          size="pill-sm"
                          variant="ghost"
                          label={t('timing.clear')}
                          disabled={!editor.draft[field]}
                          onPress={() => update('')}
                        />
                      </View>
                    </>
                  )}
                </View>
              );
            })}
            {offline ? <Text style={warning}>{t('timing.offline')}</Text> : null}
            {invalid ? (
              <Text style={warning}>{t('timing.invalid', { field: name(invalid) })}</Text>
            ) : null}
            {plan?.checkAfterDue ? <Text style={warning}>{t('timing.order')}</Text> : null}
            {alert}
            {conflict ? (
              <>
                <Text style={label}>{conflict.title}</Text>
                {timeFields.map((field) => (
                  <Text key={field} style={muted}>
                    {name(field) + ' · ' + show(conflict[field])}
                  </Text>
                ))}
                <Button label={t('timing.reload')} onPress={reload} />
              </>
            ) : editor.review ? (
              <Button
                label={t(saving ? 'common.loading' : 'common.save')}
                onPress={() => void save()}
                disabled={offline || disabled || saving || !plan}
              />
            ) : (
              <Button
                label={t('timing.review')}
                disabled={!plan || !Object.keys(plan.patch).length || offline}
                onPress={() => setEditor({ ...editor, review: true })}
              />
            )}
          </View>
        </AppBottomSheet>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: 7 },
  form: { gap: 15 },
  field: { height: 44, paddingHorizontal: 12, borderRadius: 10 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
});
