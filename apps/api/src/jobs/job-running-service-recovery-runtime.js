import os from 'node:os';
import { createCrowdsecManager, createManagedServiceManager } from '@yunpanel/host-runtime';
import { createDurableJobRegistry } from './durable-job-registry.js';
import { createJobRecoveryContextReader } from './job-recovery-context.js';
import {
  JobRecoveryRuntimeError,
  jobRecoveryRuntimeInternals,
  resolveJobRecoveryPaths,
} from './job-recovery-runtime.js';
import { createJobRecoveryStore } from './job-recovery-store.js';
import { createJobRegistry } from './job-registry.js';
import { recoverRunningServiceControl } from './job-running-service-recovery.js';
import { createMigrationServiceStatus } from '../migration/local-migration-cli.js';
import { createServerRegistry } from '../runtime/server-registry.js';

const CROWDSEC_BOUNCER_UNIT = 'crowdsec-firewall-bouncer.service';

/**
 * Recovery stays inspect-only: it never re-runs the CrowdSec protection step. An active firewall bouncer is
 * accepted as evidence only while it is really pulling decisions; otherwise the running job stays unresolved.
 */
export async function inspectServiceStateForRecovery(manager, crowdsecInspector, serviceId) {
  const snapshot = await manager.inspect(serviceId);
  if (serviceId !== 'crowdsec') return snapshot;
  const bouncerUnit = Array.isArray(snapshot?.units)
    ? snapshot.units.find((entry) => entry?.unit === CROWDSEC_BOUNCER_UNIT)
    : null;
  if (bouncerUnit?.activeState !== 'active') return snapshot;
  let status;
  try {
    status = await crowdsecInspector.inspectCrowdsec();
  } catch {
    status = null;
  }
  if (status?.bouncer?.pulling !== true) {
    throw new JobRecoveryRuntimeError(
      'job_recovery_crowdsec_bouncer_not_pulling',
      'CrowdSec ağ engelleyicisi karar çekmiyor; iş çözülmeden bırakıldı',
    );
  }
  return snapshot;
}

export async function runRunningServiceControlRecoveryFromStores({
  serverId,
  jobId,
  hostname = os.hostname(),
  env = process.env,
  packaged = false,
  cwd = process.cwd(),
  serverRegistryFactory = createServerRegistry,
  jobRegistryFactory = createJobRegistry,
  durableRegistryFactory = createDurableJobRegistry,
  recoveryStoreFactory = createJobRecoveryStore,
  contextReaderFactory = createJobRecoveryContextReader,
  managedServiceManagerFactory = createManagedServiceManager,
  crowdsecInspectorFactory = createCrowdsecManager,
  serviceStatus = createMigrationServiceStatus(),
  recoverCommand = recoverRunningServiceControl,
} = {}) {
  for (const dependency of [
    serverRegistryFactory,
    jobRegistryFactory,
    durableRegistryFactory,
    recoveryStoreFactory,
    contextReaderFactory,
    managedServiceManagerFactory,
    crowdsecInspectorFactory,
    serviceStatus,
    recoverCommand,
  ]) {
    if (typeof dependency !== 'function') {
      throw new JobRecoveryRuntimeError('job_recovery_runtime_dependencies_invalid', 'Managed service recovery runtime dependencies are invalid');
    }
  }

  const paths = resolveJobRecoveryPaths({ env, packaged, cwd });
  const { jobRegistry, contextReader } = await jobRecoveryRuntimeInternals.initHostScopedRecovery({
    paths,
    serverId,
    hostname,
    serverRegistryFactory,
    jobRegistryFactory,
    durableRegistryFactory,
    recoveryStoreFactory,
    contextReaderFactory,
  });

  const manager = managedServiceManagerFactory();
  if (!manager || typeof manager.inspect !== 'function') {
    throw new JobRecoveryRuntimeError('job_recovery_service_evidence_invalid', 'Managed service recovery evidence provider is invalid');
  }
  const crowdsecInspector = crowdsecInspectorFactory();
  if (!crowdsecInspector || typeof crowdsecInspector.inspectCrowdsec !== 'function') {
    throw new JobRecoveryRuntimeError('job_recovery_service_evidence_invalid', 'Managed service recovery evidence provider is invalid');
  }

  const result = await recoverCommand({
    serverId,
    jobId,
    jobRegistry,
    serviceStatus,
    loadJobContext: (id) => contextReader.read(id),
    inspectServiceState: (serviceId) => inspectServiceStateForRecovery(manager, crowdsecInspector, serviceId),
  });
  return Object.freeze({ ...result, statePaths: paths });
}
