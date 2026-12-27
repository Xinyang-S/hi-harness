import { useDetailBack } from '../../ui/NavigationPage';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  SectionList,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { ActivityEventDetails, EventRecord } from '@hi-harness/contracts';
import { useTheme } from '../../theme/theme';
import { useLocale } from '../../i18n/locale';
import { useConnection } from '../../session/connection-manager';
import { createIngestionClient, type IngestionClient } from '@hi-harness/client-sdk';
import {
  filters,
  activityState,
  filterActivity,
  appendActivity,
  activityTargets,
  type ActivityFilter,
} from './activity';
import {
  AppBar,
  Button,
  Divider,
  EmptyState,
  ErrorState,
  IconButton,
  ListRow,
  LoadingState,
  MobileIcon,
  Screen,
  SectionHeader,
} from '../../ui';

function eventTitleAndBody(record: EventRecord): { source: string; title: string; body: string } {
  const source = record.received.event.client?.app || 'Event';
  const rawBody = record.received.event.body as Record<string, unknown> | string | null | undefined;
  if (typeof rawBody === 'string') {
    const first = rawBody.split('\n')[0] ?? rawBody;
    return { source, title: first.slice(0, 100), body: rawBody };
  }
  if (rawBody && typeof rawBody === 'object') {
    const title =
      (typeof rawBody.title === 'string' && rawBody.title) ||
      (typeof rawBody.subject === 'string' && rawBody.subject) ||
      (typeof rawBody.summary === 'string' && rawBody.summary) ||
      (typeof rawBody.text === 'string' && rawBody.text.slice(0, 80)) ||
      source;
    const body =
      (typeof rawBody.body === 'string' && rawBody.body) ||
      (typeof rawBody.text === 'string' && rawBody.text) ||
      (typeof rawBody.message === 'string' && rawBody.message) ||
      JSON.stringify(rawBody, null, 2);
    return { source, title, body };
  }
  return { source, title: source, body: '' };
}

function bucketForTimestamp(iso: string): 'today' | 'yesterday' | 'earlier' {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'earlier';
  const now = new Date();
  if (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  ) {
    return 'today';
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate()
  ) {
    return 'yesterday';
  }
  return 'earlier';
}

