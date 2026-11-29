import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { OPERATIONS } from '@yunpanel/protocol';
import { createDurableJobRegistry } from '../src/jobs/durable-job-registry.js';
import { createJobRecoveryContextReader } from '../src/jobs/job-recovery-context.js';
import { createJobRegistry } from '../src/jobs/job-registry.js';
import { recoverRunningServiceReceiptMutation } from '../src/jobs/job-running-service-receipt-recovery.js';
import { createManagedServiceMutationReceiptStore } from '../src/runtime/managed-service-mutation-receipt.js';
import { createServerRegistry } from '../src/runtime/server-registry.js';

function nginxActiveState() {
  return {
    id: 'nginx',
    installed: true,
    active: true,
    packages: [{ packageName: 'nginx', installed: true, version: '1.24.0-1' }],
    units: [{
      unit: 'nginx.service',
      loadState: 'loaded',
      activeState: 'active',
      subState: 'running',
      unitFileState: 'enabled',
      inspectionError: false,
    }],
    health: { status: 'ready', configuration: 'not_applicable' },
  };
}

function roundcubeInstalledState() {
  return {
    id: 'roundcube',
    installed: true,
    active: false,
    packages: [
      { packageName: 'roundcube-core', installed: true, version: '1.6.6+dfsg-2ubuntu0.1' },
      { packageName: 'roundcube-sqlite3', installed: true, version: '1.6.6+dfsg-2ubuntu0.1' },
      { packageName: 'php-fpm', installed: true, version: '2:8.3+93ubuntu2' },
    ],
    units: [],
    health: { status: 'installed', configuration: 'valid' },
  };
}

async function fixture(t, operation, payload) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'yunpanel-service-receipt-recovery-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const serverRegistry = createServerRegistry({ filePath: path.join(root, 'servers.json') });
  await serverRegistry.init();
  const server = await serverRegistry.createLocalServer({ hostname: 'service-receipt-recovery-host' });
  const jobStore = path.join(root, 'jobs.json');

  const first = createDurableJobRegistry({ filePath: jobStore, registryFactory: createJobRegistry });
  await first.init();
  const queued = await first.enqueue({
    serverId: server.id,
    type: operation,
    operation,
    payload,
    resourceType: 'system',
    resourceId: server.id,
  });
  const claimed = await first.claimNext(server.id);
  assert.equal(claimed.job.id, queued.id);

  const restarted = createDurableJobRegistry({ filePath: jobStore, registryFactory: createJobRegistry });
  await restarted.init();
  assert.equal(restarted.recovery().jobs[0].jobId, queued.id);

  return {
    server,
    jobId: queued.id,
    jobRegistry: restarted,
    contextReader: createJobRecoveryContextReader({ filePath: jobStore }),
    receiptStore: createManagedServiceMutationReceiptStore({ root: path.join(root, 'receipts') }),
  };
}

const stoppedConsumers = async () => ({ apiActive: false, agentActive: false });

