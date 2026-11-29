import assert from 'node:assert/strict';
import test from 'node:test';
import { OPERATIONS } from '@yunpanel/protocol';
import { recoverRunningServiceReceiptMutation } from '../src/jobs/job-running-service-receipt-recovery.js';
import { managedServiceStateDigest } from '../src/runtime/managed-service-mutation-receipt.js';

const serverId = 'server-1';
const jobId = '12345678-1234-4234-8234-123456789012';

function activeState(version = '1.24.0-1') {
  return {
    id: 'nginx',
    installed: true,
    active: true,
    packages: [{ packageName: 'nginx', installed: true, version }],
    units: [{
      unit: 'nginx.service',
      loadState: 'loaded',
      activeState: 'active',
      subState: 'running',
      unitFileState: 'enabled',
      inspectionError: false,
    }],
  };
}

function roundcubeState(version = '1.6.6+dfsg-2ubuntu0.1') {
  return {
    id: 'roundcube',
    installed: true,
    active: false,
    packages: [
      { packageName: 'roundcube-core', installed: true, version },
      { packageName: 'roundcube-sqlite3', installed: true, version },
      { packageName: 'php-fpm', installed: true, version: '2:8.3+93ubuntu2' },
    ],
    units: [],
    health: { status: 'installed', configuration: 'valid' },
  };
}

