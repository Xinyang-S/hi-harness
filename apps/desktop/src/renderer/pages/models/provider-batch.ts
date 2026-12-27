import type { RuntimeModelConfiguration, RuntimeModelProtocol } from '@hi-harness/contracts';

export function prepareProviderBatch(
  address: string,
  protocol: RuntimeModelProtocol,
  lines: string,
  key: string,
  existing: readonly RuntimeModelConfiguration[],
) {
  const baseUrl = address.trim();
  try {
    const endpoint = new URL(baseUrl);
    if (
      !['http:', 'https:'].includes(endpoint.protocol) ||
      endpoint.username ||
      endpoint.password ||
      endpoint.search ||
      endpoint.hash
    )
      return { error: 'settings.modelSettings.batchAddress' } as const;
  } catch {
    return { error: 'settings.modelSettings.batchAddress' } as const;
  }
  const ids = lines
    .split(/\r\n?|\n/)
    .map((value) => value.trim())
    .filter(Boolean);
  if (
    !ids.length ||
    ids.length > 50 ||
    ids.some((id) => id.length > 256 || /[\u0000-\u001f\u007f]/.test(id))
  )
    return { error: 'settings.modelSettings.batchIds' } as const;
  const apiKey = key.trim();
  if (
    apiKey &&
    (!/^[!-~]{1,16384}$/.test(apiKey) ||
      [baseUrl, ...ids].some(
        (value) => value === apiKey || (apiKey.length >= 8 && value.includes(apiKey)),
      ))
  )
    return { error: 'settings.modelSettings.batchKeyError' } as const;

  const saved = new Set(
    existing
      .filter(
        (item) =>
          !item.accountProviderId &&
          item.protocol === protocol &&
          item.baseUrl?.replace(/\/+$/, '') === baseUrl.replace(/\/+$/, ''),
      )
      .map((item) => item.model),
  );
  const unique = [...new Set(ids)];
  // Keep credentials out of review data. Send only the explicitly reviewed additions.
  return {
    baseUrl,
    protocol,
    additions: unique.filter((id) => !saved.has(id)),
    existing: unique.filter((id) => saved.has(id)),
    repeats: ids.length - unique.length,
  };
}
