import { createHash } from 'node:crypto';
import {
  ApplicationError,
  type ComputerUseAppGrant,
  type RequestContext,
} from '@hi-harness/contracts';
import type { StorageService } from '@hi-harness/storage';

type GrantInput = Pick<ComputerUseAppGrant, 'profileId' | 'server' | 'appId' | 'appName'>;
export interface ComputerUseAccess {
  allowed(
    context: RequestContext,
    profileId: string,
    server: string,
    appId: string,
  ): Promise<boolean>;
  remember(context: RequestContext, grant: GrantInput): Promise<void>;
  /** A separate operation prevents an older implementation from storing a permanent grant. */
  rememberTemporarily?(context: RequestContext, grant: GrantInput): Promise<void>;
  list(context: RequestContext): Promise<ComputerUseAppGrant[]>;
  revoke(context: RequestContext, id: string): Promise<void>;
}
const collection = 'computer-use-app-grants';
// Older Runtimes only read the permanent collection and ignore expiry metadata.
const temporaryCollection = 'computer-use-temporary-grants';
const duration = 15 * 60 * 1000;
type SavedGrant = GrantInput & { id: string; createdAt: string; principalId: string };
function expiry(grant: SavedGrant, now: number) {
  const start = Date.parse(grant.createdAt);
  const end = start + duration;
  if (!(start <= now && now < end)) return undefined;
  return { expiresAt: new Date(end).toISOString(), remainingMs: end - now };
}
const key = (context: RequestContext, profile: string, server: string, app: string) =>
  createHash('sha256')
    .update(JSON.stringify([context.principalId, profile, server, app]))
    .digest('hex');

/** Use the raw product store: plugins and model tools cannot create application grants. */
export function createComputerUseAccess(storage: StorageService): ComputerUseAccess {
  const save = (target: string) => (context: RequestContext, grant: GrantInput) =>
    storage.transaction(context, async (tx) => {
      const id = key(context, grant.profileId, grant.server, grant.appId);
      const temporary = target === temporaryCollection;
      const other = temporary ? collection : temporaryCollection;
      const previous = await tx.get<SavedGrant>(target, id);
      if (await tx.get(other, id)) await tx.delete(other, id);
      await tx.put(target, {
        id,
        expectedRevision: previous?.revision ?? null,
        value: {
          profileId: grant.profileId,
          server: grant.server,
          appId: grant.appId,
          appName: grant.appName,
          id,
          principalId: context.principalId,
          createdAt: (!temporary && previous?.value.createdAt) || new Date().toISOString(),
        },
      });
    });
  return {
    allowed: (context, profileId, server, appId) =>
      storage.transaction(context, async (tx) => {
        const id = key(context, profileId, server, appId);
        const saved = await tx.get<SavedGrant>(collection, id);
        if (saved?.value.principalId === context.principalId) return true;
        const timed = await tx.get<SavedGrant>(temporaryCollection, id);
        if (timed?.value.principalId !== context.principalId) return false;
        if (expiry(timed.value, Date.now())) return true;
        await tx.delete(temporaryCollection, id);
        return false;
      }),
    remember: save(collection),
    rememberTemporarily: save(temporaryCollection),
    list: (context) =>
      storage.transaction(context, async (tx) => {
        const grants: ComputerUseAppGrant[] = [];
        const now = Date.now();
        const expired: string[] = [];
        for (const source of [collection, temporaryCollection]) {
          let cursor: string | undefined;
          do {
            const page = await tx.list<SavedGrant>(source, {
              limit: 100,
              ...(cursor ? { cursor } : {}),
            });
            for (const { value } of page.items)
              if (value.principalId === context.principalId) {
                const { principalId: _, ...grant } = value;
                if (source === collection) grants.push(grant);
                else {
                  const timing = expiry(value, now);
                  if (timing) grants.push({ ...grant, ...timing });
                  else expired.push(grant.id);
                }
              }
            cursor = page.nextCursor;
          } while (cursor);
        }
        for (const id of expired) await tx.delete(temporaryCollection, id);
        return grants;
      }),
    revoke: (context, id) =>
      storage.transaction(context, async (tx) => {
        let found = false;
        for (const source of [collection, temporaryCollection]) {
          const record = await tx.get<SavedGrant>(source, id);
          if (record?.value.principalId === context.principalId) {
            await tx.delete(source, id);
            found = true;
          }
        }
        if (!found) throw new ApplicationError('not_found', 'Application grant not found');
      }),
  };
}
