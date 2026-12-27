import { useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { SidechatSummary, SidechatWorkspace } from '@hi-harness/contracts';
import { useLocale } from '../../i18n/locale';
import { useTheme } from '../../theme/theme';
import { useConnection } from '../../session/connection-manager';
import { useChatCoordinator } from '../../session/chat-coordinator';
import { AppBottomSheet, Button, FieldInput, MobileIcon } from '../../ui';
import type { Project } from '../chat/sidechats';
import {
  currentState,
  handoffRows,
  handoffView,
  receiptStates,
  receiptTime,
  type HandoffRow,
  type ReceiptState,
} from './handoff-review';

const pageSize = 12;
export function HandoffSheet({
  workspace,
  project,
  onClose,
  onOpen,
  onMain,
}: {
  workspace: SidechatWorkspace | null;
  project: Project | undefined;
  onClose(): void;
  onOpen(item: SidechatSummary): void;
  onMain(): void;
}) {
  const { t } = useLocale();
  const {
    theme: { colors },
  } = useTheme();
  const { isOfflineBrowsing, isNetworkOnline } = useConnection();
  const { client, sidechatPaging, loadMoreSidechats, refreshWorkspaceLists } = useChatCoordinator();
  const [query, setQuery] = useState('');
  const [state, setState] = useState<ReceiptState | null>(null);
  const [page, setPage] = useState(0);
  const [selection, setSelection] = useState<string>();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const rows = useMemo(() => handoffRows(workspace, project), [workspace, project]);
  const { items, counts } = useMemo(() => handoffView(rows, query, state), [rows, query, state]);
  const selected = rows.find((row) => row.item.conversationId === selection);
  const start = Math.min(page, Math.max(0, Math.ceil(items.length / pageSize) - 1)) * pageSize;
  const visible = items.slice(start, start + pageSize);
  const offline = !client || isOfflineBrowsing || !isNetworkOnline;
  const { active, archived } = sidechatPaging;
  const failed = !!(active.failed || archived.failed);
  const loading = busy || active.pending || archived.pending || false;
  const hint = [styles.hint, { color: colors.inkMuted }];
  const label = [styles.label, { color: colors.inkStrong }];
  async function request(archived?: boolean) {
    if (offline || loading || lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      if (archived === undefined) {
        setPage(0);
        await refreshWorkspaceLists();
      } else await loadMoreSidechats(archived);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <AppBottomSheet
      visible
      title={t(selection ? 'handoff.details' : 'handoff.title')}
      onClose={onClose}
      onBack={selection ? () => setSelection(undefined) : undefined}
    >
      <View style={styles.content}>
        {offline && <Text style={hint}>{t('handoff.cached')}</Text>}
        {!offline && failed && (
          <Text accessibilityRole="alert" style={[styles.hint, { color: colors.danger }]}>
            {t('handoff.partial')}
          </Text>
        )}
        {selection ? (
          selected ? (
            <HandoffDetails row={selected} onOpen={() => onOpen(selected.item)} onMain={onMain} />
          ) : (
            <Text style={hint}>{t('handoff.changed')}</Text>
          )
        ) : (
          <>
            <Text style={hint}>
              {project ? project.name + ' · ' : ''}
              {t('handoff.scope')}
            </Text>
            <FieldInput
              style={[
                styles.field,
                {
                  color: colors.ink,
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.border,
                },
              ]}
              placeholder={t('handoff.search')}
              placeholderTextColor={colors.inkMuted}
              accessibilityLabel={t('handoff.search')}
              value={query}
              onChangeText={(text) => {
                setPage(0);
                setQuery(text);
              }}
              autoCapitalize="none"
              clearButtonMode="while-editing"
            />
            <View style={styles.filters}>
              {receiptStates.map((status) => {
                const chosen = state === status;
                const color = chosen ? colors.primaryButtonText : colors.ink;
                return (
                  <Pressable
                    key={status}
                    accessibilityRole="button"
                    accessibilityState={{ selected: chosen }}
                    accessibilityLabel={t(`handoff.${status}`) + ' · ' + counts[status]}
                    onPress={() => {
                      setPage(0);
                      setState(chosen ? null : status);
                    }}
                    style={[
                      styles.filter,
                      { backgroundColor: chosen ? colors.primaryButton : colors.surfaceSubtle },
                    ]}
                  >
                    <Text style={[styles.count, { color }]}>{counts[status]}</Text>
                    <Text style={[styles.filterText, { color }]}>{t(`handoff.${status}`)}</Text>
                  </Pressable>
                );
              })}
            </View>
            {workspace?.pendingOrigins ? (
              <Text style={hint}>{t('chat.sidechat.unverified')}</Text>
            ) : null}
            {visible.length === 0 ? <Text style={hint}>{t('handoff.empty')}</Text> : null}
            {visible.map(({ item, source, receipt }) => (
              <Pressable
                key={item.conversationId}
                accessibilityRole="button"
                onPress={() => setSelection(item.conversationId)}
                style={({ pressed }) => [
                  styles.row,
                  { borderColor: colors.border, opacity: pressed ? 0.6 : 1 },
                ]}
              >
                <View style={styles.main}>
                  <Text style={label} numberOfLines={2}>
                    {item.title || t('chat.sidechat.untitled')}
                  </Text>
                  <Text style={hint}>
                    {[source, currentState(item, t), item.archived ? t('nav.archived') : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </View>
                <Text
                  style={[
                    styles.receipt,
                    { color: receipt.status === 'reported' ? colors.success : colors.inkSecondary },
                  ]}
                >
                  {t(`handoff.${receipt.status}`)}
                </Text>
                <MobileIcon name="chevron-right" size={15} color={colors.inkMuted} />
              </Pressable>
            ))}
            {items.length > pageSize && (
              <View style={styles.paging}>
                <Button
                  variant="outline"
                  label={t('handoff.prev')}
                  disabled={!start}
                  onPress={() => setPage(start / pageSize - 1)}
                />
                <Text style={hint}>
                  {start + 1}–{start + visible.length} / {items.length}
                </Text>
                <Button
                  variant="outline"
                  label={t('handoff.next')}
                  disabled={start + visible.length >= items.length}
                  onPress={() => setPage(start / pageSize + 1)}
                />
              </View>
            )}
            {!offline && (
              <>
                {([false, true] as const).map((flag) => {
                  const status = flag ? archived : active;
                  if (!status.cursor && !status.failed) return null;
                  return (
                    <Button
                      key={String(flag)}
                      variant="outline"
                      disabled={loading}
                      onPress={() => void request(flag)}
                      label={t(flag ? 'chat.sidechat.moreArchived' : 'chat.sidechat.more')}
                    />
                  );
                })}
                <Button
                  variant="ghost"
                  disabled={loading}
                  label={t(loading ? 'common.loading' : 'handoff.refresh')}
                  onPress={() => void request()}
                />
              </>
            )}
          </>
        )}
      </View>
    </AppBottomSheet>
  );
}

function HandoffDetails({
  row,
  onOpen,
  onMain,
}: {
  row: HandoffRow;
  onOpen(): void;
  onMain(): void;
}) {
  const { item, source, receipt, folder } = row;
  const { t, language } = useLocale();
  const {
    theme: { colors },
  } = useTheme();
  const label = [styles.label, { color: colors.inkStrong }];
  const hint = [styles.hint, { color: colors.inkMuted }];
  const value = [styles.body, { color: colors.ink }];
  return (
    <>
      <Text style={[styles.heading, { color: colors.inkStrong }]}>
        {item.title || t('chat.sidechat.untitled')}
      </Text>
      <View style={[styles.box, { backgroundColor: colors.surfaceSubtle }]}>
        <Text style={label}>{t(`handoff.${receipt.status}`)}</Text>
        <Text style={value}>{t(`handoff.${receipt.status}Hint`)}</Text>
        {receipt.status !== 'pending' && (
          <>
            <Text style={hint}>{t('handoff.turn')}</Text>
            <Text selectable style={value}>
              {receipt.turnId}
            </Text>
            <Text style={hint}>{t('handoff.receivedAt')}</Text>
            <Text style={value}>{receiptTime(receipt.receivedAt, language)}</Text>
          </>
        )}
        {receipt.status === 'reported' && (
          <>
            <Text style={hint}>{t('handoff.reportedAt')}</Text>
            <Text style={value}>{receiptTime(receipt.reportedAt, language)}</Text>
          </>
        )}
      </View>
      <Text style={hint}>{t('handoff.caution')}</Text>
      <View style={styles.section}>
        <Text style={label}>{t('handoff.current')}</Text>
        <Text style={value}>
          {[currentState(item, t), item.archived ? t('nav.archived') : null]
            .filter(Boolean)
            .join(' · ')}
        </Text>
        <Text style={hint}>
          {[source, item.profileId !== source ? item.profileId : null, folder]
            .filter(Boolean)
            .join(' · ')}
        </Text>
        {!!item.updatedAt && <Text style={hint}>{receiptTime(item.updatedAt, language)}</Text>}
        {!!item.summaryLine && (
          <Text style={value} selectable>
            {item.summaryLine}
          </Text>
        )}
      </View>
      <Button fullWidth label={t('handoff.open')} onPress={onOpen} />
      <Button variant="outline" label={t('nav.mainChat')} onPress={onMain} />
    </>
  );
}

const styles = StyleSheet.create({
  content: { gap: 12, paddingBottom: 10 },
  heading: { fontSize: 20, lineHeight: 26, fontWeight: '600' },
  label: { fontSize: 15, lineHeight: 21, fontWeight: '600' },
  hint: { fontSize: 13, lineHeight: 19 },
  body: { fontSize: 15, lineHeight: 22 },
  field: {
    minHeight: 44,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
  },
  filters: { flexDirection: 'row', gap: 7 },
  filter: {
    borderRadius: 12,
    paddingVertical: 11,
    paddingHorizontal: 4,
    alignItems: 'center',
    flex: 1,
    gap: 3,
  },
  count: { fontSize: 21, fontWeight: '600', fontVariant: ['tabular-nums'] },
  filterText: { fontSize: 13, lineHeight: 17, textAlign: 'center' },
  main: { flex: 1, gap: 4 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  receipt: { fontSize: 13, fontWeight: '500', maxWidth: '32%' },
  box: { borderRadius: 14, padding: 14, gap: 7 },
  section: { gap: 6 },
  paging: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
  },
});
