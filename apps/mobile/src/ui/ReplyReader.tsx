import { useMemo, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { visibleReplySections, type ReplySection } from '@hi-harness/client-sdk';
import { useLocale } from '../i18n/locale';
import { useTheme } from '../theme/theme';
import { AppBottomSheet } from './AppBottomSheet';
import { Button } from './Button';
import { replyOutline } from './markdown';

export function ReplyReader({
  blocks,
  links,
  render,
}: {
  blocks: Parameters<typeof replyOutline>[0];
  links: Parameters<typeof replyOutline>[1];
  render(section: ReplySection): ReactNode;
}) {
  const { t } = useLocale();
  const { theme } = useTheme();
  const outline = useMemo(() => replyOutline(blocks, links), [blocks, links]);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<ReplySection>();
  const [folded, setFolded] = useState(new Set<number>());
  if (!outline.length) return null;
  const index = outline.findIndex(
    (section) => section.index === selected?.index && section.label === selected.label,
  );
  const active = outline[index];
  const title = t('sections.contents', { count: String(outline.length) });
  const visible = visibleReplySections(outline, folded);
  const label = (section: ReplySection) => section.label || t('sections.untitled');
  function toggle(id: number) {
    setFolded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  return (
    <>
      <Button
        label={title}
        size="pill-sm"
        variant="outline"
        style={{ alignSelf: 'flex-start' }}
        onPress={() => setOpen(true)}
      />
      {open && (
        <AppBottomSheet
          visible
          title={active ? label(active) : title}
          scrollKey={active?.index ?? 'contents'}
          onBack={active ? () => setSelected(undefined) : undefined}
          onClose={() => {
            setOpen(false);
            setSelected(undefined);
          }}
        >
          {active ? (
            <View style={styles.reading}>
              <View style={styles.controls}>
                <Button
                  size="pill-sm"
                  variant="secondary"
                  disabled={index === 0}
                  label={t('sections.previous')}
                  onPress={() => setSelected(outline[index - 1])}
                />
                <Text style={[theme.typography.meta, { color: theme.colors.inkMuted }]}>
                  {index + 1} / {outline.length}
                </Text>
                <Button
                  size="pill-sm"
                  variant="secondary"
                  disabled={index === outline.length - 1}
                  label={t('sections.next')}
                  onPress={() => setSelected(outline[index + 1])}
                />
              </View>
              {render(active)}
              <Button
                size="pill-sm"
                variant="secondary"
                label={title}
                onPress={() => setSelected(undefined)}
              />
            </View>
          ) : (
            visible.map((section) => {
              const branch = outline[outline.indexOf(section) + 1];
              const hasChildren = branch && branch.depth > section.depth;
              const expanded = !folded.has(section.index);
              return (
                <View
                  key={section.index}
                  style={[
                    styles.row,
                    { paddingLeft: section.depth * 12, borderColor: theme.colors.border },
                  ]}
                >
                  <Pressable
                    accessibilityRole="button"
                    style={styles.title}
                    onPress={() => setSelected(section)}
                  >
                    <Text
                      style={[
                        theme.typography.body,
                        {
                          color: theme.colors.inkStrong,
                          fontWeight: section.depth === 0 ? '600' : '400',
                        },
                      ]}
                    >
                      {label(section)}
                    </Text>
                  </Pressable>
                  {hasChildren && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ expanded }}
                      accessibilityLabel={t(expanded ? 'sections.collapse' : 'sections.expand', {
                        label: label(section),
                      })}
                      onPress={() => toggle(section.index)}
                      style={styles.toggle}
                    >
                      <Text style={[theme.typography.body, { color: theme.colors.ink }]}>
                        {expanded ? '−' : '+'}
                      </Text>
                    </Pressable>
                  )}
                </View>
              );
            })
          )}
        </AppBottomSheet>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  reading: { gap: 14 },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  title: { flex: 1, minHeight: 46, paddingVertical: 10, justifyContent: 'center' },
  toggle: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});
