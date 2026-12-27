import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import {
  MessageQuoteInputSchema,
  type ChatMessage,
  type MessageQuoteInput,
} from '@hi-harness/contracts';
import { useLocale } from '../../i18n/locale';
import { useTheme } from '../../theme/theme';
import { AppBottomSheet, Button, IconButton, ListRow, SearchField } from '../../ui';
import {
  copyMessageText,
  indexPassage,
  passagePages,
  selectLine,
  type LineSelection,
} from './passage';

const pageSize = 6;
type Panel = 'actions' | 'lines' | 'review' | 'whole';

function Pages({
  page,
  total,
  onChange,
}: {
  page: number;
  total: number;
  onChange(next: number): void;
}) {
  const { t } = useLocale();
  const { theme } = useTheme();
  if (total < 2) return null;
  return (
    <View style={styles.bar}>
      <IconButton
        icon="chevron-left"
        accessibilityLabel={t('passage.previous')}
        disabled={page === 0}
        onPress={() => onChange(page - 1)}
      />
      <Text style={[theme.typography.subtext, { color: theme.colors.inkSecondary }]}>
        {page + 1} / {total}
      </Text>
      <IconButton
        icon="chevron-right"
        accessibilityLabel={t('passage.next')}
        disabled={page + 1 >= total}
        onPress={() => onChange(page + 1)}
      />
    </View>
  );
}

