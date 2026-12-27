import {
  Lexer,
  Marked,
  type Links,
  type MarkedExtension,
  type MarkedToken,
  type Token,
  type Tokens,
} from 'marked';
import markedCjkFriendly from 'marked-cjk-friendly';

interface NoteDefinition {
  type: 'noteDefinition';
  raw: string;
  label: string;
  body: string;
}
interface NoteReference {
  type: 'noteReference';
  raw: string;
  label: string;
}
type Footnote = Pick<NoteDefinition, 'label' | 'body'> & { number: number };
export type Footnotes = ReadonlyMap<string, Footnote>;

// Only a complete, unescaped marker at the beginning of a Markdown block is a definition.
// The block lexer keeps this rule out of indented and fenced code.
const definition = /^ {0,3}\[\^([^\s\[\]\\]{1,128})\]:[ \t]*([^\n]*)(?:\n|$)/;
function readDefinition(source: string): NoteDefinition | undefined {
  const first = definition.exec(source);
  if (!first) return;
  let offset = first[0].length;
  let end = offset;
  const lines = [first[2]!];
  while (offset < source.length) {
    const newline = source.indexOf('\n', offset);
    const line = source.slice(offset, newline < 0 ? source.length : newline);
    if (!/^(?: {4}|\t)/.test(line) && line.trim()) break;
    offset = newline < 0 ? source.length : newline + 1;
    lines.push(line.replace(/^(?: {4}|\t)/, ''));
    if (line.trim()) end = offset;
  }
  return {
    type: 'noteDefinition',
    raw: source.slice(0, end),
    label: first[1]!,
    body: lines.join('\n').replace(/^\n+/, '').trimEnd(),
  };
}

