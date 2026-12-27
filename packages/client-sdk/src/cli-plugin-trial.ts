import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  assertDataScope,
  pluginCommandSchemas,
  type PluginTrialReview,
} from '@hi-harness/contracts';
import { createGatewayClient, type GatewayClientOptions } from './client.js';
import { createChatClient } from './chat.js';

async function destination(options: GatewayClientOptions) {
  const config = {
    ...options,
    fetch: (url: Parameters<typeof fetch>[0], init?: RequestInit) =>
      fetch(url, { ...init, redirect: 'error' }),
  };
  const { scope } = await createGatewayClient(config).status();
  if (!scope) throw new Error('Runtime did not identify the selected assistant');
  assertDataScope(scope);
  const { tenantId, accountId, agentId } = scope;
  if (options.agentId && options.agentId !== agentId) throw new Error('Selected assistant changed');
  const target = { origin: new URL(options.baseUrl).origin, tenantId, accountId, agentId };
  // Pin even the default assistant through inspection and activation.
  const gateway = createGatewayClient({ ...config, agentId });
  const chat = createChatClient({
    request: (path: string, method: 'GET' | 'POST' = 'GET', body?: unknown) =>
      gateway.request(method, path, body),
  });
  return { target, chat };
}

function manifest({ name, version, kind, pluginId, runtimeApi, permissions }: PluginTrialReview) {
  return { name, version, kind, pluginId, runtimeApi, permissions };
}

export async function pluginTrial(args: string[], options: () => GatewayClientOptions) {
  const [action, path, flag, value] = args;
  if (action === 'stop') {
    if (
      args.length !== 3 ||
      !path ||
      !/^[a-z][a-z0-9-]{0,63}$/.test(path) ||
      !flag ||
      !pluginCommandSchemas.stopTrial.safeParse({ trialId: path, installationId: flag }).success
    )
      throw new Error('Usage: hh plugin trial stop <plugin-id> <installation-id>');
    const { target, chat } = await destination(options());
    await chat.stopPluginTrial(path, flag);
    return { target, pluginId: path, installationId: flag, stopped: true };
  }
  if (
    !path ||
    path.startsWith('-') ||
    !(
      (action === 'review' && args.length === 2) ||
      (action === 'start' &&
        args.length === 4 &&
        flag === '--trust' &&
        value &&
        /^[a-f0-9]{64}$/.test(value))
    )
  )
    throw new Error(
      'Usage: hh plugin trial review <directory|file.tgz> or hh plugin trial start <directory|file.tgz> --trust <review-id>',
    );

  const { collectPluginTrial } = await import('@hi-harness/plugin-sdk/validate');
  const { trial, review } = await collectPluginTrial(path);
  const { target, chat } = await destination(options());
  const reviewId = createHash('sha256').update(JSON.stringify({ target, review })).digest('hex');
  if (action === 'review')
    return {
      target,
      ...review,
      reviewId,
      trust:
        'Only start trusted code. The plugin runs with Runtime process access. Ending the trial discards trial data.',
    };
  if (value !== reviewId)
    throw new Error(
      'Files, review or target changed. Run hh plugin trial review again before uploading.',
    );

  // Use the very same frozen payload for both requests. Stop if the connected
  // Runtime interprets any part of the review differently.
  const remote = await chat.inspectPluginTrial(trial);
  if (!isDeepStrictEqual(manifest(remote), manifest(review)))
    throw new Error('Runtime trial review differs from the local review. Trial was not started.');
  const { name, version, pluginId, state } = await chat.startPluginTrial(trial);
  return { target, name, version, pluginId, state, sourceFingerprint: review.sourceFingerprint };
}
