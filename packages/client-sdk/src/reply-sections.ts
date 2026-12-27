export interface ReplyHeading {
  index: number;
  level: number;
  label: string;
}
export interface ReplySection extends ReplyHeading {
  end: number;
  depth: number;
}

// Indices refer to parsed document blocks. A heading owns the blocks up to the next
// heading at the same or a shallower level, including all its nested sections.
export function replySections(
  headings: readonly ReplyHeading[],
  blockCount: number,
): ReplySection[] {
  if (headings.length < 3 || headings.length > 200) return [];
  const sections: ReplySection[] = [];
  const parents: ReplySection[] = [];
  for (const heading of headings) {
    while (parents.length && parents.at(-1)!.level >= heading.level)
      parents.pop()!.end = heading.index;
    const section = {
      ...heading,
      label: heading.label.replace(/\s+/gu, ' ').trim(),
      depth: parents.length,
      end: blockCount,
    };
    sections.push(section);
    parents.push(section);
  }
  return sections;
}

export function visibleReplySections(
  sections: readonly ReplySection[],
  collapsed: ReadonlySet<number>,
) {
  let until = 0;
  return sections.filter((section) => {
    if (section.index < until) return false;
    if (collapsed.has(section.index)) until = section.end;
    return true;
  });
}
