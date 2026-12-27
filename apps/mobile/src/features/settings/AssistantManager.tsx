import { useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { AgentView } from '@hi-harness/contracts';
import { GatewayClientError } from '@hi-harness/client-sdk';
import { useLocale } from '../../i18n/locale';
import { makeClientMessageId, useChatCoordinator } from '../../session/chat-coordinator';
import { isAuthError, useConnection } from '../../session/connection-manager';
import { useTheme } from '../../theme/theme';
import { AppBottomSheet, Button, FieldInput, IconButton, ListRow, SearchField } from '../../ui';
import {
  matchingAssistants,
  saveAssistant,
  validAssistantName,
  type AssistantDraft,
} from './assistant-manager';

export function AssistantManager({ visible, onClose }: { visible: boolean; onClose(): void }) {
  const { t } = useLocale();
  const {
    theme: { typography, colors },
  } = useTheme();
  const { client } = useChatCoordinator();
  const {
    session,
    selectAgent,
    refreshAgents,
    appState,
    handleAuthInvalidated,
    isNetworkOnline,
    isOfflineBrowsing,
  } = useConnection();
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState<AssistantDraft>();
  const [created, setCreated] = useState<AgentView>();
  const [error, setError] = useState<'conflict' | 'failed' | 'rejected'>();
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [stale, setStale] = useState(false);
  const serial = useRef(0);
  const writing = useRef(false);
  const online = !!session && !!client && !isOfflineBrowsing && isNetworkOnline;
  const agents = session?.agents ?? [];
  const rows = matchingAssistants(agents, query);
  const creating = draft?.kind === 'create';
  const valid = draft && validAssistantName(draft.name);
  const duplicate =
    draft &&
    agents.some(
      (agent) =>
        agent.name.toLowerCase() === draft.name.trim().toLowerCase() &&
        (draft.kind === 'create' || agent.agentId !== draft.agent.agentId),
    );
  const muted = [typography.subtext, { color: colors.inkSecondary }];
  const body = [typography.body, { color: colors.ink }];

  useLayoutEffect(() => {
    setPending(false);
    writing.current = false;
    if (!visible || !online) return;
    const id = ++serial.current;
    void refreshAgents().then((ok) => {
      if (id === serial.current) setStale(!ok);
    });
    return () => {
      serial.current++;
    };
  }, [online, visible, session?.epoch, refreshAgents]);

  function reset() {
    if (writing.current) return;
    if (uncertain && online) {
      const id = ++serial.current;
      void refreshAgents().then((ok) => {
        if (id === serial.current) setStale(!ok);
      });
    }
    setDraft(undefined);
    setCreated(undefined);
    setError(undefined);
    setUncertain(false);
  }
  function close() {
    serial.current++;
    setQuery('');
    if (!uncertain) reset();
    onClose();
  }
  function select(agentId: string) {
    if (writing.current || !online) return;
    close();
    void selectAgent(agentId);
  }
  async function save() {
    if (!draft || !valid || !online || !client || !session || writing.current) return;
    const id = ++serial.current;
    const active = () => id === serial.current && appState.isEpochCurrent(session.epoch);
    writing.current = true;
    setPending(true);
    setError(undefined);
    // Preserve the creation ID and its exact payload through retries and sheet dismissal.
    if (creating) setUncertain(true);
    try {
      const result = await saveAssistant(client, session.profile.accountId, draft, active);
      if (!active() || !result) return;
      setUncertain(false);
      if (result.conflict && draft.kind === 'rename') {
        setDraft({ ...draft, agent: result.agent });
        setError('conflict');
      } else {
        setQuery('');
        setDraft(undefined);
        if (creating) setCreated(result.agent);
      }
      const refreshed = await refreshAgents(result.agent);
      if (active()) setStale(!refreshed);
    } catch (reason) {
      if (!active()) return;
      if (isAuthError(reason)) void handleAuthInvalidated(session, reason.message);
      else if (reason instanceof GatewayClientError && [400, 403, 409].includes(reason.status)) {
        setUncertain(false);
        setError('rejected');
      } else if (!creating) setError('failed');
    } finally {
      if (active()) {
        writing.current = false;
        setPending(false);
      }
    }
  }

  return (
    <AppBottomSheet
      visible={visible}
      title={t(
        created
          ? 'assistants.created'
          : draft
            ? creating
              ? 'assistants.create'
              : 'assistants.rename'
            : 'settings.currentAssistant',
      )}
      onClose={close}
      onClosing={() => {
        serial.current++;
      }}
      onBack={draft || created ? reset : undefined}
    >
      <View style={styles.content}>
        {!online ? (
          <Text style={muted}>{t('assistants.offline')}</Text>
        ) : stale ? (
          <Text style={muted}>{t('common.refreshError')}</Text>
        ) : null}
        {created ? (
          <>
            <Text selectable style={body}>
              {created.name}
            </Text>
            <Text selectable style={muted}>
              {created.agentId}
            </Text>
            <Text style={muted}>{t('assistants.unchanged')}</Text>
            <Button
              label={t('assistants.switch')}
              disabled={!online || pending}
              onPress={() => select(created.agentId)}
            />
            <Button
              label={t('assistants.stay')}
              variant="outline"
              disabled={pending}
              onPress={close}
            />
          </>
        ) : draft ? (
          <>
            {draft.kind === 'rename' ? (
              <View style={[styles.original, { backgroundColor: colors.surfaceSubtle }]}>
                <Text selectable style={body}>
                  {draft.agent.name}
                </Text>
                <Text selectable style={muted}>
                  {draft.agent.agentId}
                </Text>
              </View>
            ) : null}
            <Text style={muted}>
              {t(creating ? 'assistants.createHint' : 'assistants.renameHint')}
            </Text>
            <FieldInput
              accessibilityLabel={t('assistants.name')}
              placeholder={t('assistants.name')}
              placeholderTextColor={colors.inkMuted}
              editable={online && !pending && !uncertain}
              value={draft.name}
              style={[styles.input, ...body, { borderColor: colors.border }]}
              onChangeText={(name) => {
                setDraft({ ...draft, name });
                setError(undefined);
              }}
            />
            {draft.name && !valid ? <Text style={muted}>{t('assistants.invalid')}</Text> : null}
            {duplicate ? <Text style={muted}>{t('assistants.duplicate')}</Text> : null}
            {error || (uncertain && !pending) ? (
              <Text
                accessibilityRole="alert"
                style={[typography.subtext, { color: colors.danger }]}
              >
                {t(`assistants.${error ?? 'uncertain'}`)}
              </Text>
            ) : null}
            <Button
              label={t(
                pending
                  ? 'common.loading'
                  : uncertain
                    ? 'common.retry'
                    : creating
                      ? 'assistants.create'
                      : 'common.save',
              )}
              disabled={
                !online ||
                !valid ||
                pending ||
                (draft.kind === 'rename' && draft.name.trim() === draft.agent.name)
              }
              onPress={() => void save()}
            />
            <Button
              label={t(uncertain ? 'assistants.review' : 'common.cancel')}
              variant="ghost"
              disabled={pending}
              onPress={reset}
            />
          </>
        ) : (
          <>
            <SearchField
              value={query}
              onChangeText={setQuery}
              placeholder={t('assistants.search')}
            />
            <Button
              label={t('assistants.create')}
              leadingIcon="plus"
              variant="outline"
              disabled={!online || pending}
              onPress={() =>
                setDraft({ kind: 'create', requestId: makeClientMessageId(), name: '' })
              }
            />
            {!rows.length ? <Text style={muted}>{t('assistants.empty')}</Text> : null}
            <View>
              {rows.map(({ agent, showId }, index) => (
                <ListRow
                  key={agent.agentId}
                  title={agent.name}
                  subtitle={showId ? agent.agentId : undefined}
                  selected={agent.agentId === session?.agentId}
                  showDivider={index < rows.length - 1}
                  onPress={online && !pending ? () => select(agent.agentId) : undefined}
                  trailing={
                    online && !pending ? (
                      <IconButton
                        icon="edit"
                        accessibilityLabel={t('assistants.renameLabel', {
                          name: showId ? agent.name + ' · ' + agent.agentId : agent.name,
                        })}
                        onPress={() => setDraft({ kind: 'rename', agent, name: agent.name })}
                      />
                    ) : undefined
                  }
                />
              ))}
            </View>
          </>
        )}
      </View>
    </AppBottomSheet>
  );
}

const styles = StyleSheet.create({
  content: { gap: 12 },
  input: { minHeight: 48, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12 },
  original: { gap: 5, padding: 12, borderRadius: 12 },
});