export function MessageActionsSheet({
  message,
  quotable,
  replacing,
  onQuote,
  onCopied,
  onClose,
}: {
  message: ChatMessage;
  quotable: boolean;
  replacing: boolean;
  onQuote(input: MessageQuoteInput, text: string): void;
  onCopied(): void;
  onClose(): void;
}) {
  const { t } = useLocale();
  const { theme } = useTheme();
  const { colors, typography } = theme;
  const [panel, setPanel] = useState<Panel>('actions');
  const [selection, setSelection] = useState<LineSelection>();
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(0);
  const [previewPage, setPreviewPage] = useState(0);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const active = useRef(true);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const fullText = message.text || message.quote?.text || '';
  const picking = panel === 'lines' || panel === 'review';
  const index = useMemo(() => (picking ? indexPassage(fullText) : undefined), [fullText, picking]);
  const matches = useMemo(() => index?.search(filter), [filter, index]);
  const count = matches?.length ?? index?.count ?? 0;
  const start = page * pageSize;
  const selected = selection && index ? index.read(selection.first, selection.last) : '';
  const first = selection?.first ?? 0;
  const last = selection?.last ?? first;
  const range = first === last ? String(first + 1) : first + 1 + '–' + (last + 1);
  const whole = { mode: 'message', messageId: message.id } as const;
  const review = panel === 'whole' ? fullText : selected;
  const pages = useMemo(
    () => (panel === 'review' || panel === 'whole' ? passagePages(review) : []),
    [panel, review],
  );
  const quote =
    panel === 'whole'
      ? whole
      : panel === 'review'
        ? MessageQuoteInputSchema.safeParse({
            mode: 'selection',
            messageId: message.id,
            text: review,
          }).data
        : undefined;
  const muted = [typography.subtext, { color: colors.inkSecondary }];
  const go = (next: Panel) => {
    setFailed(false);
    setPreviewPage(0);
    setPanel(next);
  };
  const copy = async (text: string) => {
    if (busy || !active.current) return;
    setBusy(true);
    const ok = await copyMessageText(text, Clipboard.setStringAsync);
    if (!active.current) return;
    setBusy(false);
    if (ok) onCopied();
    else setFailed(true);
  };
  return (
    <AppBottomSheet
      visible
      title={t(
        panel === 'actions'
          ? 'chat.sheet.messageActions'
          : panel === 'lines'
            ? 'passage.select'
            : 'passage.review',
      )}
      onClose={onClose}
      onClosing={() => {
        active.current = false;
      }}
      onBack={
        panel === 'actions' || busy ? undefined : () => go(panel === 'review' ? 'lines' : 'actions')
      }
    >
      {failed ? (
        <Text accessibilityRole="alert" style={[typography.subtext, { color: colors.danger }]}>
          {t('chat.copyFailed')}
        </Text>
      ) : null}
      {panel === 'actions' ? (
        <>
          {quotable ? (
            <ListRow
              title={t('chat.sheet.quoteMessage')}
              icon="quote"
              showDivider
              onPress={
                busy ? undefined : () => (replacing ? go('whole') : onQuote(whole, fullText))
              }
            />
          ) : null}
          {message.text.trim() ? (
            <ListRow
              title={t('passage.select')}
              icon="edit"
              showChevron
              showDivider
              onPress={busy ? undefined : () => go('lines')}
            />
          ) : null}
          <ListRow
            title={t('chat.sheet.copyText')}
            icon="copy"
            onPress={!fullText || busy ? undefined : () => void copy(fullText)}
          />
        </>
      ) : panel === 'lines' && index ? (
        <View style={styles.panel}>
          <SearchField
            value={filter}
            placeholder={t('passage.search')}
            onChangeText={(value) => {
              setFilter(value);
              setPage(0);
            }}
          />
          <Text style={muted}>{t('passage.hint')}</Text>
          <View style={styles.bar}>
            <Button
              size="pill-sm"
              disabled={!selected.trim()}
              label={selection ? t('passage.reviewLines', { range }) : t('passage.review')}
              onPress={() => go('review')}
            />
            {selection ? (
              <Button
                variant="ghost"
                size="pill-sm"
                label={t('passage.clear')}
                onPress={() => setSelection(undefined)}
              />
            ) : null}
          </View>
          <Pages page={page} total={Math.ceil(count / pageSize)} onChange={setPage} />
          {count ? (
            <View>
              {Array.from({ length: Math.min(pageSize, count - start) }, (_, i) => {
                const row = matches ? matches[start + i]! : start + i;
                const line = index.read(row);
                const marked = !!selection && row >= first && row <= last;
                return (
                  <Pressable
                    key={row}
                    accessibilityRole="button"
                    accessibilityState={{ selected: marked }}
                    style={[
                      styles.line,
                      {
                        backgroundColor: marked ? colors.drawerActive : colors.sheet,
                        borderLeftColor: marked ? colors.calloutBar : 'transparent',
                      },
                    ]}
                    onPress={() => setSelection((prev) => selectLine(prev, row))}
                  >
                    <Text style={[typography.meta, { color: colors.inkSecondary }]}>{row + 1}</Text>
                    <Text
                      numberOfLines={3}
                      style={[typography.body, styles.text, { color: colors.ink }]}
                    >
                      {line.trim() ? line.slice(0, 512) : t('passage.blank')}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : (
            <Text style={muted}>{t('passage.none')}</Text>
          )}
        </View>
      ) : (
        <View style={styles.panel}>
          {panel === 'review' ? (
            <Text style={muted}>{t('passage.reviewLines', { range })}</Text>
          ) : null}
          {quotable && !quote ? <Text style={muted}>{t('passage.long')}</Text> : null}
          {quotable && quote ? (
            <Button
              label={t(replacing ? 'passage.replace' : 'passage.quote')}
              disabled={busy}
              onPress={() => onQuote(quote, review)}
            />
          ) : null}
          <Button
            label={t('chat.sheet.copyText')}
            disabled={busy}
            variant="outline"
            onPress={() => void copy(review)}
          />
          <Pages page={previewPage} total={pages.length} onChange={setPreviewPage} />
          <Text
            selectable
            style={[
              typography.body,
              styles.preview,
              { color: colors.ink, backgroundColor: colors.surfaceSubtle },
            ]}
          >
            {pages[previewPage]}
          </Text>
        </View>
      )}
    </AppBottomSheet>
  );
}

const styles = StyleSheet.create({
  panel: { gap: 10 },
  bar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  line: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    padding: 9,
    gap: 12,
    minHeight: 44,
    borderLeftWidth: 3,
  },
  text: { flex: 1 },
  preview: { padding: 12, borderRadius: 10 },
});
