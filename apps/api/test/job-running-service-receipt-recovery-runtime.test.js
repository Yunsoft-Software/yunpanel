import assert from 'node:assert/strict';
import test from 'node:test';
import { runRunningServiceReceiptRecoveryFromStores } from '../src/jobs/job-running-service-receipt-recovery-runtime.js';
import { runRunningServiceControlRecoveryFromStores } from '../src/jobs/job-running-service-recovery-runtime.js';

const serverId = 'server-1';
const jobId = '12345678-1234-4234-8234-123456789012';
const hostname = 'host-1';

test('receipt-backed service runtime exposes only private receipt and read-only host evidence', async () => {
  const calls = [];
  const fakeJobRegistry = { marker: 'durable' };
  const result = await runRunningServiceReceiptRecoveryFromStores({
    serverId,
    jobId,
    hostname,
    env: {
      YUNPANEL_SERVER_STORE: '/work/state/servers.json',
      YUNPANEL_JOB_STORE: '/work/state/jobs.json',
    },
    cwd: '/',
    serverRegistryFactory: ({ filePath }) => ({
      async init() { calls.push(['server.init', filePath]); },
      async getServer(id) { calls.push(['server.get', id]); return { id, hostname }; },
    }),
    jobRegistryFactory: () => ({}),
    recoveryStoreFactory: () => ({}),
    durableRegistryFactory: ({ filePath }) => { calls.push(['durable.create', filePath]); return fakeJobRegistry; },
    contextReaderFactory: ({ filePath }) => {
      calls.push(['context.create', filePath]);
      return { async read(id) { calls.push(['context.read', id]); return { id, payload: { serviceId: 'nginx' } }; } };
    },
    receiptStoreFactory: () => ({
      async read(receiptServerId, receiptJobId) {
        calls.push(['receipt.read', receiptServerId, receiptJobId]);
        return { serverId: receiptServerId, jobId: receiptJobId, serviceId: 'nginx' };
      },
    }),
    managedServiceManagerFactory: () => ({
      async inspect(serviceId) {
        calls.push(['service.inspect', serviceId]);
        return { id: serviceId, installed: true, active: true };
      },
    }),
    serviceStatus: async () => ({ apiActive: false, agentActive: false }),
    recoverCommand: async (input) => {
      assert.equal(input.jobRegistry, fakeJobRegistry);
      assert.deepEqual(await input.loadJobContext(jobId), { id: jobId, payload: { serviceId: 'nginx' } });
      assert.equal((await input.readMutationReceipt(serverId, jobId)).jobId, jobId);
      assert.deepEqual(await input.inspectServiceState('nginx'), { id: 'nginx', installed: true, active: true });
      return {
        serverId,
        jobId,
        operation: 'system.service.install',
        serviceId: 'nginx',
        action: null,
        status: 'succeeded',
        recoveryMethod: 'verified_managed_service_receipt_and_state',
        reconciled: true,
      };
    },
  });

  assert.equal(result.reconciled, true);
  assert.deepEqual(calls, [
    ['server.init', '/work/state/servers.json'],
    ['server.get', serverId],
    ['durable.create', '/work/state/jobs.json'],
    ['context.create', '/work/state/jobs.json'],
    ['context.read', jobId],
    ['receipt.read', serverId, jobId],
    ['service.inspect', 'nginx'],
  ]);
});

test('receipt-backed service runtime refuses wrong host before recovery stores or inspectors open', async () => {
  let durableFactories = 0;
  let contextFactories = 0;
  let receiptFactories = 0;
  let managerFactories = 0;
  await assert.rejects(
    runRunningServiceReceiptRecoveryFromStores({
      serverId,
      jobId,
      hostname,
      serverRegistryFactory: () => ({ async init() {}, async getServer() { return { id: serverId, hostname: 'other-host' }; } }),
      jobRegistryFactory: () => ({}),
      recoveryStoreFactory: () => ({}),
      durableRegistryFactory: () => { durableFactories += 1; return {}; },
      contextReaderFactory: () => { contextFactories += 1; return { read: async () => ({}) }; },
      receiptStoreFactory: () => { receiptFactories += 1; return { read: async () => ({}) }; },
      managedServiceManagerFactory: () => { managerFactories += 1; return { inspect: async () => ({}) }; },
      serviceStatus: async () => ({ apiActive: false, agentActive: false }),
      recoverCommand: async () => ({}),
    }),
    { code: 'job_recovery_server_hostname_mismatch' },
  );
  assert.equal(durableFactories, 0);
  assert.equal(contextFactories, 0);
  assert.equal(receiptFactories, 0);
  assert.equal(managerFactories, 0);
});

