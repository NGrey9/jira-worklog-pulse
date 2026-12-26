import { ForgeJiraIdentityProvider } from './resolvers/authz.js';
import {
  createForgeResolverHandler,
  PulseResolverService
} from './resolvers/pulse-resolver.js';
import { ForgeKvsStorageAdapter } from './storage/forge-kvs-store.js';
import { PulseRepository } from './storage/store.js';
import {
  type ForgeIssueEvent,
  handleIssueUpdatedEvent
} from './triggers/issue-updated.js';

const productionStore = new ForgeKvsStorageAdapter();
const productionRepo = new PulseRepository(productionStore);
const productionIdentity = new ForgeJiraIdentityProvider(productionRepo);
const productionResolverService = new PulseResolverService({
  repo: productionRepo,
  identityProvider: productionIdentity
});

/**
 * Forge Custom UI / UI Kit resolver Lambda entrypoint (`manifest.yml`: `index.resolverHandler`).
 */
export const resolverHandler = createForgeResolverHandler(productionResolverService);

/**
 * Forge Product Trigger Lambda entrypoint (`manifest.yml`: `index.issueUpdatedTrigger`).
 * Subscribes to `avi:jira:updated:issue` and `avi:jira:created:issue`.
 */
export async function issueUpdatedTrigger(event: ForgeIssueEvent) {
  return handleIssueUpdatedEvent(event, productionRepo);
}

export * from './core/types.js';
export * from './core/sla-engine.js';
export * from './core/worklog-engine.js';
export * from './core/exporter.js';
export * from './core/manifest-validator.js';
export * from './storage/store.js';
export * from './storage/memory-store.js';
export * from './storage/forge-kvs-store.js';
export * from './resolvers/authz.js';
export * from './resolvers/pulse-resolver.js';
export * from './triggers/issue-updated.js';
