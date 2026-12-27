import { useMemo, useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';
import {
  filterDelimitedRows,
  parseDelimitedArtifact,
  type DelimitedTable,
} from '@hi-harness/client-sdk';
import type { ConversationArtifact } from '@hi-harness/contracts';
import { useTheme } from '../../theme/theme';
import { useLocale } from '../../i18n/locale';
import { IconButton, SearchField, UnderlineTabs } from '../../ui';

function Source({ content }: { content: string }) {
  const { theme } = useTheme();
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: theme.colors.surfaceSubtle, borderColor: theme.colors.border },
      ]}
    >
      <Text style={[styles.code, { color: theme.colors.inkStrong }]} selectable>
        {content}
      </Text>
    </View>
  );
}

export function TextArtifactPreview({
  artifact,
  content,
}: {
  artifact: ConversationArtifact;
  content: string;
}) {
  const { theme } = useTheme();
  const { t } = useLocale();
  const table = useMemo(() => parseDelimitedArtifact(artifact, content), [artifact, content]);
  if (!table) return <Source content={content} />;
  if (table.kind !== 'table') {
    return (
      <>
        <Text style={[theme.typography.subtext, { color: theme.colors.inkSecondary }]}>
          {t(table.kind === 'limit' ? 'sheet.limit' : 'sheet.invalid')}
        </Text>
        <Source content={content} />
      </>
    );
  }
  return <Sheet table={table} content={content} />;
}

function Sheet({ table, content }: { table: DelimitedTable; content: string }) {
  const { theme } = useTheme();
  const { t } = useLocale();
  const [mode, setMode] = useState<'table' | 'source'>('table');
  const [header, setHeader] = useState(table.rows.length > 1);
  const [query, setQuery] = useState('');
  const [position, setPosition] = useState(0);
  const indices = useMemo(() => filterDelimitedRows(table, query, header), [table, query, header]);
  const index = indices[position];
  const first = header ? table.rows[0] : undefined;
  const muted = [theme.typography.subtext, { color: theme.colors.inkSecondary }];
  return (
    <>
      <UnderlineTabs<'table' | 'source'>
        tabs={[
          { id: 'table', label: t('sheet.table') },
          { id: 'source', label: t('sheet.source') },
        ]}
        value={mode}
        onChange={setMode}
      />
      {mode === 'source' ? (
        <Source content={content} />
      ) : (
        <>
          <View style={styles.line}>
            <Text style={muted}>
              {t('sheet.size', {
                rows: String(table.rows.length),
                columns: String(table.columnCount),
              })}
            </Text>
            {table.rows.length > 1 ? (
              <View style={styles.line}>
                <Text style={muted}>{t('sheet.header')}</Text>
                <Switch
                  accessibilityLabel={t('sheet.header')}
                  value={header}
                  onValueChange={(value) => {
                    setHeader(value);
                    setPosition(0);
                  }}
                />
              </View>
            ) : null}
          </View>
          <SearchField
            value={query}
            placeholder={t('sheet.filter')}
            onChangeText={(value) => {
              setQuery(value);
              setPosition(0);
            }}
          />
          {index === undefined ? (
            <Text accessibilityLiveRegion="polite" style={muted}>
              {t('sheet.none')}
            </Text>
          ) : (
            <>
              <View style={styles.line}>
                <Text style={[theme.typography.title, { color: theme.colors.inkStrong }]}>
                  {t('sheet.row', { number: String(index + 1) })}
                </Text>
                <View style={styles.line}>
                  <IconButton
                    icon="chevron-left"
                    accessibilityLabel={t('sheet.previous')}
                    disabled={position === 0}
                    onPress={() => setPosition(position - 1)}
                  />
                  <Text accessibilityLiveRegion="polite" style={muted}>
                    {t('sheet.position', {
                      position: String(position + 1),
                      total: String(indices.length),
                    })}
                  </Text>
                  <IconButton
                    icon="chevron-right"
                    accessibilityLabel={t('sheet.next')}
                    disabled={position + 1 >= indices.length}
                    onPress={() => setPosition(position + 1)}
                  />
                </View>
              </View>
              <View key={index} style={[styles.card, { borderColor: theme.colors.border }]}>
                {Array.from({ length: table.columnCount }, (_, column) => {
                  const name = first?.[column];
                  const cell = table.rows[index]?.[column];
                  return (
                    <View
                      key={column}
                      style={[
                        styles.field,
                        column > 0 && {
                          borderTopColor: theme.colors.border,
                          borderTopWidth: StyleSheet.hairlineWidth,
                          paddingTop: 12,
                        },
                      ]}
                    >
                      <Text style={muted} selectable>
                        {name?.trim() ? name : t('sheet.column', { number: String(column + 1) })}
                      </Text>
                      {cell ? (
                        <Text
                          style={[theme.typography.body, { color: theme.colors.inkStrong }]}
                          selectable
                        >
                          {cell}
                        </Text>
                      ) : (
                        <Text style={[muted, styles.placeholder]}>
                          {t(cell === undefined ? 'sheet.missing' : 'sheet.empty')}
                        </Text>
                      )}
                    </View>
                  );
                })}
              </View>
            </>
          )}
        </>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  card: { padding: 14, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, gap: 12 },
  code: { fontFamily: 'Courier', fontSize: 12.5, lineHeight: 19 },
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  field: { gap: 4 },
  placeholder: { fontStyle: 'italic' },
});
