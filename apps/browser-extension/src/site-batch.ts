import { blockedSite, siteHostname } from './index.js';

export const siteBatchLimit = 100;
const textLimit = 32_768;

function batchHost(value: string) {
  // A pasted URL can contain private paths and query parameters. Only its host
  // may be included in a preview, the worker request or extension storage.
  if (/^\/|^[a-z]:\/|[\\\u0000-\u001f\u007f]/i.test(value)) return null;
  const host = siteHostname(value);
  if (!host || host.length > 253) return null;
  if (host.startsWith('[') && host.endsWith(']')) return host;
  return host.split('.').every((part) => /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/i.test(part))
    ? host
    : null;
}

export function reviewSiteBatch(text: string, blocked: string[]) {
  if (text.length > textLimit) throw Error('siteBatchTooLarge');
  const lines = text.split(/\r\n?|\n/).flatMap((raw, index) => {
    const value = raw.trim();
    return value ? [{ line: index + 1, domain: batchHost(value) }] : [];
  });
  if (lines.length > siteBatchLimit) throw Error('siteBatchTooLarge');
  const candidates = [...new Set(lines.flatMap((row) => (row.domain ? [row.domain] : [])))].sort(
    (a, b) => a.length - b.length,
  );
  const seen = new Set<string>();
  const additions: string[] = [];
  const rows = lines.map(({ domain, line }) => {
    if (!domain) return { line, status: 'invalidSite' };
    if (seen.has(domain)) return { line, domain, status: 'siteBatchDuplicate' };
    seen.add(domain);
    const existing = blockedSite(domain, blocked);
    if (existing) return { line, domain, status: 'siteBatchExisting', coveredBy: existing };
    // Resolve parent rules independent of input order.
    const parent = blockedSite(
      domain,
      candidates.filter((value) => value !== domain),
    );
    if (parent) return { line, domain, status: 'siteBatchCovered', coveredBy: parent };
    additions.push(domain);
    return { line, domain, status: 'siteBatchNew' };
  });
  return { rows, additions, invalid: rows.some((row) => row.status === 'invalidSite') };
}

// Revalidate canonical, explicitly reviewed hosts under the activity queue lock.
export function mergeSiteBatch(domains: unknown, expected: unknown, current: string[]) {
  if (
    !Array.isArray(domains) ||
    domains.length < 1 ||
    domains.length > siteBatchLimit ||
    domains.some(
      (domain) => typeof domain !== 'string' || domain.length > 253 || domain !== batchHost(domain),
    )
  )
    throw Error('invalidSite');
  if (
    !Array.isArray(expected) ||
    expected.length !== current.length ||
    current.some((site, i) => expected[i] !== site)
  )
    throw Error('siteBatchChanged');
  const { additions } = reviewSiteBatch(domains.join('\n'), current);
  if (additions.length !== domains.length) throw Error('invalidSite');
  return [...current, ...additions].sort();
}