for (const scenario of [
  {
    name: 'install',
    operation: OPERATIONS.SYSTEM_SERVICE_INSTALL,
    payload: { serviceId: 'nginx' },
    receipt: { operation: OPERATIONS.SYSTEM_SERVICE_INSTALL, serviceId: 'nginx', changed: true },
    state: nginxActiveState,
  },
  {
    name: 'restart',
    operation: OPERATIONS.SYSTEM_SERVICE_CONTROL,
    payload: { serviceId: 'nginx', action: 'restart' },
    receipt: { operation: OPERATIONS.SYSTEM_SERVICE_CONTROL, serviceId: 'nginx', action: 'restart' },
    state: nginxActiveState,
  },
  {
    name: 'Roundcube install',
    operation: OPERATIONS.SYSTEM_SERVICE_INSTALL,
    payload: { serviceId: 'roundcube' },
    receipt: { operation: OPERATIONS.SYSTEM_SERVICE_INSTALL, serviceId: 'roundcube', changed: true },
    state: roundcubeInstalledState,
  },
]) {
  test(`verified ${scenario.name} receipt closes the same durable service mutation`, async (t) => {
    const fx = await fixture(t, scenario.operation, scenario.payload);
    const recordedState = scenario.state();
    await fx.receiptStore.write({
      serverId: fx.server.id,
      jobId: fx.jobId,
      ...scenario.receipt,
      state: recordedState,
    });

    const recovered = await recoverRunningServiceReceiptMutation({
      serverId: fx.server.id,
      jobId: fx.jobId,
      jobRegistry: fx.jobRegistry,
      serviceStatus: stoppedConsumers,
      loadJobContext: (id) => fx.contextReader.read(id),
      readMutationReceipt: (serverId, jobId) => fx.receiptStore.read(serverId, jobId),
      inspectServiceState: async () => recordedState,
    });

    assert.equal(recovered.status, 'succeeded');
    assert.equal(recovered.recoveryMethod, 'verified_managed_service_receipt_and_state');
    assert.equal(fx.jobRegistry.recovery(), null);
    assert.deepEqual(fx.jobRegistry.recoveryRecord().jobs, []);

    const terminal = await fx.jobRegistry.getJob(fx.jobId);
    assert.equal(terminal.status, 'succeeded');
    assert.equal(terminal.result.id, scenario.payload.serviceId);
    assert.equal(terminal.result.active, scenario.payload.serviceId !== 'roundcube');
    if (scenario.operation === OPERATIONS.SYSTEM_SERVICE_INSTALL) assert.equal(terminal.result.changed, true);
    else assert.equal(terminal.result.action, 'restart');
  });
}

function crowdsecState({ ipsetVersion = '7.19-1ubuntu2', bouncerState = 'active' } = {}) {
  const unit = (name, activeState) => ({
    unit: name,
    loadState: 'loaded',
    activeState,
    subState: activeState === 'active' ? 'running' : 'dead',
    unitFileState: 'enabled',
    inspectionError: false,
  });
  return {
    id: 'crowdsec',
    installed: ipsetVersion !== null,
    active: bouncerState === 'active',
    packages: [
      { packageName: 'crowdsec', installed: true, version: '1.4.6-6ubuntu0.24.04.1' },
      { packageName: 'crowdsec-firewall-bouncer', installed: true, version: '0.0.25-2' },
      { packageName: 'ipset', installed: ipsetVersion !== null, version: ipsetVersion },
    ],
    units: [unit('crowdsec.service', 'active'), unit('crowdsec-firewall-bouncer.service', bouncerState)],
    health: { status: bouncerState === 'active' ? 'ready' : 'inactive', configuration: 'valid' },
  };
}

function phpMyAdminState(version) {
  return {
    id: 'phpmyadmin',
    installed: true,
    active: false,
    packages: [
      { packageName: 'phpmyadmin', installed: true, version },
      { packageName: 'php-fpm', installed: true, version: '2:8.3+93ubuntu2' },
      { packageName: 'php-mysql', installed: true, version: '2:8.3+93ubuntu2' },
    ],
    units: [],
    health: { status: 'installed', configuration: 'valid' },
  };
}

// Receipt written before the protection step: ipset not yet installed and the bouncer not yet enabled.
const preProtectionCrowdsecState = () => crowdsecState({ ipsetVersion: null, bouncerState: 'inactive' });

async function crowdsecInstallFixture(t, { writeReceipt = true } = {}) {
  const fx = await fixture(t, OPERATIONS.SYSTEM_SERVICE_INSTALL, { serviceId: 'crowdsec' });
  if (writeReceipt) {
    await fx.receiptStore.write({
      serverId: fx.server.id,
      jobId: fx.jobId,
      operation: OPERATIONS.SYSTEM_SERVICE_INSTALL,
      serviceId: 'crowdsec',
      changed: true,
      state: preProtectionCrowdsecState(),
    });
  }
  return fx;
}

function recoverWith(fx, { snapshot, bouncer }) {
  return recoverRunningServiceReceiptMutation({
    serverId: fx.server.id,
    jobId: fx.jobId,
    jobRegistry: fx.jobRegistry,
    serviceStatus: stoppedConsumers,
    loadJobContext: (id) => fx.contextReader.read(id),
    readMutationReceipt: (serverId, jobId) => fx.receiptStore.read(serverId, jobId),
    inspectServiceState: async () => snapshot,
    inspectCrowdsec: async () => ({ bouncer }),
  });
}

