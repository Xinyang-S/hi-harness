import { useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { Goal } from '@hi-harness/contracts';
import { useLocale } from '../../i18n/locale';
import { useChatCoordinator } from '../../session/chat-coordinator';
import { isAuthError, useConnection } from '../../session/connection-manager';
import { useTheme } from '../../theme/theme';
import { AppBottomSheet, Button, Divider, FieldInput, IconButton, ListRow } from '../../ui';
import { canEditRules, saveRule, verifyGoal, type RuleChange } from './goal-rules';

interface Draft {
  original: Goal;
  number?: number;
  text: string;
}

type Status = 'saved' | 'warning' | 'observed' | 'conflict' | 'failed' | 'stale';

export function GoalRules({ goal, onGoal }: { goal: Goal; onGoal(goal: Goal): void }) {
  const { t } = useLocale();
  const {
    theme: { colors, typography },
  } = useTheme();
  const { session, appState, isNetworkOnline, isOfflineBrowsing, handleAuthInvalidated } =
    useConnection();
  const { client } = useChatCoordinator();
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(10);
  const [draft, setDraft] = useState<Draft>();
  const [review, setReview] = useState<RuleChange>();
  const [status, setStatus] = useState<Status>();
  const [pending, setPending] = useState(false);
  const request = useRef<symbol | null>(null);
  const online = !!session && !!client && isNetworkOnline && !isOfflineBrowsing;
  const editable = canEditRules(goal) && online && !pending;
  const before = draft?.number ? draft.original.rules[draft.number - 1] : undefined;
  const text = draft?.text.trim();
  const muted = [typography.subtext, { color: colors.inkSecondary }];
  const body = [typography.body, { color: colors.ink }];

  useLayoutEffect(() => {
    setPending(false);
    return () => {
      request.current = null;
    };
  }, [client, online, session?.epoch]);

  function start(next: Draft | undefined) {
    setStatus(undefined);
    setReview(undefined);
    setDraft(next);
  }
  function back() {
    if (pending) return;
    if (review && status !== 'conflict') {
      setReview(undefined);
      setStatus(undefined);
    } else start(undefined);
  }
  async function synchronize(mode: 'load' | 'save') {
    if (!online || !session || !client || request.current) return;
    const token = Symbol();
    request.current = token;
    const active = () => request.current === token && appState.isEpochCurrent(session.epoch);
    setPending(true);
    setStatus(undefined);
    try {
      if (mode === 'load') {
        const latest = await client.goal(goal.goalId);
        if (active()) {
          verifyGoal(goal, latest);
          onGoal(latest);
        }
        return;
      }
      if (!draft || !review || !editable || status === 'conflict') return;
      const result = await saveRule(client, draft.original, review, active, isAuthError);
      if (!result || !active()) return;
      onGoal(result.goal);
      setStatus(result.kind);
      if (result.kind !== 'conflict') {
        setReview(undefined);
        setDraft(undefined);
      }
    } catch (error) {
      if (!active()) return;
      if (isAuthError(error)) void handleAuthInvalidated(session, error.message);
      else setStatus(mode === 'load' ? 'stale' : 'failed');
    } finally {
      if (active()) {
        request.current = null;
        setPending(false);
      }
    }
  }
  const title = review
    ? t('rules.review')
    : draft
      ? draft.number
        ? t('rules.edit', { number: String(draft.number) })
        : t('rules.add')
      : t('rules.title');
  return (
    <>
      <ListRow
        title={t('rules.title')}
        trailingText={String(goal.rules.length)}
        showChevron
        onPress={() => {
          setOpen(true);
          void synchronize('load');
        }}
      />
      <AppBottomSheet
        visible={open}
        title={title}
        onBack={draft ? back : undefined}
        onClosing={() => {
          request.current = null;
        }}
        onClose={() => {
          request.current = null;
          setOpen(false);
          setPending(false);
          start(undefined);
          setLimit(10);
        }}
      >
        <View style={styles.content}>
          <Text style={muted}>{goal.title}</Text>
          {!online ? (
            <Text style={muted}>{t('rules.offline')}</Text>
          ) : !canEditRules(goal) ? (
            <Text style={muted}>{t('rules.closed')}</Text>
          ) : null}
          {pending && !draft ? <Text style={muted}>{t('common.loading')}</Text> : null}
          {status ? (
            <Text
              accessibilityRole="alert"
              style={[
                typography.subtext,
                { color: status === 'saved' ? colors.success : colors.warning },
              ]}
            >
              {t(`rules.${status}`)}
            </Text>
          ) : null}
          {draft && review ? (
            <>
              {review.action !== 'add' ? (
                <View style={styles.group}>
                  <Text style={muted}>
                    {t(review.action === 'delete' ? 'rules.removing' : 'rules.before', {
                      number: String(review.number),
                    })}
                  </Text>
                  <Text selectable style={body}>
                    {before}
                  </Text>
                </View>
              ) : null}
              {review.action !== 'delete' ? (
                <View style={[styles.preview, { backgroundColor: colors.surfaceSubtle }]}>
                  <Text style={muted}>{t('rules.after')}</Text>
                  <Text selectable style={body}>
                    {review.text}
                  </Text>
                </View>
              ) : null}
              {status === 'conflict' ? (
                <Button label={t('rules.latest')} onPress={back} />
              ) : (
                <>
                  <Text style={muted}>{t('rules.effect')}</Text>
                  <Button
                    variant={review.action === 'delete' ? 'destructive' : 'primary'}
                    label={
                      pending
                        ? t('common.loading')
                        : review.action === 'delete'
                          ? t('rules.confirmDelete')
                          : t('common.save')
                    }
                    disabled={!editable}
                    onPress={() => void synchronize('save')}
                  />
                  <Button
                    variant="ghost"
                    label={t('common.cancel')}
                    disabled={pending}
                    onPress={back}
                  />
                </>
              )}
            </>
          ) : draft ? (
            <>
              <FieldInput
                multiline
                value={draft.text}
                editable={editable}
                accessibilityLabel={t('rules.text')}
                placeholder={t('rules.prompt')}
                placeholderTextColor={colors.inkMuted}
                style={[styles.input, ...body, { borderColor: colors.border }]}
                onChangeText={(value) => setDraft({ ...draft, text: value })}
              />
              <Button
                label={t('rules.review')}
                disabled={!editable || !text || text === before?.trim()}
                onPress={() => {
                  if (text)
                    setReview(
                      draft.number
                        ? { action: 'edit', number: draft.number, text }
                        : { action: 'add', text },
                    );
                }}
              />
              {draft.number ? (
                <Button
                  variant="outline"
                  label={t('common.delete')}
                  disabled={!editable}
                  onPress={() => {
                    if (draft.number) setReview({ action: 'delete', number: draft.number });
                  }}
                />
              ) : null}
            </>
          ) : (
            <>
              {editable ? (
                <Button
                  variant="outline"
                  leadingIcon="plus"
                  label={t('rules.add')}
                  onPress={() => start({ original: goal, text: '' })}
                />
              ) : null}
              {!goal.rules.length ? <Text style={body}>{t('rules.empty')}</Text> : null}
              {goal.rules.slice(0, limit).map((rule, index) => (
                <View key={index} style={styles.group}>
                  <View style={styles.heading}>
                    <Text style={muted}>{t('rules.number', { number: String(index + 1) })}</Text>
                    {editable ? (
                      <IconButton
                        icon="edit"
                        accessibilityLabel={t('rules.edit', { number: String(index + 1) })}
                        onPress={() => start({ original: goal, number: index + 1, text: rule })}
                      />
                    ) : null}
                  </View>
                  <Text selectable style={body}>
                    {rule}
                  </Text>
                  {index + 1 < goal.rules.length ? <Divider /> : null}
                </View>
              ))}
              {goal.rules.length > limit ? (
                <Button
                  variant="ghost"
                  label={t('rules.more')}
                  onPress={() => setLimit(limit + 10)}
                />
              ) : null}
            </>
          )}
        </View>
      </AppBottomSheet>
    </>
  );
}

const styles = StyleSheet.create({
  content: { gap: 14 },
  heading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
  },
  group: { gap: 7 },
  input: {
    minHeight: 120,
    maxHeight: 260,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    textAlignVertical: 'top',
  },
  preview: { gap: 7, padding: 14, borderRadius: 12 },
});
