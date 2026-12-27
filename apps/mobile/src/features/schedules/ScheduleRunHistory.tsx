import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { GoalScheduleRun, Schedule } from '@hi-harness/contracts';
import { GatewayClientError } from '@hi-harness/client-sdk';
import { useLocale } from '../../i18n/locale';
import { useChatCoordinator } from '../../session/chat-coordinator';
import { isAuthError, useConnection } from '../../session/connection-manager';
import { useTheme } from '../../theme/theme';
import { AppBottomSheet, Button, ListRow } from '../../ui';
import { readRunHistory, runElapsed, runFailure, runTime, type RunHistory } from './schedule-runs';

export function ScheduleRunHistory({ schedule }: { schedule: Schedule }) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  return (
    <>
      <ListRow title={t('runs.title')} icon="history" showChevron onPress={() => setOpen(true)} />
      {open ? <HistorySheet schedule={schedule} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function HistorySheet({ schedule, onClose }: { schedule: Schedule; onClose(): void }) {
  const { t, language } = useLocale();
  const {
    theme: { colors, typography },
  } = useTheme();
  const { session, appState, isNetworkOnline, isOfflineBrowsing, handleAuthInvalidated } =
    useConnection();
  const { client } = useChatCoordinator();
  const [page, setPage] = useState<RunHistory>();
  const [selected, setSelected] = useState<GoalScheduleRun>();
  const [error, setError] = useState<'latest' | 'earlier' | 'unavailable'>();
  const [pending, setPending] = useState(false);
  const request = useRef(0);
  const offline = !isNetworkOnline || isOfflineBrowsing || !client || !session;
  const { scheduleId, timezone } = schedule;
  const load = useCallback(
    async (previous?: RunHistory) => {
      if (!session || !client || offline) return;
      const id = ++request.current;
      const active = () => request.current === id && appState.isEpochCurrent(session.epoch);
      setPending(true);
      setError(undefined);
      try {
        const next = await readRunHistory(client, scheduleId, previous);
        if (active()) {
          setPage(next);
          setSelected(undefined);
        }
      } catch (reason) {
        if (!active()) return;
        if (isAuthError(reason)) void handleAuthInvalidated(session, reason.message);
        else if (reason instanceof GatewayClientError && [403, 404].includes(reason.status)) {
          setError('unavailable');
          setPage(undefined);
          setSelected(undefined);
        } else setError(previous ? 'earlier' : 'latest');
      } finally {
        if (active()) setPending(false);
      }
    },
    [client, appState, session, scheduleId, offline, handleAuthInvalidated],
  );

  useLayoutEffect(() => {
    setPending(false);
    void load();
    return () => {
      request.current++;
    };
  }, [load]);

  const muted = [typography.subtext, { color: colors.inkSecondary }];
  return (
    <AppBottomSheet
      visible
      title={t(selected ? 'runs.detail' : 'runs.title')}
      onClosing={() => {
        request.current++;
      }}
      onBack={selected ? () => setSelected(undefined) : undefined}
      onClose={onClose}
    >
      <View style={styles.content}>
        {offline ? <Text style={muted}>{t('runs.offline')}</Text> : null}
        {selected ? (
          <RunDetail run={selected} timezone={timezone} />
        ) : (
          <>
            <Text style={muted}>{t('runs.note')}</Text>
            {!offline && error ? (
              <>
                <Text
                  accessibilityRole="alert"
                  style={[typography.subtext, { color: colors.danger }]}
                >
                  {t(
                    error === 'unavailable'
                      ? 'runs.unavailable'
                      : error === 'earlier'
                        ? 'runs.moreError'
                        : page
                          ? 'common.refreshError'
                          : 'common.loadError',
                  )}
                </Text>
                <Button
                  variant="outline"
                  label={t('common.retry')}
                  onPress={() => void load(error === 'earlier' ? page : undefined)}
                />
              </>
            ) : page && !offline ? (
              <Button
                variant="outline"
                label={t('runs.refresh')}
                disabled={pending}
                onPress={() => void load()}
              />
            ) : null}
            {page && !page.items.length && !page.nextCursor ? (
              <Text style={muted}>{t('runs.empty')}</Text>
            ) : null}
            {page?.items.map((run, index) => (
              <ListRow
                key={run.plannedAt}
                title={t(`runs.state.${run.state}`)}
                subtitle={t('runs.planned', { time: runTime(run.plannedAt, language) })}
                showChevron
                showDivider={index < page.items.length - 1}
                onPress={pending ? undefined : () => setSelected(run)}
              />
            ))}
            {pending ? <Text style={muted}>{t('common.loading')}</Text> : null}
            {!offline && !error && !pending && page?.nextCursor ? (
              <Button variant="ghost" label={t('runs.earlier')} onPress={() => void load(page)} />
            ) : null}
          </>
        )}
      </View>
    </AppBottomSheet>
  );
}

function RunDetail({ run, timezone }: { run: GoalScheduleRun; timezone: string }) {
  const { t, language } = useLocale();
  const {
    theme: { colors, typography },
  } = useTheme();
  const [showInput, setShowInput] = useState(false);
  const elapsed = runElapsed(run);
  const muted = [typography.subtext, { color: colors.inkSecondary }];
  const body = [typography.body, { color: colors.ink }];
  function field(label: string, value: string) {
    return (
      <View style={styles.pair}>
        <Text style={muted}>{label}</Text>
        <Text selectable style={body}>
          {value}
        </Text>
      </View>
    );
  }
  return (
    <>
      <View style={[styles.state, { backgroundColor: colors.surfaceSubtle }]}>
        <Text style={[typography.bodyStrong, { color: colors.inkStrong }]}>
          {t(`runs.state.${run.state}`)}
        </Text>
        {run.state === 'unconfirmed' ? <Text style={muted}>{t('runs.uncertain')}</Text> : null}
        {run.failureReason ? (
          <Text selectable style={body}>
            {t(`runs.reason.${runFailure(run.failureReason)}`)}
          </Text>
        ) : null}
      </View>
      {field(t('runs.local'), runTime(run.plannedAt, language))}
      {field(t('runs.zone', { timezone }), runTime(run.plannedAt, language, timezone))}
      {run.startedAt ? field(t('runs.start'), runTime(run.startedAt, language)) : null}
      {run.endedAt ? field(t('runs.end'), runTime(run.endedAt, language)) : null}
      {elapsed ? field(t('runs.elapsed'), elapsed) : null}
      {run.input ? (
        <>
          <ListRow
            title={t('runs.input')}
            expanded={showInput}
            onPress={() => setShowInput(!showInput)}
          />
          {showInput ? (
            <Text selectable style={body}>
              {run.input}
            </Text>
          ) : null}
        </>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  content: { gap: 12 },
  state: { padding: 14, gap: 7, borderRadius: 12 },
  pair: { gap: 3 },
});
