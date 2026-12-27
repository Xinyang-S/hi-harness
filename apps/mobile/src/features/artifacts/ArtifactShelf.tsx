import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { ConversationArtifact } from '@hi-harness/contracts';
import { useLocale } from '../../i18n/locale';
import { useTheme } from '../../theme/theme';
import { useChatCoordinator } from '../../session/chat-coordinator';
import { useConnection } from '../../session/connection-manager';
import { AppBottomSheet, Button, ListRow, SearchField } from '../../ui';
import { filterArtifacts, maxFiles, prepareArchive, type PreparedArchive } from './artifact-shelf';
import { shareArchive } from './share-archive';

const pageSize = 12;

export function ArtifactShelf({
  items,
  conversationId,
  onClose,
  onOpen,
}: {
  items: readonly ConversationArtifact[];
  conversationId: string;
  onClose: () => void;
  onOpen: (item: ConversationArtifact) => void;
}) {
  const { t, language } = useLocale();
  const {
    theme: { colors },
  } = useTheme();
  const { client } = useChatCoordinator();
  const { isNetworkOnline, isOfflineBrowsing } = useConnection();
  const online = !!client && isNetworkOnline && !isOfflineBrowsing;
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [selection, setSelection] = useState<string[] | null>(null);
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [archive, setArchive] = useState<PreparedArchive>();
  const [busy, setBusy] = useState<'prepare' | 'share'>();
  const [error, setError] = useState('');
  const active = useRef<object | null>(null);
  const selected = useMemo(() => {
    const byId = new Map(items.map((item) => [item.id, item]));
    return selection?.flatMap((id) => byId.get(id) ?? []) ?? [];
  }, [selection, items]);
  const changed = selection !== null && selected.length !== selection.length;
  const filtered = useMemo(
    () => (selectedOnly ? selected : filterArtifacts(items, query)),
    [items, query, selectedOnly, selected],
  );
  const start = Math.min(page, Math.max(0, Math.ceil(filtered.length / pageSize) - 1)) * pageSize;
  const visible = filtered.slice(start, start + pageSize);
  const hint = [styles.detail, { color: colors.inkMuted }];

  // Invalidate any outstanding read or native availability check synchronously.
  const cancel = () => {
    active.current = null;
  };
  useLayoutEffect(() => {
    cancel();
    setBusy(undefined);
    setSelection(null);
    setSelectedOnly(false);
    setArchive(undefined);
    setError('');
    return cancel;
  }, [conversationId, client, online]);
  useLayoutEffect(() => {
    if (changed) {
      cancel();
      setBusy(undefined);
      setArchive(undefined);
      setSelection(selected.map((item) => item.id));
      setError(t('archive.changed'));
    }
    if (!selected.length) setSelectedOnly(false);
  }, [changed, selected, t]);

  function back() {
    cancel();
    setBusy(undefined);
    setError('');
    if (archive) setArchive(undefined);
    else if (!busy) {
      setSelectedOnly(false);
      setSelection(null);
    }
  }

  function toggle(item: ConversationArtifact) {
    if (active.current) return;
    if (!selection) {
      onOpen(item);
      return;
    }
    setError('');
    setSelection((previous) => {
      if (!previous) return previous;
      if (previous.includes(item.id)) return previous.filter((id) => id !== item.id);
      return previous.length >= maxFiles ? previous : [...previous, item.id];
    });
  }

  async function submit() {
    if (!client || !online || active.current || changed || !selected.length) return;
    const request = {};
    active.current = request;
    const current = () => active.current === request;
    setBusy(archive ? 'share' : 'prepare');
    setError('');
    try {
      if (archive) {
        await shareArchive(archive, t('archive.share'), current);
        return;
      }
      const result = await prepareArchive(
        selected,
        (id) => client.previewArtifact(conversationId, id),
        current,
      );
      if (!result || !current()) return;
      if ('archive' in result) setArchive(result.archive);
      else setError([result.title, t(`archive.${result.error}`)].filter(Boolean).join(' · '));
    } catch {
      if (current()) setError(t(archive ? 'archive.shareError' : 'archive.failed'));
    } finally {
      if (current()) {
        cancel();
        setBusy(undefined);
      }
    }
  }

  const count = selected.length + ' / ' + maxFiles;
  const bytes = (value: number) => t('archive.bytes', { value: value.toLocaleString(language) });
  return (
    <AppBottomSheet
      visible
      title={t(archive ? 'archive.review' : selection ? 'archive.pick' : 'chat.sheet.artifacts')}
      onBack={selection ? back : undefined}
      onClosing={cancel}
      onClose={() => {
        cancel();
        onClose();
      }}
    >
      <View style={styles.content}>
        {!!error && (
          <Text accessibilityRole="alert" style={[styles.detail, { color: colors.danger }]}>
            {error}
          </Text>
        )}
        {archive ? (
          <>
            <Text style={hint}>{t('archive.disclosure')}</Text>
            <Text style={[styles.title, { color: colors.inkStrong }]}>
              {t('archive.summary', {
                count: String(archive.files.length),
                size: bytes(archive.total),
              })}
            </Text>
            {archive.files.map((file) => (
              <View style={[styles.entry, { borderColor: colors.border }]} key={file.name}>
                <Text style={[styles.detail, { color: colors.inkStrong }]}>{file.name}</Text>
                <Text style={hint}>{bytes(file.bytes.length)}</Text>
              </View>
            ))}
            <Button
              fullWidth
              disabled={!!busy || !online || changed}
              label={t(busy ? 'common.loading' : 'archive.share')}
              leadingIcon="share"
              onPress={() => void submit()}
            />
            <Button variant="ghost" disabled={!!busy} label={t('archive.edit')} onPress={back} />
          </>
        ) : items.length ? (
          <>
            {online ? (
              selection ? (
                <>
                  <Text style={hint}>{t('archive.hint')}</Text>
                  <Button
                    disabled={!!busy || !selected.length || changed}
                    label={busy ? t('common.loading') : t('archive.review') + ' · ' + count}
                    onPress={() => void submit()}
                  />
                  {busy && <Button variant="ghost" label={t('common.cancel')} onPress={back} />}
                  {!busy && selected.length > 0 && (
                    <Button
                      size="pill-sm"
                      variant="ghost"
                      label={t(selectedOnly ? 'archive.everything' : 'archive.selected')}
                      onPress={() => {
                        setPage(0);
                        setQuery('');
                        setSelectedOnly(!selectedOnly);
                      }}
                    />
                  )}
                </>
              ) : (
                <Button
                  variant="outline"
                  label={t('archive.pick')}
                  onPress={() => setSelection([])}
                />
              )
            ) : (
              <Text style={hint}>{t('archive.offline')}</Text>
            )}
            {!busy && (
              <>
                {!selectedOnly && (
                  <SearchField
                    value={query}
                    onChangeText={(value) => {
                      setPage(0);
                      setQuery(value);
                    }}
                    placeholder={t('archive.search')}
                  />
                )}
                {!visible.length && <Text style={hint}>{t('archive.empty')}</Text>}
                {visible.map((item, index) => {
                  const chosen = selection?.includes(item.id) ?? false;
                  const full = selection?.length === maxFiles && !chosen;
                  const created = new Date(item.createdAt);
                  const when = Number.isFinite(created.getTime())
                    ? created.toLocaleString(language)
                    : '';
                  return (
                    <ListRow
                      key={item.id}
                      icon="file"
                      title={item.title}
                      subtitle={[when, item.summary || item.type].filter(Boolean).join(' · ')}
                      selected={chosen}
                      active={chosen}
                      showChevron={!selection}
                      showDivider={index + 1 < visible.length}
                      onPress={full ? undefined : () => toggle(item)}
                    />
                  );
                })}
                {filtered.length > pageSize && (
                  <View style={styles.controls}>
                    <Button
                      size="pill-sm"
                      variant="outline"
                      label={t('archive.prev')}
                      disabled={!start}
                      onPress={() => setPage(start / pageSize - 1)}
                    />
                    <Text style={hint}>
                      {start + 1}–{start + visible.length} / {filtered.length}
                    </Text>
                    <Button
                      size="pill-sm"
                      variant="outline"
                      label={t('archive.next')}
                      disabled={start + visible.length >= filtered.length}
                      onPress={() => setPage(start / pageSize + 1)}
                    />
                  </View>
                )}
              </>
            )}
          </>
        ) : (
          <Text style={hint}>{t('chat.artifactsEmpty')}</Text>
        )}
      </View>
    </AppBottomSheet>
  );
}

const styles = StyleSheet.create({
  content: { gap: 9, paddingBottom: 12 },
  detail: { fontSize: 14, lineHeight: 20 },
  title: { fontSize: 16, lineHeight: 23, fontWeight: '600' },
  entry: { gap: 2, borderBottomWidth: StyleSheet.hairlineWidth, paddingBottom: 8 },
  controls: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
});