async function assertStillRunning(fx) {
  const job = await fx.jobRegistry.getJob(fx.jobId);
  assert.equal(job.status, 'running');
  assert.equal(fx.jobRegistry.recovery().jobs[0].jobId, fx.jobId);
}

test('stale-digest CrowdSec install receipt closes the durable job on live pulling and enforcing protection', async (t) => {
  const fx = await crowdsecInstallFixture(t);
  const recovered = await recoverWith(fx, {
    snapshot: crowdsecState(),
    bouncer: { pulling: true, enforcing: true, coversForwardedTraffic: true, lastPullAt: '2026-11-29T10:00:00Z' },
  });

  assert.equal(recovered.status, 'succeeded');
  assert.equal(recovered.reconciled, true);
  assert.equal(fx.jobRegistry.recovery(), null);
  assert.deepEqual(fx.jobRegistry.recoveryRecord().jobs, []);

  const terminal = await fx.jobRegistry.getJob(fx.jobId);
  assert.equal(terminal.status, 'succeeded');
  assert.equal(terminal.result.id, 'crowdsec');
  assert.equal(terminal.result.active, true);
  assert.equal(terminal.result.changed, true);
  assert.deepEqual(terminal.result.configurationResult, {
    ready: true, pulling: true, changed: true, sideEffects: true, coversForwardedTraffic: true,
  });
});

for (const bouncer of [{ pulling: false, enforcing: true }, { pulling: true, enforcing: false }]) {
  test(`CrowdSec install recovery leaves the durable job running when pulling=${bouncer.pulling} enforcing=${bouncer.enforcing}`, async (t) => {
    const fx = await crowdsecInstallFixture(t);
    await assert.rejects(
      recoverWith(fx, { snapshot: crowdsecState(), bouncer }),
      { code: 'job_service_receipt_recovery_crowdsec_not_protecting' },
    );
    await assertStillRunning(fx);
  });
}

test('CrowdSec install recovery without a receipt keeps the receipt requirement', async (t) => {
  const fx = await crowdsecInstallFixture(t, { writeReceipt: false });
  await assert.rejects(
    recoverWith(fx, { snapshot: crowdsecState(), bouncer: { pulling: true, enforcing: true } }),
    { code: 'job_service_receipt_recovery_receipt_missing' },
  );
  await assertStillRunning(fx);
});

test('phpMyAdmin install recovery still rejects a stale receipt digest', async (t) => {
  const fx = await fixture(t, OPERATIONS.SYSTEM_SERVICE_INSTALL, { serviceId: 'phpmyadmin' });
  await fx.receiptStore.write({
    serverId: fx.server.id, jobId: fx.jobId, operation: OPERATIONS.SYSTEM_SERVICE_INSTALL,
    serviceId: 'phpmyadmin', changed: true, state: phpMyAdminState('5.2.1+dfsg-2'),
  });
  await assert.rejects(
    recoverWith(fx, { snapshot: phpMyAdminState('5.2.1+dfsg-3'), bouncer: { pulling: true, enforcing: true } }),
    { code: 'job_service_receipt_recovery_evidence_not_satisfied' },
  );
  await assertStillRunning(fx);
});

test('CrowdSec restart recovery still rejects a stale receipt digest', async (t) => {
  const fx = await fixture(t, OPERATIONS.SYSTEM_SERVICE_CONTROL, { serviceId: 'crowdsec', action: 'restart' });
  await fx.receiptStore.write({
    serverId: fx.server.id, jobId: fx.jobId, operation: OPERATIONS.SYSTEM_SERVICE_CONTROL,
    serviceId: 'crowdsec', action: 'restart', state: crowdsecState({ ipsetVersion: '7.19-1ubuntu1' }),
  });
  await assert.rejects(
    recoverWith(fx, { snapshot: crowdsecState(), bouncer: { pulling: true, enforcing: true } }),
    { code: 'job_service_receipt_recovery_evidence_not_satisfied' },
  );
  await assertStillRunning(fx);
});
