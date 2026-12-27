import { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { derivePendingApprovals } from '../chat/chat-projection';
import { useLocale, type MobileMessageKey } from '../../i18n/locale';
import { isAuthError, useConnection } from '../../session/connection-manager';
import { useChatCoordinator, type ChatClientInstance } from '../../session/chat-coordinator';
import { useTheme } from '../../theme/theme';
import { AppBar, Button, IconButton, ListRow, LoadingState, Screen, UnderlineTabs } from '../../ui';
import {
  callLabels,
  categoryLabels,
  reminder,
  resolveCallSource,
  cancelReminder,
  type CallSource,
  type Reminder,
} from './call-source';

type Filter = 'recent' | 'active';
type Open = (source: CallSource) => void;

export function VoiceReminders({ onBack, onOpen }: { onBack(): void; onOpen: Open }) {
  const { t } = useLocale();
  const { theme } = useTheme();
  const { session, isOfflineBrowsing, isNetworkOnline, foregroundCount } = useConnection();
  const { client } = useChatCoordinator();
  const [filter, setFilter] = useState<Filter>('recent');
  return (
    <Screen edges={['top', 'bottom']}>
      <AppBar
        title={t('calls.title')}
        left={
          <IconButton icon="chevron-left" onPress={onBack} accessibilityLabel={t('common.back')} />
        }
      />
      <UnderlineTabs<Filter>
        value={filter}
        onChange={setFilter}
        tabs={[
          { id: 'recent', label: t('calls.recent') },
          { id: 'active', label: t('calls.active') },
        ]}
      />
      {session && client && !isOfflineBrowsing && isNetworkOnline ? (
        <CallList
          key={JSON.stringify([session.epoch, session.agentId, foregroundCount, filter])}
          client={client}
          epoch={session.epoch}
          filter={filter}
          onOpen={onOpen}
        />
      ) : (
        <Text
          style={[
            theme.typography.body,
            { color: theme.colors.inkMuted, padding: theme.spacing.lg },
          ]}
        >
          {t('calls.online')}
        </Text>
      )}
    </Screen>
  );
}

function CallList({
  client,
  epoch,
  filter,
  onOpen,
}: {
  client: ChatClientInstance;
  epoch: number;
  filter: Filter;
  onOpen: Open;
}) {
  const { t, language } = useLocale();
  const { theme } = useTheme();
  const { session, appState, handleAuthInvalidated } = useConnection();
  const [calls, setCalls] = useState<Reminder[]>([]);
  const [pages, setPages] = useState<string[]>([]);
  const [next, setNext] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<MobileMessageKey>();
  const [selected, setSelected] = useState<Reminder>();
  const [source, setSource] = useState<CallSource | null>();
  const [confirm, setConfirm] = useState(false);
  const [cancelState, setCancelState] = useState<'ready' | 'busy' | 'lost'>('ready');
  const write = useRef(false);
  const mounted = useRef(false);
  const current = () => mounted.current && appState.isEpochCurrent(epoch);
  const busy = cancelState === 'busy';

  function handleError(error: unknown) {
    if (session && session.epoch === epoch && isAuthError(error))
      void handleAuthInvalidated(session, error.message);
  }

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    let live = true;
    const cursor = pages.at(-1);
    if (!appState.isEpochCurrent(epoch)) return;
    setLoading(true);
    setCalls([]);
    setSelected(undefined);
    setNext(undefined);
    setNotice(undefined);
    void client
      .voiceCallRecords({
        limit: 10,
        ...(filter === 'active' && { state: 'active' }),
        ...(cursor && { cursor }),
      })
      .then((page) => {
        if (!live || !current()) return;
        setCalls(page.items.map(reminder).filter((item) => item !== undefined));
        if (
          page.nextCursor &&
          /^\d+$/.test(page.nextCursor) &&
          Number(page.nextCursor) > Number(cursor ?? 0)
        )
          setNext(page.nextCursor);
      })
      .catch((error: unknown) => {
        if (!live || !current()) return;
        handleError(error);
        setNotice('common.loadError');
      })
      .finally(() => {
        if (live && current()) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [client, filter, epoch, pages]);

  useEffect(() => {
    if (!selected || !current()) return;
    let live = true;
    void resolveCallSource(client, selected, derivePendingApprovals)
      .then((result) => {
        if (live && current()) setSource(result ?? null);
      })
      .catch((error: unknown) => {
        if (!live || !current()) return;
        handleError(error);
        setSource(null);
      });
    return () => {
      live = false;
    };
  }, [client, selected]);

  function toggle(call: Reminder) {
    if (write.current || !current()) return;
    setSource(undefined);
    setConfirm(false);
    setSelected(selected === call ? undefined : call);
  }

  async function cancel() {
    if (!current() || !selected || !confirm || write.current || cancelState !== 'ready') return;
    write.current = true;
    setCancelState('busy');
    setConfirm(false);
    try {
      const result = await cancelReminder(client, selected);
      if (!current()) return;
      if (!result) throw new Error('Invalid cancellation receipt');
      setSelected(undefined);
      setCalls(
        calls
          .map((item) => (item === selected ? result : item))
          .filter(
            (item) =>
              filter === 'recent' || ['scheduled', 'dialing', 'placed'].includes(item.state),
          ),
      );
      setNotice(result.state === 'cancelled' ? 'calls.success' : 'calls.changed');
      setCancelState('ready');
    } catch (error) {
      if (!current()) return;
      handleError(error);
      setCancelState('lost');
      setNotice('calls.unconfirmed');
    } finally {
      write.current = false;
    }
  }

  function time(call: Reminder) {
    const date = new Date(call.attemptedAt ?? call.scheduledFor);
    if (!Number.isFinite(date.getTime())) return '';
    return t(call.attemptedAt ? 'calls.callTime' : 'calls.scheduleTime', {
      time: date.toLocaleString(language, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
    });
  }

  if (loading) return <LoadingState />;
  return (
    <ScrollView contentContainerStyle={{ padding: theme.spacing.lg, gap: theme.spacing.sm }}>
      <Button
        label={t('calls.refresh')}
        size="pill-sm"
        variant="secondary"
        disabled={busy}
        onPress={() => {
          setCancelState('ready');
          setPages([]);
        }}
      />
      {notice && (
        <Text
          accessibilityRole="alert"
          style={[
            theme.typography.body,
            { color: notice === 'calls.success' ? theme.colors.ink : theme.colors.danger },
          ]}
        >
          {t(notice)}
        </Text>
      )}
      {!calls.length && !notice && (
        <Text style={[theme.typography.body, { color: theme.colors.inkMuted }]}>
          {t('calls.empty')}
        </Text>
      )}
      {calls.map((call) => {
        const expanded = call === selected;
        return (
          <View key={call.callId}>
            <ListRow
              title={t(
                call.triggerSource === 'test' ? 'calls.test' : categoryLabels[call.category],
              )}
              subtitle={time(call)}
              trailingText={t(callLabels[call.state])}
              expanded={expanded}
              active={expanded}
              showDivider={!expanded}
              onPress={busy ? undefined : () => toggle(call)}
            />
            {expanded && (
              <View style={{ padding: theme.spacing.md, gap: theme.spacing.sm }}>
                <Text style={[theme.typography.bodyStrong, { color: theme.colors.inkStrong }]}>
                  {t(callLabels[call.state])}
                </Text>
                {source ? (
                  <>
                    {source.title && (
                      <Text style={[theme.typography.body, { color: theme.colors.ink }]}>
                        {source.title}
                      </Text>
                    )}
                    <Text style={[theme.typography.meta, { color: theme.colors.inkSecondary }]}>
                      {t(source.status)}
                    </Text>
                    <Button
                      variant="secondary"
                      disabled={busy}
                      label={t(
                        source.kind === 'chat'
                          ? 'calls.openChat'
                          : source.kind === 'task'
                            ? 'calls.openTask'
                            : 'calls.openGoal',
                      )}
                      onPress={() => {
                        if (!current() || write.current) return;
                        setSelected(undefined);
                        onOpen(source);
                      }}
                    />
                  </>
                ) : (
                  <Text style={[theme.typography.meta, { color: theme.colors.inkMuted }]}>
                    {t(source === undefined ? 'common.loading' : 'calls.noSource')}
                  </Text>
                )}
                {call.state === 'scheduled' &&
                  cancelState !== 'lost' &&
                  (confirm ? (
                    <>
                      <Text style={[theme.typography.body, { color: theme.colors.ink }]}>
                        {t('calls.confirm')}
                      </Text>
                      <Button
                        variant="destructive"
                        label={t('calls.cancel')}
                        onPress={() => void cancel()}
                      />
                      <Button
                        variant="secondary"
                        label={t('calls.keep')}
                        onPress={() => setConfirm(false)}
                      />
                    </>
                  ) : (
                    <Button
                      variant="outline"
                      label={t(busy ? 'common.loading' : 'calls.cancel')}
                      disabled={busy}
                      onPress={() => setConfirm(true)}
                    />
                  ))}
              </View>
            )}
          </View>
        );
      })}
      {pages.length > 0 && (
        <Button
          variant="secondary"
          disabled={busy}
          label={t('calls.previous')}
          onPress={() => setPages(pages.slice(0, -1))}
        />
      )}
      {next && (
        <Button
          variant="secondary"
          disabled={busy}
          label={t('calls.next')}
          onPress={() => setPages([...pages, next])}
        />
      )}
    </ScrollView>
  );
}
