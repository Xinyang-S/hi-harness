import { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { RuntimeModelSelection } from '@hi-harness/contracts';
import { ModelPickerSheet, useModelLabel } from './ModelPickerSheet';
import { useModelCatalog } from './useModelCatalog';
import { chooseDraftModel } from './model-selection';
import { makeClientMessageId, useChatCoordinator } from '../../session/chat-coordinator';
import { AppBar, AppBottomSheet, Button, IconButton, ListRow, Screen } from '../../ui';
import { useTheme } from '../../theme/theme';
import { useLocale } from '../../i18n/locale';
import { RuntimeIcon } from './RuntimeIcon';
import { folderPaths, folderLabel } from './sidechat-folders';
import { harnessSubtitle } from './chat-projection';
import { canStart, harnessName, sidechatProfiles, type FirstTurn } from './sidechats';

export function NewSidechatScreen({
  folderId,
  chooseHarness,
  onBack,
  onCreated,
}: {
  folderId: string | undefined;
  chooseHarness: boolean;
  onBack(): void;
  onCreated(conversationId: string, title: string): void;
}) {
  const { t } = useLocale();
  const { theme } = useTheme();
  const { client, sidechats, profiles, createSidechat, refreshWorkspaceLists } =
    useChatCoordinator();
  const choices = useMemo(
    () => sidechatProfiles(profiles, sidechats?.sources),
    [profiles, sidechats?.sources],
  );
  const [profileId, setProfileId] = useState<string>();
  const profile = profileId
    ? choices.find((p) => p.profileId === profileId)
    : choices.find(canStart);
  const currentId = profile?.profileId;
  const paths = useMemo(() => folderPaths(sidechats?.folders ?? []), [sidechats?.folders]);
  const [folder, setFolder] = useState(folderId);
  const project = sidechats?.folders.find((f) => f.id === folder);
  const [picker, setPicker] = useState<'profile' | 'model' | 'project' | undefined>(
    chooseHarness ? 'profile' : undefined,
  );
  const catalog = useModelCatalog(client, currentId);
  const labels = useModelLabel();
  const [selected, setSelected] = useState<{ profileId: string; model: RuntimeModelSelection }>();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef<FirstTurn | null>(null);
  const inFlight = useRef(false);
  useEffect(
    () => () => {
      inFlight.current = false;
    },
    [],
  );
  const ready = catalog.status === 'ready';
  const draft = chooseDraftModel(
    catalog.items,
    selected?.profileId === currentId ? selected?.model : undefined,
  );
  const stale = ready && !draft && (!!selected || catalog.items.length > 0);
  const unavailable =
    !client ||
    !profile ||
    !canStart(profile) ||
    catalog.status === 'failed' ||
    stale ||
    (ready && !draft && profile.kind === 'pi');
  const disabled = busy || unavailable || !text.trim() || !ready;
  async function submit() {
    if (disabled || inFlight.current || !currentId) return;
    inFlight.current = true;
    setBusy(true);
    setFailed(false);
    const input = pending.current ?? {
      profileId: currentId,
      text: text.trim(),
      project,
      model: draft?.selection,
      clientConversationId: makeClientMessageId(),
      clientMessageId: makeClientMessageId(),
    };
    pending.current = input;
    try {
      const created = await createSidechat(input, () => inFlight.current);
      if (created && inFlight.current) onCreated(created.conversationId, created.title);
    } catch {
      if (inFlight.current) setFailed(true);
    } finally {
      if (inFlight.current) setBusy(false);
      inFlight.current = false;
    }
  }

  const titles = {
    profile: t('chat.sheet.harness'),
    model: t('chat.sheet.model'),
    project: t('chat.sidechat.project'),
  };
  return (
    <Screen
      keyboardAvoiding
      header={
        <AppBar
          title={t('chat.sidechat.new')}
          left={
            <IconButton
              icon="chevron-left"
              accessibilityLabel={t('common.back')}
              onPress={onBack}
            />
          }
        />
      }
    >
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <ListRow
          icon="folder"
          title={titles.project}
          trailingText={folderLabel(paths, project?.id ?? null) ?? t('chat.sidechat.noProject')}
          showChevron
          showDivider
          onPress={busy ? undefined : () => setPicker('project')}
        />
        <ListRow
          leading={profile ? <RuntimeIcon kind={profile.kind} /> : undefined}
          icon="harness"
          title={titles.profile}
          trailingText={profile ? harnessName(profile.kind) : '—'}
          subtitle={profile ? harnessSubtitle(profile) : undefined}
          showChevron
          showDivider
          onPress={busy ? undefined : () => setPicker('profile')}
        />
        <ListRow
          icon="model"
          title={titles.model}
          subtitle={
            draft?.model.sourceName ||
            draft?.model.accountProviderId ||
            draft?.model.configurationId
          }
          trailingText={
            draft
              ? labels.title(draft.selection, draft.model.name)
              : catalog.status === 'loading'
                ? t('common.loading')
                : stale
                  ? t('model.unavailable')
                  : t('chat.sidechat.defaultModel')
          }
          showChevron={Boolean(currentId)}
          onPress={
            busy || !currentId
              ? undefined
              : () => {
                  // A reordered workspace must not move this draft to a different harness.
                  setProfileId(currentId);
                  setPicker('model');
                }
          }
        />
        <TextInput
          multiline
          textAlignVertical="top"
          editable={!busy}
          placeholder={t('chat.sidechat.prompt')}
          placeholderTextColor={theme.colors.inkMuted}
          accessibilityLabel={t('chat.sidechat.prompt')}
          value={text}
          onChangeText={(next) => {
            pending.current = null;
            setText(next);
            setFailed(false);
          }}
          style={[
            styles.input,
            theme.typography.body,
            {
              backgroundColor: theme.colors.composer,
              borderColor: theme.colors.border,
              color: theme.colors.inkStrong,
            },
          ]}
        />
        {(failed || unavailable) && (
          <View style={styles.error}>
            <Text
              accessibilityRole="alert"
              style={[theme.typography.subtext, { color: theme.colors.danger }]}
            >
              {t(
                failed
                  ? 'chat.sidechat.createFailed'
                  : stale
                    ? 'model.stale'
                    : 'chat.sidechat.noHarness',
              )}
            </Text>
            {unavailable && (
              <Button
                label={t('common.retry')}
                variant="outline"
                onPress={() => {
                  void refreshWorkspaceLists();
                  catalog.retry();
                }}
              />
            )}
          </View>
        )}
        <Button
          label={busy ? t('common.loading') : t('chat.action.send')}
          fullWidth
          disabled={disabled}
          onPress={() => void submit()}
        />
      </ScrollView>
      {picker === 'model' && currentId ? (
        <ModelPickerSheet
          key={currentId}
          catalog={catalog}
          current={draft?.selection}
          onClose={() => setPicker(undefined)}
          onApply={(model) => {
            pending.current = null;
            setSelected({ profileId: currentId, model });
            setFailed(false);
            return true;
          }}
        />
      ) : null}
      {picker && picker !== 'model' && (
        <AppBottomSheet visible title={titles[picker]} onClose={() => setPicker(undefined)}>
          {picker === 'project' && (
            <>
              <ListRow
                title={t('chat.sidechat.noProject')}
                selected={!project}
                onPress={() => {
                  pending.current = null;
                  setFolder(undefined);
                  setPicker(undefined);
                }}
              />
              {sidechats?.folders.map((f) => (
                <ListRow
                  key={f.id}
                  title={folderLabel(paths, f.id) ?? f.name}
                  selected={f.id === project?.id}
                  onPress={() => {
                    pending.current = null;
                    setFolder(f.id);
                    setPicker(undefined);
                  }}
                />
              ))}
            </>
          )}
          {picker === 'profile' &&
            choices.map((p) => (
              <ListRow
                key={p.profileId}
                leading={<RuntimeIcon kind={p.kind} />}
                title={harnessName(p.kind)}
                subtitle={
                  canStart(p)
                    ? harnessSubtitle(p)
                    : p.unavailableReason || t('chat.sidechat.noHarness')
                }
                selected={p.profileId === currentId}
                onPress={
                  !canStart(p)
                    ? undefined
                    : () => {
                        pending.current = null;
                        setSelected(undefined);
                        setProfileId(p.profileId);
                        setPicker(undefined);
                      }
                }
              />
            ))}
        </AppBottomSheet>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { padding: 18 },
  input: {
    marginTop: 18,
    marginBottom: 14,
    minHeight: 140,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderWidth: 1,
    borderRadius: 16,
  },
  error: { gap: 8, marginBottom: 12 },
});
