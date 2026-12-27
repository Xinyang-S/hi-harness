import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Alert, Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocale } from '../../i18n/locale';
import { makeClientMessageId, useChatCoordinator } from '../../session/chat-coordinator';
import { isAuthError, useConnection } from '../../session/connection-manager';
import { useTheme } from '../../theme/theme';
import { AppBar, Button, FieldInput, IconButton, ListRow, Screen } from '../../ui';
import {
  failureKind,
  getDestinations,
  reviewTask,
  taskDefinition,
  type TaskDestination,
  type TaskDraft,
  type TaskReview,
} from './message-task';

function ChooseGoal({ onSelect }: { onSelect(goal: TaskDestination): void }) {
  const { client } = useChatCoordinator();
  const { session, isNetworkOnline, isOfflineBrowsing, handleAuthInvalidated } = useConnection();
  const { t } = useLocale();
  const {
    theme: { colors },
  } = useTheme();
  const [cursors, setCursors] = useState<string[]>([]);
  const [page, setPage] = useState<Awaited<ReturnType<typeof getDestinations>>>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const online = isNetworkOnline && !isOfflineBrowsing;
  useEffect(() => {
    let current = true;
    setPage(undefined);
    setFailed(false);
    if (!client || !session || !online) return;
    void getDestinations(client, cursors).then(
      (result) => {
        if (current) setPage(result);
      },
      (error) => {
        if (!current) return;
        setFailed(true);
        if (isAuthError(error)) void handleAuthInvalidated(session, error.message);
      },
    );
    return () => {
      current = false;
    };
  }, [client, cursors, attempt, session, online, handleAuthInvalidated]);
  const hint = [styles.hint, { color: colors.inkMuted }];
  return (
    <>
      <Text style={[styles.label, { color: colors.inkStrong }]}>
        {t('messageTask.destination')}
      </Text>
      {!client || !session || !online ? (
        <Text style={hint}>{t('messageTask.offline')}</Text>
      ) : failed ? (
        <Button label={t('common.retry')} onPress={() => setAttempt((a) => a + 1)} />
      ) : !page ? (
        <Text style={hint}>{t('common.loading')}</Text>
      ) : (
        <View>
          {!page.items.length && <Text style={hint}>{t('messageTask.empty')}</Text>}
          {page.items.map((g) => (
            <ListRow
              key={g.goalId}
              icon="target"
              title={g.title}
              subtitle={g.description}
              showChevron
              showDivider
              onPress={() => onSelect(g)}
            />
          ))}
        </View>
      )}
      <View style={styles.row}>
        {cursors.length > 0 && (
          <Button
            variant="outline"
            label={t('messageTask.previous')}
            onPress={() => setCursors(cursors.slice(0, -1))}
          />
        )}
        {page?.next && (
          <Button
            variant="outline"
            label={t('messageTask.next')}
            onPress={() => {
              if (page.next) setCursors([...cursors, page.next]);
            }}
          />
        )}
      </View>
    </>
  );
}