function phpMyAdminState(version = '5.2.1+dfsg-3') {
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

function fixture({
  operation = OPERATIONS.SYSTEM_SERVICE_INSTALL,
  action = null,
  receipt = undefined,
  snapshot = undefined,
  serviceId = 'nginx',
  recordedState: recordedStateOverride = undefined,
  crowdsecStatus = { bouncer: { pulling: true, enforcing: true, coversForwardedTraffic: false } },
} = {}) {
  const events = [];
  const completed = [];
  let status = 'running';
  const recordedState = recordedStateOverride ?? (serviceId === 'roundcube'
    ? roundcubeState()
    : serviceId === 'phpmyadmin' ? phpMyAdminState() : serviceId === 'crowdsec' ? crowdsecState() : activeState());
  const defaultReceipt = operation === OPERATIONS.SYSTEM_SERVICE_INSTALL
    ? { serverId, jobId, operation, serviceId, action: null, changed: true, stateDigest: managedServiceStateDigest(recordedState, serviceId) }
    : { serverId, jobId, operation, serviceId, action: 'restart', changed: null, stateDigest: managedServiceStateDigest(recordedState, serviceId) };
  const payload = operation === OPERATIONS.SYSTEM_SERVICE_INSTALL
    ? { serviceId }
    : { serviceId, action };
  const jobRegistry = {
    async getJob() {
      events.push('get');
      return { id: jobId, serverId, status, operation, resourceType: 'system', resourceId: serverId };
    },
    async beginReconciliation(identity) {
      events.push('begin');
      return { ...identity, status: 'running', pending: true };
    },
    async complete(input) {
      events.push('complete');
      completed.push(input);
      status = input.status;
      return { id: jobId, serverId, status, operation, resourceType: 'system', resourceId: serverId, result: input.result };
    },
    async acknowledgeReconciliation(identity) {
      events.push('ack');
      return { ...identity, status: 'succeeded', acknowledged: true };
    },
  };
  return {
    events,
    completed,
    options: {
      serverId,
      jobId,
      jobRegistry,
      serviceStatus: async () => ({ apiActive: false, agentActive: false }),
      inspect: async () => ({
        jobs: [{ jobId, serverId, status: 'running', operation, resourceType: 'system', resourceId: serverId }],
      }),
      loadJobContext: async () => {
        events.push('context');
        return { id: jobId, serverId, status: 'running', operation, resourceType: 'system', resourceId: serverId, payload };
      },
      readMutationReceipt: async () => {
        events.push('receipt');
        return receipt === undefined ? defaultReceipt : receipt;
      },
      inspectServiceState: async () => {
        events.push('evidence');
        if (snapshot instanceof Error) throw snapshot;
        return snapshot === undefined ? recordedState : snapshot;
      },
      inspectCrowdsec: async () => {
        events.push('crowdsec');
        if (crowdsecStatus instanceof Error) throw crowdsecStatus;
        return crowdsecStatus;
      },
      reconcile: async () => {
        events.push('reconcile');
        return { reconciled: true, error: null };
      },
    },
  };
}

test('receipt-backed recovery accepts an installed Roundcube package without a fabricated systemd unit', async () => {
  const fx = fixture({ serviceId: 'roundcube' });
  const result = await recoverRunningServiceReceiptMutation(fx.options);
  assert.equal(result.serviceId, 'roundcube');
  assert.equal(result.action, null);
  assert.equal(result.recoveryMethod, 'verified_managed_service_receipt_and_state');
  assert.deepEqual(fx.events, ['get', 'context', 'receipt', 'evidence', 'begin', 'complete', 'reconcile', 'ack']);
});

test('receipt-backed recovery accepts installed phpMyAdmin packages without a fabricated systemd unit', async () => {
  const fx = fixture({ serviceId: 'phpmyadmin' });
  const result = await recoverRunningServiceReceiptMutation(fx.options);
  assert.equal(result.serviceId, 'phpmyadmin');
  assert.equal(result.action, null);
  assert.equal(result.recoveryMethod, 'verified_managed_service_receipt_and_state');
  assert.deepEqual(fx.events, ['get', 'context', 'receipt', 'evidence', 'begin', 'complete', 'reconcile', 'ack']);
});

for (const input of [
  { operation: OPERATIONS.SYSTEM_SERVICE_INSTALL, action: null },
  { operation: OPERATIONS.SYSTEM_SERVICE_CONTROL, action: 'restart' },
]) {
  test(`receipt-backed recovery completes ${input.operation}${input.action ? `:${input.action}` : ''}`, async () => {
    const fx = fixture(input);
    const result = await recoverRunningServiceReceiptMutation(fx.options);
    assert.equal(result.recoveryMethod, 'verified_managed_service_receipt_and_state');
    assert.equal(result.action, input.action);
    assert.deepEqual(fx.events, ['get', 'context', 'receipt', 'evidence', 'begin', 'complete', 'reconcile', 'ack']);
  });
}

test('missing receipt leaves service mutation unresolved before host inspection', async () => {
  const fx = fixture({ receipt: null });
  await assert.rejects(recoverRunningServiceReceiptMutation(fx.options), { code: 'job_service_receipt_recovery_receipt_missing' });
  assert.deepEqual(fx.events, ['get', 'context', 'receipt']);
});

test('receipt cannot override current unhealthy or inactive service state', async () => {
  const state = activeState();
  state.active = false;
  state.units[0] = { ...state.units[0], activeState: 'inactive', subState: 'dead' };
  const fx = fixture({ snapshot: state });
  await assert.rejects(recoverRunningServiceReceiptMutation(fx.options), { code: 'job_service_receipt_recovery_evidence_not_satisfied' });
  assert.deepEqual(fx.events, ['get', 'context', 'receipt', 'evidence']);
});

test('receipt cannot recover an active service whose safe package or unit state drifted after the mutation', async () => {
  const fx = fixture({ snapshot: activeState('1.24.0-2') });
  await assert.rejects(recoverRunningServiceReceiptMutation(fx.options), { code: 'job_service_receipt_recovery_evidence_not_satisfied' });
  assert.deepEqual(fx.events, ['get', 'context', 'receipt', 'evidence']);
});

test('start and stop controls cannot use receipt-backed restart recovery', async () => {
  for (const action of ['start', 'stop']) {
    const fx = fixture({ operation: OPERATIONS.SYSTEM_SERVICE_CONTROL, action });
    await assert.rejects(recoverRunningServiceReceiptMutation(fx.options), { code: 'job_service_receipt_recovery_operation_unsupported' });
    assert.deepEqual(fx.events, ['get', 'context']);
  }
});

// Receipt recorded before the protection step: ipset missing (old package policy) and the bouncer not yet enabled.
const preProtectionCrowdsecState = () => crowdsecState({ ipsetVersion: null, bouncerState: 'inactive' });

test('CrowdSec install receipt with a stale digest closes on live pulling and enforcing protection', async () => {
  const fx = fixture({ serviceId: 'crowdsec', recordedState: preProtectionCrowdsecState(), snapshot: crowdsecState() });
  const result = await recoverRunningServiceReceiptMutation(fx.options);
  assert.equal(result.serviceId, 'crowdsec');
  assert.equal(result.status, 'succeeded');
  assert.equal(result.recoveryMethod, 'verified_managed_service_receipt_and_crowdsec_protection');
  assert.deepEqual(fx.events, ['get', 'context', 'receipt', 'evidence', 'crowdsec', 'begin', 'complete', 'reconcile', 'ack']);
  assert.equal(fx.completed[0].result.changed, true);
  assert.deepEqual(fx.completed[0].result.configurationResult, {
    ready: true, pulling: true, changed: true, sideEffects: true, coversForwardedTraffic: false,
  });
});

for (const bouncer of [
  { pulling: false, enforcing: true },
  { pulling: true, enforcing: false },
  { pulling: true },
]) {
  test(`CrowdSec install recovery refuses a bouncer with pulling=${bouncer.pulling} enforcing=${bouncer.enforcing}`, async () => {
    const fx = fixture({
      serviceId: 'crowdsec', recordedState: preProtectionCrowdsecState(), snapshot: crowdsecState(), crowdsecStatus: { bouncer },
    });
    await assert.rejects(recoverRunningServiceReceiptMutation(fx.options), { code: 'job_service_receipt_recovery_crowdsec_not_protecting' });
    assert.deepEqual(fx.events, ['get', 'context', 'receipt', 'evidence', 'crowdsec']);
  });
}

test('CrowdSec install recovery refuses missing packages, stopped units, failing inspectors and a non-pulling active bouncer', async () => {
  const notPulling = Object.assign(new Error('not pulling'), { code: 'job_recovery_crowdsec_bouncer_not_pulling' });
  for (const input of [
    { snapshot: preProtectionCrowdsecState(), events: ['get', 'context', 'receipt', 'evidence'] },
    { snapshot: crowdsecState({ bouncerState: 'inactive' }), events: ['get', 'context', 'receipt', 'evidence'] },
    { snapshot: notPulling, events: ['get', 'context', 'receipt', 'evidence'] },
    { snapshot: crowdsecState(), crowdsecStatus: new Error('cscli failed'), events: ['get', 'context', 'receipt', 'evidence', 'crowdsec'] },
  ]) {
    const fx = fixture({ serviceId: 'crowdsec', recordedState: preProtectionCrowdsecState(), ...input });
    await assert.rejects(recoverRunningServiceReceiptMutation(fx.options), { code: 'job_service_receipt_recovery_crowdsec_not_protecting' });
    assert.deepEqual(fx.events, input.events);
  }
});

test('CrowdSec install recovery requires the injected protection inspector', async () => {
  const fx = fixture({ serviceId: 'crowdsec', snapshot: crowdsecState() });
  delete fx.options.inspectCrowdsec;
  await assert.rejects(recoverRunningServiceReceiptMutation(fx.options), { code: 'job_service_receipt_recovery_dependencies_invalid' });
  assert.deepEqual(fx.events, ['get', 'context', 'receipt']);
});

test('CrowdSec install recovery still requires the receipt', async () => {
  const fx = fixture({ serviceId: 'crowdsec', receipt: null, snapshot: crowdsecState() });
  await assert.rejects(recoverRunningServiceReceiptMutation(fx.options), { code: 'job_service_receipt_recovery_receipt_missing' });
  assert.deepEqual(fx.events, ['get', 'context', 'receipt']);
});

test('CrowdSec restart receipts and other installs keep the state digest check', async () => {
  const restart = fixture({
    operation: OPERATIONS.SYSTEM_SERVICE_CONTROL, action: 'restart', serviceId: 'crowdsec',
    recordedState: crowdsecState({ ipsetVersion: '7.19-1ubuntu1' }), snapshot: crowdsecState(),
  });
  await assert.rejects(recoverRunningServiceReceiptMutation(restart.options), { code: 'job_service_receipt_recovery_evidence_not_satisfied' });
  assert.deepEqual(restart.events, ['get', 'context', 'receipt', 'evidence']);

  const phpMyAdmin = fixture({ serviceId: 'phpmyadmin', recordedState: phpMyAdminState('5.2.1+dfsg-2'), snapshot: phpMyAdminState() });
  await assert.rejects(recoverRunningServiceReceiptMutation(phpMyAdmin.options), { code: 'job_service_receipt_recovery_evidence_not_satisfied' });
  assert.deepEqual(phpMyAdmin.events, ['get', 'context', 'receipt', 'evidence']);
});
