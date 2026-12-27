import { useLayoutEffect, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { goalTitleLimit } from '@hi-harness/contracts/goal';
import { useLocale } from '../../i18n/locale';
import { makeClientMessageId, useChatCoordinator } from '../../session/chat-coordinator';
import { isAuthError, useConnection } from '../../session/connection-manager';
import { useTheme } from '../../theme/theme';
import { AppBar, Button, FieldInput, IconButton, Screen } from '../../ui';
import { useDetailBack } from '../../ui/NavigationPage';
import {
  creationError,
  goalDefinition,
  reviewGoal,
  type CreationError,
  type GoalDraft,
} from './create-goal';

export function NewGoalScreen({
  onCancel,
  onCreated,
}: {
  onCancel(): void;
  onCreated(goalId: string): void;
}) {
  const { t } = useLocale();
  const {
    theme: { colors },
  } = useTheme();
  const { session, appState, isNetworkOnline, isOfflineBrowsing, handleAuthInvalidated } =
    useConnection();
  const { client } = useChatCoordinator();
  const [draft, setDraft] = useState<GoalDraft>({ title: '', description: '', rules: '' });
  const [review, setReview] = useState<ReturnType<typeof reviewGoal> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<CreationError | null>(null);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const definition = goalDefinition(draft);
  const online = session && client && isNetworkOnline && !isOfflineBrowsing;
  const current = () => mounted.current && session && appState.isEpochCurrent(session.epoch);
  const assistant =
    session?.agents.find((agent) => agent.agentId === session.agentId)?.name || session?.agentId;
  const locked = error === 'uncertain' || error === 'conflict';

  function back() {
    if (busy || review?.busy || !current()) return;
    if (review && !locked) {
      setReview(null);
      setError(null);
    } else if (locked || Object.values(draft).some((value) => value.trim())) {
      Alert.alert(
        t(locked ? 'work.leaveGoal' : 'work.discardGoal'),
        locked ? t('work.checkBeforeCreating') : undefined,
        [
          { text: t('common.cancel'), style: 'cancel' },
          {
            text: t(locked ? 'common.close' : 'work.discard'),
            style: 'destructive',
            onPress: () => {
              if (current() && !review?.busy) onCancel();
            },
          },
        ],
      );
    } else onCancel();
  }
  useDetailBack(back);

  async function submit() {
    if (
      !review ||
      !session ||
      !client ||
      !online ||
      busy ||
      review.busy ||
      error === 'conflict' ||
      !current()
    )
      return;
    setBusy(true);
    let goal;
    try {
      goal = await review.submit(client);
    } catch (cause) {
      if (!current()) return;
      if (isAuthError(cause)) {
        void handleAuthInvalidated(session, cause.message);
      }
      const failure = creationError(cause);
      setError(error === 'uncertain' && failure === 'rejected' ? 'uncertain' : failure);
      return;
    } finally {
      if (current()) setBusy(false);
    }
    if (!current() || !goal) return;
    if (goal.warnings?.length || goal.replayed) {
      Alert.alert(t('work.goalSaved'), t('work.checkSchedules'));
    }
    onCreated(goal.goalId);
  }

  const label = [styles.label, { color: colors.inkStrong }];
  const hint = [styles.hint, { color: colors.inkMuted }];
  const value = [styles.value, { color: colors.ink }];
  const input = [
    styles.input,
    { color: colors.ink, backgroundColor: colors.surfaceSubtle, borderColor: colors.border },
  ];
  const titleLength = draft.title.trim().length;
  return (
    <Screen
      keyboardAvoiding
      header={
        <AppBar
          title={t(review ? 'work.reviewGoal' : 'work.newGoal')}
          left={
            <IconButton
              icon="chevron-left"
              accessibilityLabel={t('common.back')}
              disabled={busy}
              onPress={back}
            />
          }
        />
      }
    >
      <ScrollView
        key={review ? 'review' : 'edit'}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.page}
      >
        <View style={styles.field}>
          <Text style={hint}>{t('work.assignedAssistant')}</Text>
          <Text style={label}>{assistant}</Text>
        </View>
        {review ? (
          <>
            <Text selectable style={[styles.heading, { color: colors.inkStrong }]}>
              {review.input.title}
            </Text>
            <Text selectable style={value}>
              {review.input.description}
            </Text>
            {review.input.rules.length > 0 && (
              <View style={styles.field}>
                <Text style={label}>{t('work.goalRules')}</Text>
                {review.input.rules.map((rule, index) => (
                  <Text key={index} selectable style={value}>
                    {index + 1}. {rule}
                  </Text>
                ))}
              </View>
            )}
            <View style={[styles.note, { backgroundColor: colors.surfaceSubtle }]}>
              <Text style={label}>{t('work.ongoingGoal')}</Text>
              <Text style={value}>{t('work.goalEffects')}</Text>
            </View>
            {error && (
              <Text accessibilityRole="alert" style={[styles.value, { color: colors.danger }]}>
                {t(`work.createGoal.${error}`)}
              </Text>
            )}
            {!online && <Text style={hint}>{t('work.goalOffline')}</Text>}
            {error !== 'conflict' && (
              <Button
                fullWidth
                disabled={!online || busy}
                label={t(
                  busy
                    ? 'common.loading'
                    : error === 'uncertain'
                      ? 'work.retryGoal'
                      : 'work.createGoal',
                )}
                onPress={() => void submit()}
              />
            )}
            <Button
              variant="outline"
              disabled={busy}
              label={t(locked ? 'common.close' : 'work.editGoalDraft')}
              onPress={back}
            />
          </>
        ) : (
          <>
            <View style={styles.field}>
              <View style={styles.row}>
                <Text style={label}>{t('work.goalName')}</Text>
                <Text style={[hint, titleLength > goalTitleLimit && { color: colors.danger }]}>
                  {titleLength} / {goalTitleLimit}
                </Text>
              </View>
              <FieldInput
                style={input}
                value={draft.title}
                accessibilityLabel={t('work.goalName')}
                onChangeText={(title) => setDraft((d) => ({ ...d, title }))}
              />
            </View>
            <View style={styles.field}>
              <Text style={label}>{t('work.goalDescription')}</Text>
              <FieldInput
                multiline
                textAlignVertical="top"
                style={[input, styles.multi]}
                value={draft.description}
                accessibilityLabel={t('work.goalDescription')}
                placeholder={t('work.goalDescriptionHint')}
                placeholderTextColor={colors.inkMuted}
                onChangeText={(description) => setDraft((d) => ({ ...d, description }))}
              />
            </View>
            <View style={styles.field}>
              <Text style={label}>{t('work.goalRules')}</Text>
              <Text style={hint}>{t('work.goalRuleHint')}</Text>
              <FieldInput
                multiline
                textAlignVertical="top"
                style={[input, styles.multi]}
                value={draft.rules}
                accessibilityLabel={t('work.goalRules')}
                onChangeText={(rules) => setDraft((d) => ({ ...d, rules }))}
              />
            </View>
            <Button
              fullWidth
              disabled={!definition}
              label={t('work.reviewGoal')}
              onPress={() => {
                if (definition && current())
                  setReview(reviewGoal(definition, makeClientMessageId()));
              }}
            />
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  page: { padding: 20, gap: 18, paddingBottom: 36 },
  field: { gap: 7 },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 4,
  },
  label: { fontSize: 15, lineHeight: 21, fontWeight: '600' },
  hint: { fontSize: 14, lineHeight: 19 },
  value: { fontSize: 16, lineHeight: 23 },
  heading: { fontSize: 23, lineHeight: 29, fontWeight: '700' },
  input: {
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 16,
    lineHeight: 22,
    borderWidth: 1,
    borderRadius: 12,
    minHeight: 48,
  },
  multi: { minHeight: 108 },
  note: { padding: 14, borderRadius: 12, gap: 8 },
});