function formatClock(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

type Props = { onBack(): void; onOpenGoalDetails(goalId: string): void };

export function ActivityScreen(props: Props) {
  const { session } = useConnection();
  const transport = session?.transport;
  const client = useMemo(
    () => (transport ? createIngestionClient(transport) : undefined),
    [transport],
  );
  // Discard previously loaded events, filters and detail requests on an assistant switch.
  return (
    <ActivityFeed
      key={JSON.stringify([session?.epoch, session?.agentId])}
      {...props}
      client={client}
    />
  );
}

function ActivityFeed({
  onBack,
  onOpenGoalDetails,
  client,
}: Props & { client: IngestionClient | undefined }) {
  const { theme } = useTheme();
  const { t } = useLocale();
  const [events, setEvents] = useState<EventRecord[]>([]);
  const [loading, setLoading] = useState<'initial' | 'more' | 'refresh' | undefined>('initial');
  const [error, setError] = useState(false);
  const [next, setNext] = useState<string>();
  const [selected, setSelected] = useState<EventRecord>();
  const [filter, setFilter] = useState<ActivityFilter>('all');
  const [source, setSource] = useState<string>();
  const request = useRef(0);
  const cursors = useRef(new Set<string>());
  const load = useCallback(
    async (mode: 'initial' | 'more' | 'refresh', cursor?: string) => {
      const id = ++request.current;
      setLoading(mode);
      setError(false);
      try {
        if (!client) throw Error();
        const page = await client.events({ limit: 50, ...(cursor ? { cursor } : {}) });
        if (request.current !== id) return;
        if (
          cursor &&
          page.nextCursor &&
          (cursor === page.nextCursor || cursors.current.has(page.nextCursor))
        )
          throw Error();
        if (cursor) cursors.current.add(cursor);
        else {
          cursors.current.clear();
          setSource((old) =>
            page.items.some((item) => item.received.event.client.app === old) ? old : undefined,
          );
        }
        setEvents((previous) => appendActivity(cursor ? previous : [], page));
        setNext(page.nextCursor);
      } catch {
        if (request.current === id) setError(true);
      } finally {
        if (request.current === id) setLoading(undefined);
      }
    },
    [client],
  );
  useEffect(() => {
    void load('initial');
    return () => {
      request.current++;
    };
  }, [load]);
  const { counts, sources, rows } = useMemo(
    () => filterActivity(events, filter, source),
    [events, filter, source],
  );
  const sections = useMemo(() => {
    const groups = {
      today: [] as EventRecord[],
      yesterday: [] as EventRecord[],
      earlier: [] as EventRecord[],
    };
    for (const event of rows)
      groups[
        bucketForTimestamp(event.received.event.timestamp || event.received.receive_timestamp)
      ].push(event);
    return (['today', 'yesterday', 'earlier'] as const)
      .map((day) => ({ day, data: groups[day] }))
      .filter((section) => section.data.length);
  }, [rows]);
  const close = () => setSelected(undefined);
  const updateRecord = useCallback((detail: ActivityEventDetails) => {
    setEvents((rows) => rows.map((row) => (row.eventId === detail.eventId ? detail : row)));
  }, []);
  useDetailBack(selected ? close : null);
  if (selected && client)
    return (
      <ActivityDetail
        key={selected.eventId}
        initial={selected}
        onUpdate={updateRecord}
        client={client}
        onBack={close}
        onOpenGoalDetails={onOpenGoalDetails}
      />
    );

  const refresh = () => void load('refresh');
  const chip = (id: string, title: string, active: boolean, onPress: () => void) => (
    <Pressable
      key={id}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[
        styles.chip,
        { backgroundColor: active ? theme.colors.primaryButton : theme.colors.surfaceSubtle },
      ]}
    >
      <Text
        numberOfLines={1}
        style={[
          styles.chipText,
          { color: active ? theme.colors.primaryButtonText : theme.colors.inkSecondary },
        ]}
      >
        {title}
      </Text>
    </Pressable>
  );
  return (
    <Screen edges={['top', 'bottom']}>
      <AppBar
        title={t('activity.title')}
        left={
          <IconButton icon="chevron-left" onPress={onBack} accessibilityLabel={t('common.back')} />
        }
      />
      {loading === 'initial' ? (
        <LoadingState />
      ) : !events.length && error ? (
        <ErrorState message={t('common.loadError')} onRetry={refresh} />
      ) : !events.length && !next ? (
        <EmptyState
          icon="activity"
          title={t('activity.empty')}
          refreshing={loading === 'refresh'}
          onRefresh={refresh}
        />
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(item) => item.eventId}
          stickySectionHeadersEnabled={false}
          contentContainerStyle={styles.listScroll}
          refreshing={loading === 'refresh'}
          onRefresh={refresh}
          ListHeaderComponent={
            <View style={styles.controls}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chips}
              >
                {filters.map((key) =>
                  chip(key, t(`activity.filter.${key}`) + ' ' + counts[key], key === filter, () =>
                    setFilter(key),
                  ),
                )}
              </ScrollView>
              {sources.length > 1 && (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.chips}
                >
                  {chip('all', t('activity.allSources'), source === undefined, () =>
                    setSource(undefined),
                  )}
                  {sources.map((app) =>
                    chip('app-' + app, app, app === source, () => setSource(app)),
                  )}
                </ScrollView>
              )}
              <Text
                style={[styles.loaded, { color: theme.colors.inkMuted }]}
                accessibilityLiveRegion="polite"
              >
                {t('activity.loaded', {
                  shown: String(rows.length),
                  loaded: String(events.length),
                })}
              </Text>
              {error && (
                <Text style={[styles.loaded, { color: theme.colors.danger }]}>
                  {t('activity.loadFailed')}
                </Text>
              )}
            </View>
          }
          ListEmptyComponent={
            <Text style={[styles.loaded, { color: theme.colors.inkMuted }]}>
              {t('activity.noMatches')}
            </Text>
          }
          renderSectionHeader={({ section }) => (
            <View style={styles.sectionPad}>
              <SectionHeader label={t(`activity.${section.day}`)} />
            </View>
          )}
          ItemSeparatorComponent={() => <Divider insetLeft={20} />}
          renderItem={({ item }) => {
            const parsed = eventTitleAndBody(item);
            return (
              <Pressable
                accessibilityRole="button"
                onPress={() => setSelected(item)}
                style={({ pressed }) => [styles.eventRow, pressed && { opacity: 0.7 }]}
              >
                <View style={styles.eventHeader}>
                  <Text
                    numberOfLines={1}
                    style={[styles.eventSource, { color: theme.colors.inkMuted }]}
                  >
                    {parsed.source}
                  </Text>
                  <Text style={[styles.eventTime, { color: theme.colors.inkMuted }]}>
                    {formatClock(item.received.event.timestamp || item.received.receive_timestamp)}
                  </Text>
                </View>
                <Text
                  style={[styles.eventTitle, { color: theme.colors.inkStrong }]}
                  numberOfLines={2}
                >
                  {parsed.title}
                </Text>
                <Text style={[styles.eventDecision, { color: theme.colors.inkSecondary }]}>
                  {t(`activity.state.${activityState(item)}`)}
                </Text>
              </Pressable>
            );
          }}
          ListFooterComponent={
            next ? (
              <View style={styles.footer}>
                <Button
                  label={t(loading === 'more' ? 'common.loading' : 'activity.loadMore')}
                  disabled={!!loading}
                  variant="outline"
                  onPress={() => void load('more', next)}
                />
              </View>
            ) : null
          }
        />
      )}
    </Screen>
  );
}

