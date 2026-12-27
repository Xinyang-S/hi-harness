import type { PetCatalog, PetCatalogItem } from '@hi-harness/contracts';
import { createGatewayClient, type GatewayClientOptions } from './client.js';
import { ArchiveRejected, petTransfer, readPetZip, sha256 } from './cli-pet-archive.js';

const idPattern = /^[a-z][a-z0-9-]{0,63}$/;
const digestPattern = /^[a-f0-9]{64}$/;

function summary(item: PetCatalogItem) {
  const { id, name, version, status, contentDigest } = item;
  return { id, name, version, status, contentDigest, source: item.source ?? 'bundled' };
}
function differences(previous: PetCatalogItem | undefined, next: PetCatalogItem) {
  const before = new Map(previous?.files.map((file) => [file.path, file.sha256]));
  const after = new Map(next.files.map((file) => [file.path, file.sha256]));
  return {
    added: [...after.keys()].filter((path) => !before.has(path)),
    changed: [...after.keys()].filter(
      (path) => before.has(path) && before.get(path) !== after.get(path),
    ),
    removed: [...before.keys()].filter((path) => !after.has(path)),
  };
}
function zipPath(value: string | undefined) {
  return !!value && !value.startsWith('-') && /\.zip$/i.test(value);
}
function argumentsFor(command: string | undefined, args: string[]) {
  const [first, second, receipt] = args;
  if (command === 'list' && !args.length) return { kind: command } as const;
  if (
    command === 'export' &&
    args.length === 2 &&
    first &&
    idPattern.test(first) &&
    second &&
    zipPath(second)
  ) {
    return { kind: command, id: first, output: second } as const;
  }
  if (first && zipPath(first)) {
    if (command === 'inspect' && args.length === 1) return { kind: command, path: first } as const;
    if (command === 'import' && second === '--review' && args.length === 3 && receipt) {
      const [id, digest, hash, ...rest] = receipt.split('.');
      if (
        !rest.length &&
        id &&
        idPattern.test(id) &&
        digest &&
        digestPattern.test(digest) &&
        hash &&
        digestPattern.test(hash)
      )
        return { kind: command, path: first, id, digest, receipt } as const;
    }
  }
  throw new Error('Invalid pet command. Run hh --help for usage.');
}

export async function petCommand(
  command: string | undefined,
  args: string[],
  connection: GatewayClientOptions,
) {
  const input = argumentsFor(command, args);
  const gateway = createGatewayClient({
    ...connection,
    fetch: (url, init) => fetch(url, { ...init, redirect: 'error' }),
  });
  const scope = (await gateway.status()).scope;
  if (
    !scope?.tenantId ||
    !scope.accountId ||
    !scope.agentId ||
    (connection.agentId && scope.agentId !== connection.agentId)
  )
    throw new Error('Could not confirm the selected account and assistant');
  const target = {
    service: new URL(connection.baseUrl).origin,
    tenantId: scope.tenantId,
    accountId: scope.accountId,
    agentId: scope.agentId,
    sharedAcrossAccount: true,
  };
  const transfer = petTransfer({ ...connection, agentId: target.agentId });
  const catalog = await gateway.request<PetCatalog>(
    'GET',
    '/v1/pets?petApiVersion=1',
    undefined,
    undefined,
    { 'X-Agent-Id': target.agentId },
  );
  const find = (id: string) => catalog.items.find((item) => item.id === id);
  if (input.kind === 'list') {
    return {
      status: 'listed',
      target,
      defaultPetId: catalog.defaultPetId,
      items: catalog.items.map(summary),
    };
  }
  if (input.kind === 'export') {
    const item = find(input.id);
    if (!item || item.status !== 'available' || catalog.defaultPetId === item.id)
      throw new Error('Choose an available, non-default pet from hh pet list');
    const archive = await transfer.save(item, input.output);
    return { status: 'exported', target, pet: summary(item), archive };
  }

  const bytes = await readPetZip(input.path);
  const archive = { bytes: bytes.length, sha256: sha256(bytes) };
  const previous = (id: string) => find(id)?.contentDigest ?? 'none';
  // Confirmation identifies both sides of a replacement. It confers no authority.
  function review(id: string, digest: string) {
    const hash = sha256(JSON.stringify([target, id, digest, previous(id), archive.sha256]));
    return [id, digest, hash].join('.');
  }
  if (input.kind === 'inspect') {
    const item = await transfer.inspect(bytes);
    if (
      !idPattern.test(item.id) ||
      !digestPattern.test(item.contentDigest) ||
      item.source !== 'imported' ||
      !item.definition
    )
      throw new Error('Invalid Pet preview');
    const current = find(item.id);
    if (current && current.source !== 'imported')
      throw new Error('Bundled pets cannot be replaced');
    return {
      status: 'inspected',
      target,
      archive,
      pet: summary(item),
      current: current ? summary(current) : null,
      action: !current
        ? 'add'
        : current.contentDigest === item.contentDigest
          ? 'unchanged'
          : 'replace',
      assets: differences(current, item),
      frameSize: { width: item.definition.frameWidth, height: item.definition.frameHeight },
      actions: Object.keys(item.definition.clips),
      review: review(item.id, item.contentDigest),
    };
  }

  const { id, digest, receipt } = input;
  if (review(id, digest) !== receipt)
    throw new Error('The target, ZIP or installed pet changed. Run hh pet inspect again.');
  const expected = previous(id);
  if (expected === digest) return { status: 'unchanged', target, id, contentDigest: digest };
  try {
    const saved = await transfer.install(bytes, expected);
    if (
      saved.id === id &&
      saved.contentDigest === digest &&
      saved.source === 'imported' &&
      saved.status === 'available'
    )
      return { status: expected === 'none' ? 'imported' : 'replaced', target, pet: summary(saved) };
  } catch (error) {
    if (error instanceof ArchiveRejected) throw error;
  }
  // A failed response can follow a successful commit. Never repeat the upload.
  return {
    status: 'unconfirmed',
    target,
    id,
    contentDigest: digest,
    next: 'Check hh pet list before retrying.',
  };
}
