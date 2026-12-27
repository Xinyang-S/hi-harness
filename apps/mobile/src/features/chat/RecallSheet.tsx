import { useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useLocale } from '../../i18n/locale';
import { useTheme } from '../../theme/theme';
import { AppBottomSheet, Button, FieldInput, MobileIcon } from '../../ui';
import { correctionText, matchingItems, memoryLabel, type RecallItem } from './run-recall';

export function RecallSheet({
  items,
  onAppend,
  onClose,
}: {
  items: readonly RecallItem[];
  onAppend?: ((body: string) => boolean) | undefined;
  onClose(): void;
}) {
  const { t } = useLocale();
  const {
    theme: { colors },
  } = useTheme();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<number>();
  const [editing, setEditing] = useState(false);
  const [correction, setCorrection] = useState('');
  const [include, setInclude] = useState(false);
  const [failed, setFailed] = useState(false);
  const appended = useRef(false);
  const matches = useMemo(() => matchingItems(items, query, t), [items, query, t]);
  const item = selected !== undefined ? items[selected] : undefined;
  const body = item ? correctionText(item, correction, include, t) : '';
  const label = [styles.label, { color: colors.inkStrong }];
  const hint = [styles.hint, { color: colors.inkMuted }];
  const text = [styles.body, { color: colors.ink }];
  const field = [
    styles.field,
    { backgroundColor: colors.surfaceSubtle, borderColor: colors.border, color: colors.ink },
  ];
  function back() {
    if (editing) setEditing(false);
    else {
      setSelected(undefined);
      setCorrection('');
      setInclude(false);
      setFailed(false);
    }
  }
  return (
    <AppBottomSheet
      visible
      title={t(editing ? 'recall.correct' : 'recall.title')}
      onClose={onClose}
      onBack={item ? back : undefined}
    >
      <View style={styles.content}>
        {!item ? (
          <>
            <Text style={hint}>{t('recall.snapshot')}</Text>
            <FieldInput
              style={field}
              value={query}
              onChangeText={setQuery}
              accessibilityLabel={t('recall.search')}
              placeholder={t('recall.search')}
              placeholderTextColor={colors.inkMuted}
              returnKeyType="search"
              clearButtonMode="while-editing"
            />
            {!matches.length && <Text style={hint}>{t('recall.empty')}</Text>}
            {matches.map(({ item: entry, index }) => (
              <Pressable
                key={index}
                accessibilityRole="button"
                onPress={() => setSelected(index)}
                style={({ pressed }) => [
                  styles.row,
                  { borderBottomColor: colors.border, opacity: pressed ? 0.65 : 1 },
                ]}
              >
                <View style={styles.preview}>
                  <Text style={hint}>{memoryLabel(entry, t)}</Text>
                  {entry.title ? (
                    <Text style={label} numberOfLines={2}>
                      {entry.title}
                    </Text>
                  ) : null}
                  <Text style={text} numberOfLines={3}>
                    {entry.excerpt}
                  </Text>
                </View>
                <MobileIcon name="chevron-right" color={colors.inkMuted} size={16} />
              </Pressable>
            ))}
          </>
        ) : (
          <>
            <Text style={hint}>{memoryLabel(item, t)}</Text>
            {item.title ? (
              <Text style={label} selectable>
                {item.title}
              </Text>
            ) : null}
            <Text style={text} selectable>
              {item.excerpt}
            </Text>
            {editing && onAppend ? (
              <>
                <Text style={hint}>{t('recall.draftHint')}</Text>
                <FieldInput
                  style={[field, styles.multiline]}
                  multiline
                  textAlignVertical="top"
                  accessibilityLabel={t('recall.correction')}
                  value={correction}
                  onChangeText={setCorrection}
                  placeholder={t('recall.correction')}
                  placeholderTextColor={colors.inkMuted}
                />
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityLabel={t('recall.include')}
                  aria-checked={include}
                  style={styles.toggle}
                  onPress={() => setInclude((value) => !value)}
                >
                  <MobileIcon
                    name={include ? 'check-circle' : 'circle'}
                    size={19}
                    color={colors.inkStrong}
                  />
                  <Text style={[label, styles.shrink]}>{t('recall.include')}</Text>
                </Pressable>
                {!!body && (
                  <View style={[styles.box, { backgroundColor: colors.surfaceSubtle }]}>
                    <Text style={hint}>{t('recall.addedText')}</Text>
                    <Text style={text} selectable>
                      {body}
                    </Text>
                  </View>
                )}
                {failed && (
                  <Text accessibilityRole="alert" style={[styles.body, { color: colors.danger }]}>
                    {t('recall.failed')}
                  </Text>
                )}
                <Button
                  fullWidth
                  label={t('recall.append')}
                  disabled={!body}
                  onPress={() => {
                    if (!body || appended.current) return;
                    appended.current = true;
                    if (onAppend(body)) onClose();
                    else {
                      appended.current = false;
                      setFailed(true);
                    }
                  }}
                />
              </>
            ) : (
              <>
                <Text style={hint}>{t('recall.snapshot')}</Text>
                {onAppend && (
                  <Button
                    variant="outline"
                    leadingIcon="edit"
                    label={t('recall.correct')}
                    onPress={() => setEditing(true)}
                  />
                )}
              </>
            )}
          </>
        )}
      </View>
    </AppBottomSheet>
  );
}

const styles = StyleSheet.create({
  content: { gap: 12, paddingBottom: 10 },
  label: { fontSize: 16, lineHeight: 22, fontWeight: '600' },
  hint: { fontSize: 14, lineHeight: 20 },
  body: { fontSize: 16, lineHeight: 23 },
  field: {
    minHeight: 44,
    borderWidth: 1,
    borderRadius: 12,
    fontSize: 16,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  multiline: { minHeight: 88, lineHeight: 22 },
  row: {
    minHeight: 50,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingBottom: 12,
  },
  preview: { flex: 1, gap: 5 },
  shrink: { flexShrink: 1 },
  toggle: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 },
  box: { padding: 13, borderRadius: 12, gap: 5 },
});