test('receipt-backed service runtime injects the read-only CrowdSec protection inspector', async () => {
  const calls = [];
  const status = { bouncer: { pulling: true, enforcing: true } };
  let forwarded;
  await runRunningServiceReceiptRecoveryFromStores({
    serverId,
    jobId,
    hostname,
    cwd: '/',
    serverRegistryFactory: () => ({ async init() {}, async getServer(id) { return { id, hostname }; } }),
    jobRegistryFactory: () => ({}),
    recoveryStoreFactory: () => ({}),
    durableRegistryFactory: () => ({}),
    contextReaderFactory: () => ({ read: async () => ({}) }),
    receiptStoreFactory: () => ({ read: async () => ({}) }),
    managedServiceManagerFactory: () => ({
      async inspect() { calls.push(['service.inspect']); return {}; },
      async install() { calls.push(['service.install']); throw new Error('recovery must not mutate'); },
    }),
    crowdsecInspectorFactory: () => ({
      async inspectCrowdsec() { calls.push(['crowdsec.inspect']); return status; },
      async ensureFirewallBouncer() { calls.push(['crowdsec.ensure']); throw new Error('recovery must not mutate'); },
    }),
    serviceStatus: async () => ({ apiActive: false, agentActive: false }),
    recoverCommand: async (input) => {
      forwarded = await input.inspectCrowdsec();
      return {};
    },
  });
  assert.equal(forwarded, status);
  assert.deepEqual(calls, [['crowdsec.inspect']]);
});

function crowdsecSnapshot(bouncerState) {
  return {
    id: 'crowdsec',
    installed: true,
    active: bouncerState === 'active',
    packages: [],
    units: [
      { unit: 'crowdsec.service', activeState: 'active', inspectionError: false },
      { unit: 'crowdsec-firewall-bouncer.service', activeState: bouncerState, inspectionError: false },
    ],
  };
}

async function inspectCrowdsecThroughRuntime(runtime, { bouncerState, bouncerStatus }) {
  const calls = [];
  let inspected;
  await runtime({
    serverId,
    jobId,
    hostname,
    cwd: '/',
    serverRegistryFactory: () => ({ async init() {}, async getServer(id) { return { id, hostname }; } }),
    jobRegistryFactory: () => ({}),
    recoveryStoreFactory: () => ({}),
    durableRegistryFactory: () => ({}),
    contextReaderFactory: () => ({ read: async () => ({}) }),
    receiptStoreFactory: () => ({ read: async () => ({}) }),
    managedServiceManagerFactory: () => ({
      async inspect(serviceId) { calls.push(['service.inspect', serviceId]); return crowdsecSnapshot(bouncerState); },
      async install() { calls.push(['service.install']); throw new Error('recovery must not mutate'); },
    }),
    crowdsecInspectorFactory: () => ({
      async inspectCrowdsec() { calls.push(['crowdsec.inspect']); return bouncerStatus; },
    }),
    serviceStatus: async () => ({ apiActive: false, agentActive: false }),
    recoverCommand: async (input) => {
      try {
        inspected = { snapshot: await input.inspectServiceState('crowdsec') };
      } catch (error) {
        inspected = { error };
      }
      return {};
    },
  });
  return { calls, inspected };
}

test('crowdsec recovery evidence requires an active firewall bouncer to pull decisions, without re-running install', async () => {
  for (const runtime of [runRunningServiceReceiptRecoveryFromStores, runRunningServiceControlRecoveryFromStores]) {
    const notPulling = await inspectCrowdsecThroughRuntime(runtime, {
      bouncerState: 'active',
      bouncerStatus: { bouncer: { active: true, pulling: false, lastPullAt: null } },
    });
    assert.equal(notPulling.inspected.error?.code, 'job_recovery_crowdsec_bouncer_not_pulling');
    assert.deepEqual(notPulling.calls, [['service.inspect', 'crowdsec'], ['crowdsec.inspect']]);

    const failingInspector = await inspectCrowdsecThroughRuntime(runtime, { bouncerState: 'active', bouncerStatus: null });
    assert.equal(failingInspector.inspected.error?.code, 'job_recovery_crowdsec_bouncer_not_pulling');

    const pulling = await inspectCrowdsecThroughRuntime(runtime, {
      bouncerState: 'active',
      bouncerStatus: { bouncer: { active: true, pulling: true, lastPullAt: '2026-11-29T10:00:00Z' } },
    });
    assert.deepEqual(pulling.inspected.snapshot, crowdsecSnapshot('active'));

    const stopped = await inspectCrowdsecThroughRuntime(runtime, { bouncerState: 'inactive', bouncerStatus: null });
    assert.deepEqual(stopped.inspected.snapshot, crowdsecSnapshot('inactive'));
    assert.deepEqual(stopped.calls, [['service.inspect', 'crowdsec']]);
    for (const outcome of [notPulling, failingInspector, pulling, stopped]) {
      assert.equal(outcome.calls.some(([name]) => name === 'service.install'), false);
    }
  }
});
