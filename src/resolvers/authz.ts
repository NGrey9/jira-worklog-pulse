import { asUser, route } from '@forge/api';
import {
  type ActorContext,
  AuthorizationError,
  type UserRole
} from '../core/types.js';
import type { PulseRepository } from '../storage/store.js';

export interface ForgeRequestContext {
  accountId?: string;
  cloudId?: string;
  extension?: {
    type?: string;
    issue?: {
      id?: string;
      key?: string;
      type?: string;
    };
    project?: {
      id?: string;
      key?: string;
    };
  };
}

export interface IdentityProvider {
  resolveActor(context: ForgeRequestContext): Promise<ActorContext>;
}

/**
 * Production Forge Identity Provider.
 * Resolves the authenticated Jira caller exclusively from Forge's trusted `context.accountId`
 * and verifies Jira product permissions via internal `api.asUser().requestJira(...)`
 * (zero external network calls; fail-closed default to `'member'`).
 */
export class ForgeJiraIdentityProvider implements IdentityProvider {
  private readonly repo: PulseRepository;

  constructor(repo: PulseRepository) {
    this.repo = repo;
  }

  async resolveActor(context: ForgeRequestContext): Promise<ActorContext> {
    const accountId = context.accountId?.trim();
    if (!accountId) {
      throw new AuthorizationError(
        'Unauthenticated invocation: missing trusted Forge accountId in request context'
      );
    }

    let displayName = accountId;
    let isSiteAdmin = false;
    let isProjectAdmin = false;

    try {
      const meRes = await asUser().requestJira(route`/rest/api/3/myself`, {
        headers: { Accept: 'application/json' }
      });
      if (meRes.ok) {
        const meData = (await meRes.json()) as { displayName?: string };
        if (meData.displayName) {
          displayName = meData.displayName;
        }
      }

      const permRes = await asUser().requestJira(
          route`/rest/api/3/mypermissions?permissions=ADMINISTER,ADMINISTER_PROJECTS`,
          { headers: { Accept: 'application/json' } }
        );
      if (permRes.ok) {
        const permData = (await permRes.json()) as {
          permissions?: {
            ADMINISTER?: { havePermission?: boolean };
            ADMINISTER_PROJECTS?: { havePermission?: boolean };
          };
        };
        isSiteAdmin = Boolean(permData.permissions?.ADMINISTER?.havePermission);
        isProjectAdmin = Boolean(permData.permissions?.ADMINISTER_PROJECTS?.havePermission);
      }
    } catch {
      // Fail-closed: if Jira permission lookup fails, fall back strictly to stored binding or member
      isSiteAdmin = false;
      isProjectAdmin = false;
    }

    const storedRole = await this.repo.getUserRoleBinding(accountId);
    let role: UserRole = 'member';

    if (isSiteAdmin || storedRole === 'admin') {
      role = 'admin';
    } else if (isProjectAdmin || storedRole === 'manager') {
      role = 'manager';
    }

    return {
      accountId,
      displayName,
      role,
      billingRole: role
    };
  }
}

/**
 * Deterministic Identity Provider for local integration testing & preview mode.
 * Always fails closed if `context.accountId` is missing or unregistered.
 */
export class StaticIdentityProvider implements IdentityProvider {
  private readonly users = new Map<string, ActorContext>();
  private readonly repo?: PulseRepository;

  constructor(actors: ActorContext[], repo?: PulseRepository) {
    for (const actor of actors) {
      this.users.set(actor.accountId, actor);
    }
    this.repo = repo;
  }

  async resolveActor(context: ForgeRequestContext): Promise<ActorContext> {
    const accountId = context.accountId?.trim();
    if (!accountId) {
      throw new AuthorizationError(
        'Unauthenticated invocation: missing trusted accountId in context'
      );
    }

    const actor = this.users.get(accountId);
    if (!actor) {
      throw new AuthorizationError(`Unknown or unauthorized caller accountId "${accountId}"`);
    }

    const dynamicRole = this.repo
      ? await this.repo.getUserRoleBinding(accountId)
      : undefined;

    return {
      ...actor,
      role: dynamicRole ?? actor.role
    };
  }
}

export function assertRole(
  actor: ActorContext,
  allowedRoles: readonly UserRole[],
  actionName: string
): void {
  if (!allowedRoles.includes(actor.role)) {
    throw new AuthorizationError(
      `Action "${actionName}" requires role [${allowedRoles.join(', ')}], but caller "${actor.accountId}" has role "${actor.role}"`
    );
  }
}

export function assertSelfOrRole(
  actor: ActorContext,
  targetAccountId: string,
  elevatedRoles: readonly UserRole[],
  actionName: string
): void {
  if (actor.accountId === targetAccountId) {
    return;
  }
  assertRole(actor, elevatedRoles, actionName);
}
