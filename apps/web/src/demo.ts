import { decisions, type Runtime, type Snapshot, type Conversation } from './runtime';
export function demo(t: (zh: string, en: string) => string): Runtime {
  const conversations: Conversation[] = [
    { conversationId: 'main', purpose: 'main', title: t('主聊', 'Main chat') },
    { conversationId: 'notes', purpose: 'history', title: t('访谈笔记', 'Interview notes') },
    {
      conversationId: 'goal',
      purpose: 'goal',
      title: t('发布新主页', 'Launch the homepage'),
      goalId: 'launch',
    },
  ];
  const prompt = t('帮我整理一下今天的进展。', 'What did we accomplish today?');
  const sourceLabel = t('本地示例', 'Local example');
  const sample = [
    {
      id: '1'.repeat(64),
      title: t('访谈反馈', 'Interview feedback'),
      content: t(
        '两位参与者希望在手机上更快找到下载入口。',
        'Two participants wanted quicker access to downloads on mobile.',
      ),
    },
    {
      id: '2'.repeat(64),
      title: t('排期回顾', 'Launch review'),
      content: t('下一步请核对新主页的文案。', 'Review the new homepage copy next.'),
    },
  ];
  const answer = t(
    '首页的移动端布局已经完成，访谈中有两条反馈值得跟进。',
    'The mobile layout is ready. Two items from the interviews need follow-up.',
  );
  const chats = new Map<string, Snapshot>(
    conversations.map((c) => [
      c.conversationId,
      {
        conversationId: c.conversationId,
        profileId: 'demo',
        permission: 'ask',
        status: 'idle',
        canSend: true,
        events: [],
        messages: [
          { createdAt: new Date().toISOString(), role: 'user', id: 'a', text: prompt },
          {
            createdAt: new Date().toISOString(),
            role: 'assistant',
            id: 'b',
            text: '### ' + c.title + '\n' + answer,
          },
        ],
      },
    ]),
  );
  const post: Runtime['references']['send'] = async (id, text, clientMessageId, _, references) => {
    const chat = chats.get(id)!;
    save(id, {
      messages: [
        ...chat.messages,
        {
          createdAt: new Date().toISOString(),
          role: 'user',
          id: clientMessageId,
          text,
          ...(references.length ? { references: references.map((ref) => ref.metadata) } : {}),
        },
        {
          createdAt: new Date().toISOString(),
          role: 'assistant',
          id: clientMessageId + '-reply',
          text: t('已收到。这是离线演示回复。', 'Received. This is an offline demo reply.'),
        },
      ],
    });
  };
  const main = chats.get('main')!;
  main.status = 'awaiting_approval';
  main.events = [
    {
      runId: 'demo',
      event: {
        sequence: 1,
        nativeRunId: null,
        type: 'tool_completed',
        name: 'Read notes.md',
        callId: 'read',
        failed: false,
      },
    },
    {
      runId: 'demo',
      event: {
        sequence: 2,
        nativeRunId: null,
        type: 'approval_required',
        request: {
          id: '1',
          kind: 'command',
          source: 'native',
          scope: 'run',
          continuation: 'same-run',
          details: { command: 'pnpm test' },
        },
        approvalRef: '1',
      },
    },
  ];
  const save = (id: string, patch: Partial<Snapshot>) =>
    chats.set(id, { ...chats.get(id)!, ...patch });
  return {
    async conversations() {
      return conversations;
    },
    async snapshot(id) {
      return chats.get(id)!;
    },
    async send(id, text, clientMessageId) {
      await post(id, text, clientMessageId, [], []);
    },
    async approve(id, _, decision) {
      save(id, {
        status: 'idle',
        messages: [
          ...chats.get(id)!.messages,
          {
            createdAt: new Date().toISOString(),
            role: 'assistant',
            id: 'decision',
            text: decisions[decision],
          },
        ],
      });
    },
    async interrupt(id) {
      save(id, { status: 'cancelled' });
    },
    async permission(id, _, permission) {
      save(id, { permission });
    },
    references: {
      send: post,
      async sources() {
        return [{ id: 'sample', label: sourceLabel, searchable: true }];
      },
      async list({ query }) {
        return {
          items: sample
            .filter((row) => row.title.toLowerCase().includes(query?.toLowerCase() ?? ''))
            .map(({ id, title }) => ({ id, title })),
        };
      },
      async prepare({ id, sourceId }) {
        const selected = sample.find((row) => row.id === id)!;
        return { id: selected.id, title: selected.title, sourceId, sourceLabel, contextText: '' };
      },
      async preview(id) {
        return { content: sample.find((row) => row.id === id)!.content };
      },
    },
    async work() {
      return [
        [{ title: conversations[2]!.title, state: 'active', goalId: 'launch' }],
        [{ title: t('适配移动端', 'Adapt mobile layout'), state: 'done' }],
        [{ title: t('确认首页文案', 'Review homepage copy'), state: 'awaiting_confirmation' }],
      ];
    },
    async feed() {
      return conversations.map((c) => ({
        title: c.title,
        summary: answer,
        conversationId: c.conversationId,
        createdAt: new Date().toISOString(),
      }));
    },
  };
}