const footnoteSyntax: MarkedExtension = {
  extensions: [
    {
      name: 'noteDefinition',
      level: 'block',
      start(source) {
        // A blank line already ends the paragraph. Avoid rescanning later
        // paragraphs on every lexer step in long, streamed reports.
        const blank = source.indexOf('\n\n');
        const index = (blank < 0 ? source : source.slice(0, blank)).search(
          /\n {0,3}\[\^[^\s\[\]\\]{1,128}\]:/,
        );
        return index < 0 ? undefined : index + 1;
      },
      tokenizer: readDefinition,
    },
    {
      name: 'noteReference',
      level: 'inline',
      tokenizer(source): NoteReference | undefined {
        const match = /^\[\^([^\s\[\]\\]{1,128})\](?!\(|\[(?!\^))/.exec(source);
        return match ? { type: 'noteReference', raw: match[0], label: match[1]! } : undefined;
      },
    },
  ],
};

const markdown = new Marked({ gfm: true, breaks: true }, markedCjkFriendly());
const withFootnotes = new Marked({ gfm: true, breaks: true }, markedCjkFriendly(), footnoteSyntax);

export type MarkdownBlock =
  | { type: 'heading'; level: number; text: string }
  | { type: 'code'; language: string; code: string }
  | { type: 'blockquote'; raw: string; blocks: MarkdownBlock[] }
  | { type: 'list'; raw: string; items: { marker: string; blocks: MarkdownBlock[] }[] }
  | {
      type: 'table';
      raw: string;
      headers: string[];
      rows: string[][];
      align: Tokens.Table['align'];
    }
  | { type: 'hr' }
  | { type: 'paragraph'; text: string };

// Ignore pipes inside inline code and escaped separators, including the outer cells.
function splitRow(line: string) {
  const cells: string[] = [];
  const row = line.trim();
  let cell = '';
  let endOfCode = -1;
  for (let i = 0; i < row.length; i++) {
    const ch = row[i]!;
    if (ch === '\\' && i + 1 < row.length && (i > endOfCode || row[i + 1] === '|')) {
      const next = row[++i]!;
      cell += next === '|' ? next : '\\' + next;
    } else if (i > endOfCode && ch === '`') {
      const ticks = row.slice(i).match(/^`+/)![0];
      const close = row.indexOf(ticks, i + ticks.length);
      if (close >= 0) endOfCode = close + ticks.length - 1;
      cell += ticks;
      i += ticks.length - 1;
    } else if (i > endOfCode && ch === '|') {
      if (i > 0) cells.push(cell.trim());
      cell = '';
    } else cell += ch;
  }
  if (cell || !row.endsWith('|')) cells.push(cell.trim());
  return cells;
}

function blocksFromTokens(
  tokens: Token[],
  definitions?: Map<string, NoteDefinition>,
): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  for (const token of tokens as (MarkedToken | NoteDefinition)[]) {
    switch (token.type) {
      case 'noteDefinition': {
        const key = token.label.toLowerCase();
        if (!token.body || !definitions || definitions.has(key)) {
          blocks.push({ type: 'paragraph', text: token.raw.trimEnd() });
        } else definitions.set(key, token);
        break;
      }
      case 'heading':
        blocks.push({ type: 'heading', level: token.depth, text: token.text });
        break;
      case 'code':
        blocks.push({ type: 'code', language: token.lang ?? '', code: token.text });
        break;
      case 'hr':
        blocks.push({ type: 'hr' });
        break;
      case 'blockquote':
        blocks.push({
          type: 'blockquote',
          raw: token.raw,
          blocks: blocksFromTokens(token.tokens, definitions),
        });
        break;
      case 'list': {
        const items = token.items.map((item, i) => {
          const number = token.ordered ? Number(token.start) + i + '.' : '';
          const checkbox = item.task ? (item.checked ? '☑' : '☐') : '';
          return {
            marker: [number, checkbox].filter(Boolean).join(' ') || '•',
            blocks: blocksFromTokens(item.tokens, definitions),
          };
        });
        blocks.push({ type: 'list', raw: token.raw, items });
        break;
      }
      case 'table': {
        // GFM splits unescaped pipes in code spans. Preserve those cells in chat tables.
        const [first, , ...lines] = token.raw.trimEnd().split('\n');
        const headers = splitRow(first!);
        const rows = lines.map((line) => {
          const cells = splitRow(line);
          return headers.map((_, column) => cells[column] ?? '');
        });
        blocks.push({ type: 'table', raw: token.raw, headers, rows, align: token.align });
        break;
      }
      case 'paragraph': {
        // In loose lists Marked puts the checkbox inside the first paragraph
        // and includes its raw marker in the text. The list draws it separately.
        const first = token.tokens[0];
        blocks.push({
          type: 'paragraph',
          text: first?.type === 'checkbox' ? token.text.slice(first.raw.length) : token.text,
        });
        break;
      }
      case 'def':
      case 'space':
      case 'checkbox':
        break;
      default:
        blocks.push({ type: 'paragraph', text: 'text' in token ? token.text : token.raw });
    }
  }
  return blocks;
}

export function parseMarkdownDocument(source: string) {
  // Keep definitions local to the reply for deferred inline rendering, including
  // references that precede their definition or occur in nested blocks.
  const definitions =
    source.includes('[^') && /\[\^[^\s\[\]\\]{1,128}\]:/.test(source)
      ? new Map<string, NoteDefinition>()
      : undefined;
  const lexer = new Lexer(definitions ? withFootnotes.defaults : markdown.defaults);
  const blocks = blocksFromTokens(lexer.blockTokens(source.replace(/\r\n?/g, '\n')), definitions);
  const links = lexer.tokens.links;
  const notes = definitions?.size ? numberFootnotes(blocks, definitions, links) : undefined;
  return { blocks, links: Object.keys(links).length ? links : undefined, notes };
}

// Render a note through the usual Markdown rules, without recursively opening nested notes.
export function parseNoteBody(body: string, parentLinks?: Links) {
  const lexer = new Lexer(markdown.defaults);
  if (parentLinks) Object.assign(lexer.tokens.links, parentLinks);
  const blocks = blocksFromTokens(lexer.blockTokens(body));
  return { blocks, links: lexer.tokens.links };
}

export function notePreview(body: string, links?: Links) {
  const plain = (tokens: InlineToken[]): string =>
    tokens
      .map((token): string => {
        if ('children' in token) return plain(token.children);
        if ('label' in token) return plain(token.label);
        return 'value' in token ? token.value : '';
      })
      .join('');
  const first = body.slice(0, 384).split(/\n\s*\n/, 1)[0]!;
  return plain(tokenizeInline(first, links)).replace(/\s+/g, ' ').trim();
}

export function parseMarkdownBlocks(source: string): MarkdownBlock[] {
  return parseMarkdownDocument(source).blocks;
}

type InlineToken =
  | { kind: 'footnote'; note: Footnote }
  | { kind: 'text' | 'code'; value: string }
  | { kind: 'bold' | 'italic' | 'strike'; children: InlineToken[] }
  | { kind: 'file'; label: InlineToken[]; path: string; filename: string }
  | { kind: 'link'; label: InlineToken[]; url: string };

// A path in Markdown is a reference on the host, never a URL to open on the phone.
function linkToken(token: Tokens.Link): InlineToken {
  const label = inlineTokens(token.tokens);
  const plain: InlineToken = { kind: 'text', value: token.text };
  const raw = token.href
    .trim()
    .replace(/^<(.+)>$/, '$1')
    .replace(/\\([()])/g, '$1');
  if (/^https?:\/\//i.test(raw)) {
    return /^https?:\/\/[^\s@\\/?#]+(?:[/?#][^\s\\]*)?$/i.test(raw)
      ? { kind: 'link', label, url: raw }
      : plain;
  }
  try {
    const local = raw.replace(/^file:\/\/(?:localhost)?(\/[^/].*)$/i, (_, pathname: string) =>
      pathname.replace(/^\/([a-z]:\/)/i, '$1'),
    );
    const path = decodeURIComponent(local).replace(/\\/g, '/');
    if (/^(?:\/\/|\/v1\/|#)|[\x00-\x1f\x7f]/.test(path)) return plain;
    if (/^[a-z][a-z+.\d-]*:/i.test(path) && !/^[a-z]:\//i.test(path)) return plain;
    const filename = path.slice(path.lastIndexOf('/') + 1);
    if (!filename || (!path.includes('/') && !/\.[\w-]+(?:#L\d+|:\d+)?$/.test(filename)))
      return plain;
    return {
      kind: 'file',
      label,
      path,
      filename: filename.replace(
        /#L(\d+)(?:-L?(\d+))?$/,
        (_, a, b) => ':' + a + (b ? '-' + b : ''),
      ),
    };
  } catch {
    return plain;
  }
}

// Only a unique, exact path from the current conversation may resolve to an artifact.
export function linkedArtifact<T extends { path?: string | undefined }>(
  path: string,
  artifacts: readonly T[],
) {
  const matches = artifacts.filter((item) => item.path?.replace(/\\/g, '/') === path);
  return matches.length === 1 ? matches[0] : undefined;
}

function inlineTokens(
  tokens: Token[],
  resolve?: (label: string) => Footnote | undefined,
): InlineToken[] {
  return (tokens as (MarkedToken | NoteReference)[]).map((token): InlineToken => {
    switch (token.type) {
      case 'noteReference': {
        const note = resolve?.(token.label.toLowerCase());
        return note ? { kind: 'footnote', note } : { kind: 'text', value: token.raw };
      }
      case 'strong':
      case 'em':
      case 'del':
        return {
          kind: token.type === 'strong' ? 'bold' : token.type === 'em' ? 'italic' : 'strike',
          children: inlineTokens(token.tokens, resolve),
        };
      case 'codespan':
        return { kind: 'code', value: token.text };
      case 'link':
        return linkToken(token);
      case 'br':
        return { kind: 'text', value: '\n' };
      case 'html':
        return { kind: 'text', value: /^<br\s*\/?>$/i.test(token.raw) ? '\n' : token.raw };
      default:
        return { kind: 'text', value: 'text' in token ? token.text : token.raw };
    }
  });
}

function parseInline(
  text: string,
  links?: Links,
  resolve?: (label: string) => Footnote | undefined,
): InlineToken[] {
  const lexer = new Lexer(resolve ? withFootnotes.defaults : markdown.defaults);
  if (links) lexer.tokens.links = links;
  return inlineTokens(lexer.inlineTokens(text), resolve);
}

export function tokenizeInline(text: string, links?: Links, notes?: Footnotes): InlineToken[] {
  return parseInline(text, links, notes ? (label) => notes.get(label) : undefined);
}

// Walk only prose with a candidate reference. Using the actual inline tokenizer here
// keeps code spans, escapes and link labels out of the numbering order.
function numberFootnotes(
  blocks: MarkdownBlock[],
  definitions: Map<string, NoteDefinition>,
  links: Links,
): Footnotes {
  const notes = new Map<string, Footnote>();
  function resolve(key: string) {
    const def = definitions.get(key);
    if (def && !notes.has(key))
      notes.set(key, { label: def.label, body: def.body, number: notes.size + 1 });
    return notes.get(key);
  }
  function scan(text: string) {
    if (text.includes('[^')) parseInline(text, links, resolve);
  }
  function visit(entries: MarkdownBlock[]) {
    for (const block of entries) {
      if (block.type === 'paragraph' || block.type === 'heading') scan(block.text);
      else if (block.type === 'blockquote') visit(block.blocks);
      else if (block.type === 'list') for (const item of block.items) visit(item.blocks);
      else if (block.type === 'table') {
        block.headers.forEach(scan);
        for (const row of block.rows) row.forEach(scan);
      }
    }
  }
  visit(blocks);
  // A streamed reply may include an unreferenced definition. Keep that text available too.
  for (const key of definitions.keys()) resolve(key);
  return notes;
}

export function tableColumns(headers: string[], rows: string[][], width: number) {
  const minimums = headers.map((header, i) =>
    header.includes('![') || rows.some((row) => row[i]?.includes('![')) ? 168 : 104,
  );
  const extra = Math.max(0, width - 2 - minimums.reduce((sum, min) => sum + min, 0));
  return minimums.map((min) => min + extra / headers.length);
}

// The last streamed block can change as its closing delimiter arrives.
export function sameBlock(a: MarkdownBlock, b: MarkdownBlock) {
  if (a === b) return true;
  switch (a.type) {
    case 'heading':
      return b.type === 'heading' && a.level === b.level && a.text === b.text;
    case 'code':
      return b.type === 'code' && a.language === b.language && a.code === b.code;
    case 'hr':
      return b.type === 'hr';
    case 'paragraph':
      return b.type === 'paragraph' && a.text === b.text;
    case 'blockquote':
    case 'list':
    case 'table':
      return b.type === a.type && a.raw === b.raw;
  }
}
