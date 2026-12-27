import type { ExtraProps } from 'react-markdown';
import { replySections, type ReplyHeading, type ReplySection } from '@hi-harness/client-sdk';
import { useCopy } from '../theme/index.js';

type Element = NonNullable<ExtraProps['node']>;
type Node = Element['children'][number];
type OutlineData = { prefix: string; sections: ReplySection[] };

function plainText(node: Node): string {
  if (node.type === 'text') return node.value;
  if (node.type !== 'element') return '';
  if (node.tagName === 'img') return String(node.properties.alt ?? '');
  if (node.tagName === 'br') return ' ';
  return node.children.map(plainText).join('');
}

// Transform only parsed root headings. Quoted examples, code, list contents and
// generated footnote headings stay in their original blocks.
export function sectionPlugin(prefix: string) {
  return () => (tree: { children: Node[] }) => {
    const nodes = tree.children;
    const notes = nodes.findIndex(
      (node) =>
        node.type === 'element' &&
        node.tagName === 'section' &&
        Object.hasOwn(node.properties, 'dataFootnotes'),
    );
    const end = notes < 0 ? nodes.length : notes;
    const headings: ReplyHeading[] = [];
    for (let index = 0; index < end; index++) {
      const node = nodes[index]!;
      if (node.type === 'element' && /^h[1-6]$/.test(node.tagName))
        headings.push({ index, level: Number(node.tagName[1]), label: plainText(node) });
    }
    const sections = replySections(headings, end);
    if (!sections.length) return;
    const nav: Element = { type: 'element', tagName: 'nav', properties: {}, children: [] };
    const data: OutlineData = { prefix, sections };
    Object.assign(nav, { data });
    const output: Node[] = [nav];
    const stack: Element[] = [];
    let cursor = 0;
    for (let index = 0; index < end; index++) {
      const node = nodes[index]!;
      const section = sections[cursor];
      if (section?.index === index) {
        cursor++;
        stack.length = section.depth;
        const summary: Element = {
          type: 'element',
          tagName: 'summary',
          properties: { id: prefix + 'section-' + index },
          children: [node],
        };
        const details: Element = {
          type: 'element',
          tagName: 'details',
          properties: { className: ['reply-section'], open: true },
          children: [summary],
        };
        (stack.at(-1)?.children ?? output).push(details);
        stack.push(details);
      } else (stack.at(-1)?.children ?? output).push(node);
    }
    tree.children = output.concat(nodes.slice(end));
  };
}

export function expandSection(target: HTMLElement) {
  let parent = target.closest<HTMLDetailsElement>('details.reply-section');
  while (parent) {
    parent.open = true;
    parent = parent.parentElement?.closest<HTMLDetailsElement>('details.reply-section') ?? null;
  }
}
function jump(id: string) {
  const target = document.getElementById(id);
  if (!target) return;
  expandSection(target);
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'start' });
}

export function ReplyContents({ node }: ExtraProps) {
  const t = useCopy();
  const data = node?.data as OutlineData | undefined;
  if (!data) return null;
  const { prefix, sections } = data;
  const title = t('章节目录', 'Contents');
  function setAll(nav: HTMLElement, open: boolean) {
    const root = nav.closest('.chat-markdown');
    root?.querySelectorAll<HTMLDetailsElement>('details.reply-section').forEach((element) => {
      element.open = open;
    });
  }
  return (
    <nav aria-label={title} className="reply-contents">
      <details>
        <summary>
          {title} ({sections.length})
        </summary>
        <div className="reply-contents-actions">
          <button type="button" onClick={(event) => setAll(event.currentTarget, false)}>
            {t('全部折叠', 'Collapse all')}
          </button>
          <button type="button" onClick={(event) => setAll(event.currentTarget, true)}>
            {t('全部展开', 'Expand all')}
          </button>
        </div>
        <div className="reply-contents-list">
          {sections.map((section) => {
            const id = prefix + 'section-' + section.index;
            return (
              <button
                type="button"
                key={id}
                aria-controls={id}
                style={{ paddingInlineStart: 8 + section.depth * 16 }}
                onClick={() => jump(id)}
              >
                {section.label || t('无标题章节', 'Untitled section')}
              </button>
            );
          })}
        </div>
      </details>
    </nav>
  );
}