function ActivityDetail({
  client,
  initial,
  onUpdate,
  onBack,
  onOpenGoalDetails,
}: Props & {
  client: IngestionClient;
  initial: EventRecord;
  onUpdate(detail: ActivityEventDetails): void;
}) {
  const { theme } = useTheme();
  const { t } = useLocale();
  const [record, setRecord] = useState<ActivityEventDetails>(initial);
  const [state, setState] = useState<'loading' | 'error' | 'ready'>('loading');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setState('loading');
    void client.event(initial.eventId, { includeGoals: true }).then(
      (detail) => {
        if (!active) return;
        if (detail.eventId !== initial.eventId) {
          setState('error');
          return;
        }
        setRecord(detail);
        onUpdate(detail);
        setState('ready');
      },
      () => {
        if (active) setState('error');
      },
    );
    return () => {
      active = false;
    };
  }, [client, initial.eventId, retry, onUpdate]);
  const parsed = eventTitleAndBody(record);
  const targets = activityTargets(record);
  const evaluation = record.evaluation;
  return (
    <Screen edges={['top', 'bottom']}>
      <AppBar
        title={t('activity.details')}
        left={
          <IconButton icon="chevron-left" onPress={onBack} accessibilityLabel={t('common.back')} />
        }
      />
      <ScrollView
        contentContainerStyle={styles.detailScroll}
        refreshControl={
          <RefreshControl
            refreshing={state === 'loading'}
            onRefresh={() => setRetry((n) => n + 1)}
          />
        }
      >
        <View style={styles.detailSourceRow}>
          <MobileIcon name="activity" size={20} color={theme.colors.inkStrong} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.detailSource, { color: theme.colors.inkStrong }]}>
              {parsed.source}
            </Text>
            <Text style={[styles.detailTime, { color: theme.colors.inkMuted }]}>
              {formatClock(record.received.event.timestamp || record.received.receive_timestamp)}
            </Text>
          </View>
        </View>
        <Text style={[styles.detailHeading, { color: theme.colors.inkStrong }]}>
          {parsed.title}
        </Text>
        {parsed.body && parsed.body !== parsed.title ? (
          <Text style={[styles.bodyCopy, { color: theme.colors.ink }]}>{parsed.body}</Text>
        ) : null}
        <SectionHeader label={t('activity.decision')} />
        <View style={styles.decisionBox}>
          <Text style={[styles.decisionTitle, { color: theme.colors.inkStrong }]}>
            {t(`activity.state.${activityState(record)}`)}
          </Text>
          {evaluation && evaluation.status !== 'decided' && (
            <Text style={[styles.decisionDetail, { color: theme.colors.inkSecondary }]}>
              {t(`activity.reason.${evaluation.reason}`)}
            </Text>
          )}
          {record.memoryDecision && (
            <Text style={[styles.decisionDetail, { color: theme.colors.inkSecondary }]}>
              {t(
                record.memoryDecision.tag === 'record'
                  ? 'activity.memoryCandidate'
                  : 'activity.memorySkipped',
              )}
            </Text>
          )}
          {state === 'error' && (
            <>
              <Text style={[styles.decisionDetail, { color: theme.colors.danger }]}>
                {t('activity.detailFailed')}
              </Text>
              <Button
                size="pill-sm"
                variant="outline"
                label={t('common.retry')}
                onPress={() => setRetry((n) => n + 1)}
              />
            </>
          )}
        </View>
        {targets.length > 0 && (
          <>
            <SectionHeader label={t('activity.targets', { count: String(targets.length) })} />
            {targets.map(({ target, key, goal, state: outcome }, index) => (
              <ListRow
                key={key}
                title={
                  target.type === 'main_session'
                    ? t('activity.main')
                    : (goal?.title ?? t('activity.goalSession', { id: target.id.slice(0, 8) }))
                }
                subtitle={t(`activity.state.${outcome}`)}
                icon={target.type === 'main_session' ? 'chat' : 'target'}
                showChevron={!!goal}
                showDivider={index + 1 < targets.length}
                onPress={goal ? () => onOpenGoalDetails(goal.goalId) : undefined}
              />
            ))}
            {targets.some((target) => target.state === 'accepted') && (
              <Text style={[styles.decisionDetail, { color: theme.colors.inkMuted }]}>
                {t('activity.receiptHint')}
              </Text>
            )}
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  controls: { gap: 8, paddingVertical: 10 },
  chips: { gap: 8, paddingHorizontal: 20 },
  chip: { maxWidth: 245, paddingHorizontal: 13, paddingVertical: 10, borderRadius: 20 },
  chipText: { fontSize: 13, fontWeight: '600' },
  loaded: { paddingHorizontal: 20, marginTop: 5, fontSize: 13, lineHeight: 19 },
  footer: { padding: 20 },
  listScroll: { paddingBottom: 32 },
  sectionPad: { paddingHorizontal: 16 },
  eventRow: { paddingHorizontal: 20, paddingVertical: 14, gap: 4 },
  eventHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  eventSource: { fontSize: 12.5, flexShrink: 1 },
  eventTime: { fontSize: 12 },
  eventTitle: { fontSize: 15, fontWeight: '600', lineHeight: 21 },
  eventDecision: { fontSize: 13.5 },
  detailScroll: { paddingHorizontal: 20, paddingTop: 18, paddingBottom: 40 },
  detailSourceRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 20 },
  detailSource: { fontSize: 16, fontWeight: '600' },
  detailTime: { fontSize: 12.5, marginTop: 2 },
  detailHeading: { fontSize: 20, fontWeight: '700', lineHeight: 26 },
  bodyCopy: { fontSize: 15, lineHeight: 23, marginTop: 12, marginBottom: 14 },
  decisionBox: { paddingVertical: 8, gap: 4 },
  decisionTitle: { fontSize: 15, fontWeight: '600' },
  decisionDetail: { fontSize: 14, lineHeight: 20 },
});