type Receipt = NonNullable<Awaited<ReturnType<TaskReview['submit']>>>;
export function MessageTaskScreen({
  source,
  onClose,
  onView,
}: {
  source: string;
  onClose(): void;
  onView?: (taskId: string) => void;
}) {
  const { t } = useLocale();
  const {
    theme: { colors },
  } = useTheme();
  const { session, appState, isNetworkOnline, isOfflineBrowsing, handleAuthInvalidated } =
    useConnection();
  const { client } = useChatCoordinator();
  const [draft, setDraft] = useState<TaskDraft>({ title: '', description: source, criteria: '' });
  const [goal, setGoal] = useState<TaskDestination | null>(null);
  const [review, setReview] = useState<TaskReview | null>(null);
  const [error, setError] = useState<ReturnType<typeof failureKind> | null>(null);
  const [receipt, setReceipt] = useState<Receipt>();
  const [busy, setBusy] = useState(false);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const current = () => mounted.current && session && appState.isEpochCurrent(session.epoch);
  const online = client && session && isNetworkOnline && !isOfflineBrowsing;
  const assistant =
    session?.agents.find((a) => a.agentId === session.agentId)?.name || session?.agentId;
  const label = [styles.label, { color: colors.inkStrong }];
  const value = [styles.value, { color: colors.ink }];
  const hint = [styles.hint, { color: colors.inkMuted }];
  const input = [
    styles.input,
    { backgroundColor: colors.surfaceSubtle, borderColor: colors.border, color: colors.ink },
  ];

  function close() {
    if (!current() || busy || review?.pending) return;
    if (
      receipt ||
      (!goal && !draft.title && draft.description === source && !draft.criteria && !draft.worker)
    )
      return onClose();
    Alert.alert(
      t('messageTask.close'),
      error === 'unknown' ? t('messageTask.checkFirst') : undefined,
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('common.close'),
          style: 'destructive',
          onPress: () => {
            if (current() && !review?.pending) onClose();
          },
        },
      ],
    );
  }
  function back() {
    if (busy || review?.pending || !current()) return;
    if (receipt || !goal || error === 'unknown') return close();
    if (!review || error === 'conflict') setGoal(null);
    setError(null);
    setReview(null);
  }
  async function submit() {
    if (
      !client ||
      !session ||
      !review ||
      busy ||
      review.pending ||
      !current() ||
      !online ||
      error === 'conflict'
    )
      return;
    setBusy(true);
    try {
      const saved = await review.submit(client);
      if (current() && saved) setReceipt(saved);
    } catch (cause) {
      if (!current()) return;
      if (isAuthError(cause)) void handleAuthInvalidated(session, cause.message);
      setError(error === 'unknown' ? 'unknown' : failureKind(cause));
    } finally {
      if (current()) setBusy(false);
    }
  }
  const title = t(
    receipt ? 'messageTask.saved' : review ? 'messageTask.review' : 'messageTask.new',
  );
  return (
    <Modal visible onRequestClose={back}>
      <Screen
        keyboardAvoiding
        header={
          <AppBar
            title={title}
            subtitle={assistant}
            left={
              goal && !receipt && error !== 'unknown' ? (
                <IconButton
                  icon="chevron-left"
                  accessibilityLabel={t('common.back')}
                  disabled={busy}
                  onPress={back}
                />
              ) : null
            }
            right={
              <IconButton
                icon="close"
                accessibilityLabel={t('common.close')}
                disabled={busy}
                onPress={close}
              />
            }
          />
        }
      >
        <ScrollView
          key={receipt ? 'saved' : review ? 'review' : goal ? 'edit' : 'choose'}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.page}
        >
          {goal && (
            <View style={styles.group}>
              <Text style={hint}>{t('work.relatedGoal')}</Text>
              <Text style={label}>{goal.title}</Text>
              {review && !receipt && (
                <>
                  <Text style={value} selectable>
                    {goal.description}
                  </Text>
                  <Text style={hint} selectable>
                    {goal.goalId}
                  </Text>
                </>
              )}
            </View>
          )}
          {receipt ? (
            <SavedTask
              saved={receipt}
              onView={
                onView
                  ? () => {
                      if (current()) onView(receipt.id);
                    }
                  : undefined
              }
              onClose={close}
            />
          ) : !goal ? (
            <ChooseGoal onSelect={setGoal} />
          ) : review ? (
            <>
              <Text style={[styles.heading, { color: colors.inkStrong }]} selectable>
                {review.input.title}
              </Text>
              <View style={styles.group}>
                <Text style={hint}>{t('work.assignedTo')}</Text>
                <Text style={label}>
                  {t(
                    review.input.worker === 'human' ? 'work.assignedMe' : 'work.assignedAssistant',
                  )}
                </Text>
              </View>
              <Text style={value} selectable>
                {review.input.description}
              </Text>
              {review.input.doneWhen.length > 0 && (
                <View style={styles.group}>
                  <Text style={label}>{t('messageTask.criteria')}</Text>
                  {review.input.doneWhen.map((line, i) => (
                    <Text style={value} key={i} selectable>
                      {i + 1}. {line}
                    </Text>
                  ))}
                </View>
              )}
              <View style={[styles.notice, { backgroundColor: colors.surfaceSubtle }]}>
                <Text style={value}>{t('messageTask.disclosure')}</Text>
              </View>
              {error && (
                <Text accessibilityRole="alert" style={[styles.value, { color: colors.danger }]}>
                  {t(`messageTask.${error}`)}
                </Text>
              )}
              {!online && <Text style={hint}>{t('messageTask.offline')}</Text>}
              {error !== 'conflict' && (
                <Button
                  fullWidth
                  label={t(
                    busy
                      ? 'common.loading'
                      : error === 'unknown'
                        ? 'messageTask.retry'
                        : 'messageTask.create',
                  )}
                  disabled={busy || !online}
                  onPress={() => void submit()}
                />
              )}
              {error !== 'unknown' && (
                <Button
                  variant="outline"
                  label={t(error === 'conflict' ? 'messageTask.change' : 'messageTask.edit')}
                  disabled={busy}
                  onPress={back}
                />
              )}
            </>
          ) : (
            <>
              <View style={styles.group}>
                <Text style={label}>{t('work.assignedTo')}</Text>
                <View style={styles.row}>
                  {(['human', 'agent'] as const).map((worker) => (
                    <Button
                      key={worker}
                      style={styles.half}
                      label={t(worker === 'human' ? 'work.assignedMe' : 'work.assignedAssistant')}
                      leadingIcon={draft.worker === worker ? 'check-circle' : undefined}
                      variant={draft.worker === worker ? 'primary' : 'outline'}
                      onPress={() => setDraft((d) => ({ ...d, worker }))}
                    />
                  ))}
                </View>
              </View>
              <View style={styles.group}>
                <Text style={label}>{t('messageTask.title')}</Text>
                <FieldInput
                  style={input}
                  accessibilityLabel={t('messageTask.title')}
                  value={draft.title}
                  onChangeText={(title) => setDraft((d) => ({ ...d, title }))}
                />
              </View>
              <View style={styles.group}>
                <Text style={label}>{t('messageTask.description')}</Text>
                <Text style={hint}>{t('messageTask.redact')}</Text>
                <FieldInput
                  multiline
                  textAlignVertical="top"
                  style={[input, styles.details]}
                  accessibilityLabel={t('messageTask.description')}
                  value={draft.description}
                  onChangeText={(description) => setDraft((d) => ({ ...d, description }))}
                />
              </View>
              <View style={styles.group}>
                <Text style={label}>{t('messageTask.criteria')}</Text>
                <FieldInput
                  multiline
                  textAlignVertical="top"
                  style={[input, styles.criteria]}
                  accessibilityLabel={t('messageTask.criteria')}
                  placeholder={t('messageTask.criteriaHint')}
                  placeholderTextColor={colors.inkMuted}
                  value={draft.criteria}
                  onChangeText={(criteria) => setDraft((d) => ({ ...d, criteria }))}
                />
              </View>
              <Button
                fullWidth
                disabled={!taskDefinition(goal, draft)}
                label={t('messageTask.review')}
                onPress={() => {
                  if (current()) setReview(reviewTask(goal, draft, makeClientMessageId()));
                }}
              />
            </>
          )}
        </ScrollView>
      </Screen>
    </Modal>
  );
}
function SavedTask({
  saved,
  onView,
  onClose,
}: {
  saved: Receipt;
  onView: (() => void) | undefined;
  onClose: () => void;
}) {
  const { t } = useLocale();
  const {
    theme: { colors },
  } = useTheme();
  return (
    <>
      <Text style={[styles.heading, { color: colors.inkStrong }]}>{saved.title}</Text>
      {saved.checkDelivery && (
        <Text style={[styles.value, { color: colors.inkSecondary }]}>
          {t('messageTask.checkDelivery')}
        </Text>
      )}
      {onView && <Button fullWidth label={t('messageTask.view')} onPress={onView} />}
      <Button variant="outline" label={t('messageTask.return')} onPress={onClose} />
    </>
  );
}
const styles = StyleSheet.create({
  page: { padding: 20, paddingBottom: 36, gap: 18 },
  group: { gap: 7 },
  heading: { fontSize: 22, fontWeight: '600', lineHeight: 28 },
  label: { fontSize: 16, lineHeight: 22, fontWeight: '600' },
  value: { fontSize: 16, lineHeight: 23 },
  hint: { fontSize: 14, lineHeight: 19 },
  notice: { padding: 14, borderRadius: 12 },
  row: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  half: { flex: 1 },
  input: {
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 16,
    lineHeight: 22,
    borderWidth: 1,
    borderRadius: 12,
    minHeight: 48,
  },
  details: { minHeight: 120, maxHeight: 230 },
  criteria: { minHeight: 80 },
});
