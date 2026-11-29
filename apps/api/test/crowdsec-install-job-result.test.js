import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { OPERATIONS } from '@yunpanel/protocol';
import { createCrowdsecProtectionManager, createManagedServiceManager } from '@yunpanel/host-runtime';
import { createJobRegistry, JobRegistryError } from '../src/jobs/job-registry.js';

const serverId = 'server-1';
const PACKAGE_KEY = 'PkgInstalledKeyAAAAAAAAAAAAAAAAAAAA0123';
const BOUNCER_NAME = 'FirewallBouncer-abcdef0123456789abcdef0123456789';
const ACTIVE_UNIT = 'LoadState=loaded\nActiveState=active\nSubState=running\nUnitFileState=enabled\n';
const INACTIVE_UNIT = 'LoadState=loaded\nActiveState=inactive\nSubState=dead\nUnitFileState=enabled\n';
const NOT_FOUND_UNIT = 'LoadState=not-found\nActiveState=inactive\nSubState=dead\nUnitFileState=\n';
const CROWDSEC_CONFIG = [
  'api:',
  '  server:',
  '    listen_uri: 127.0.0.1:8080',
  '',
].join('\n');

/**
 * One simulated Ubuntu host shared by the package installer and the CrowdSec protection step: the
 * distro postinst already registered the firewall bouncer (`.local` key + `.id` name), and the bouncer
 * pulls decisions only when the key in `.local` belongs to the bouncer named in `.id`.
 */
async function createCrowdsecHost() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'yp-crowdsec-install-job-'));
  const configPath = path.join(dir, 'config.yaml');
  const bouncerConfigPath = path.join(dir, 'crowdsec-firewall-bouncer.yaml');
  await writeFile(configPath, CROWDSEC_CONFIG);
  await writeFile(bouncerConfigPath, 'mode: ${BACKEND}\napi_url: http://127.0.0.1:8080/\napi_key: ${API_KEY}\n');
  await writeFile(`${bouncerConfigPath}.local`, `mode: nftables\napi_key: ${PACKAGE_KEY}\n`, { mode: 0o600 });
  await writeFile(`${bouncerConfigPath}.id`, `${BOUNCER_NAME}\n`, { mode: 0o600 });

  let clock = Date.parse('2026-11-29T10:00:00Z');
  const installed = new Set();
  const active = new Set();
  const bouncers = new Map([[BOUNCER_NAME, { key: PACKAGE_KEY, lastPull: null }]]);

  async function bouncerReadsConfig() {
    const local = await readFile(`${bouncerConfigPath}.local`, 'utf8').catch(() => '');
    const id = (await readFile(`${bouncerConfigPath}.id`, 'utf8').catch(() => '')).trim();
    const key = local.match(/^api_key:\s*(\S+)/m)?.[1];
    const entry = bouncers.get(id);
    if (entry && key === entry.key) entry.lastPull = new Date(clock).toISOString();
  }

  async function exec(file, args) {
    const command = path.basename(file);
    if (command === 'dpkg-query') {
      if (!installed.has(args.at(-1))) throw new Error('not installed');
      return { stdout: 'install ok installed\t1.8.2' };
    }
    if (command === 'apt-get') {
      if (args[0] === 'install') for (const packageName of args.filter((arg) => !arg.startsWith('-')).slice(1)) installed.add(packageName);
      return { stdout: '' };
    }
    if (command === 'cscli' && args.join(' ') === 'bouncers list -o json') {
      return {
        stdout: JSON.stringify([...bouncers].map(([name, entry]) => ({
          name, ip_address: '127.0.0.1', revoked: false, last_pull: entry.lastPull,
          type: 'crowdsec-firewall-bouncer', version: 'v0.0.25', auth_type: 'api-key',
        }))),
      };
    }
    if (command === 'cscli' && args[0] === 'bouncers' && args[1] === 'add') {
      const key = 'IssuedSecretKey0001ZZZZZZZZZZZZZZZZ';
      bouncers.set(args[2], { key, lastPull: null });
      return { stdout: `${key}\n` };
    }
    if (command === 'cscli' && args[0] === 'bouncers' && args[1] === 'delete') {
      bouncers.delete(args[2]);
      return { stdout: '' };
    }
    if (command === 'cscli') return { stdout: '' };
    if (command === 'systemctl' && args[0] === 'show') {
      if (args[1] === 'fail2ban.service') return { stdout: NOT_FOUND_UNIT };
      return { stdout: active.has(args[1]) ? ACTIVE_UNIT : INACTIVE_UNIT };
    }
    if (command === 'systemctl' && args[0] === 'enable') {
      active.add(args.at(-1));
      if (args.at(-1) === 'crowdsec-firewall-bouncer.service') await bouncerReadsConfig();
      return { stdout: '' };
    }
    if (command === 'systemctl' && args[0] === 'restart') {
      if (args.at(-1) === 'crowdsec-firewall-bouncer.service') await bouncerReadsConfig();
      return { stdout: '' };
    }
    if (command === 'systemctl' && args[0] === 'reload') return { stdout: '' };
    if (command === 'systemctl' && args.join(' ') === 'daemon-reload') return { stdout: '' };
    // iptables + ipset layout probes of the firewall bouncer: sets exist and INPUT drops them; no Docker.
    if (command === 'ipset') return { stdout: 'crowdsec-blacklists\ncrowdsec6-blacklists\n' };
    if ((command === 'iptables' || command === 'ip6tables') && args.join(' ') === '-S INPUT') {
      const set = command === 'iptables' ? 'crowdsec-blacklists' : 'crowdsec6-blacklists';
      return { stdout: `-P INPUT ACCEPT\n-A INPUT -m set --match-set ${set} src -j DROP\n` };
    }
    if (command === 'iptables' || command === 'ip6tables') throw new Error('No chain/target/match by that name.');
    throw new Error(`unexpected command ${command} ${args.join(' ')}`);
  }

  const protection = createCrowdsecProtectionManager({
    configPath,
    bouncerConfigPath,
    scenariosDir: path.join(dir, 'scenarios'),
    bouncerUnitDropInPath: path.join(dir, 'crowdsec-firewall-bouncer.service.d', 'yunpanel.conf'),
    execFn: exec,
    nowFn: () => clock,
    sleepFn: async (ms) => { clock += ms; },
    pullTimeoutMs: 60_000,
    pollIntervalMs: 2_000,
  });
  const services = createManagedServiceManager({
    run: exec,
    configureCrowdsec: () => protection.ensureFirewallBouncer(),
  });
  return { dir, services, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

async function withRegistry(operation) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'yp-crowdsec-install-registry-'));
  const filePath = path.join(dir, 'jobs.json');
  try {
    return await operation({ registry: createJobRegistry({ filePath }), filePath });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function claimCrowdsecInstall(registry) {
  const job = await registry.enqueue({
    serverId,
    type: OPERATIONS.SYSTEM_SERVICE_INSTALL,
    operation: OPERATIONS.SYSTEM_SERVICE_INSTALL,
    payload: { serviceId: 'crowdsec' },
    resourceType: 'system',
    resourceId: serverId,
  });
  const claimed = await registry.claimNext(serverId);
  assert.equal(claimed.job.id, job.id);
  return claimed.job;
}

async function realInstallResult() {
  const host = await createCrowdsecHost();
  try {
    return await host.services.install('crowdsec');
  } finally {
    await host.cleanup();
  }
}

const rejectsResult = (error) => error instanceof JobRegistryError && error.code === 'invalid_job_result';

test('CrowdSec install result from the real host managers completes the queued job without the bouncer key', async () => {
  const result = await realInstallResult();
  assert.equal(result.configurationResult.ready, true);
  assert.equal(result.configurationResult.pulling, true);

  await withRegistry(async ({ registry, filePath }) => {
    const job = await claimCrowdsecInstall(registry);
    const completed = await registry.complete({ serverId, jobId: job.id, status: 'succeeded', result });
    assert.equal(completed.status, 'succeeded');
    assert.equal(completed.result.id, 'crowdsec');
    assert.equal(completed.result.installed, true);
    assert.equal(completed.result.active, true);
    assert.equal(completed.result.changed, true);

    const evidence = completed.result.configurationResult;
    assert.equal(evidence.ready, true);
    assert.equal(evidence.pulling, true);
    assert.equal(typeof evidence.sideEffects, 'boolean');
    assert.equal(evidence.changed, evidence.sideEffects);
    assert.equal(evidence.bouncerName, BOUNCER_NAME);
    assert.equal(typeof evidence.mode, 'string');
    assert.equal(evidence.lastPullAt, result.configurationResult.lastPullAt);
    assert.equal(evidence.coversForwardedTraffic, result.configurationResult.coversForwardedTraffic);
    assert.equal(evidence.reregisteredAfterPullTimeout, false);
    assert.deepEqual(evidence.scenario, {
      name: result.configurationResult.scenario.name,
      changed: result.configurationResult.scenario.changed,
    });
    // Host paths and the local API address are not part of the job evidence.
    assert.equal(Object.hasOwn(evidence, 'apiUrl'), false);

    const stored = await registry.getJob(job.id);
    assert.equal(stored.status, 'succeeded');
    assert.deepEqual(stored.result.configurationResult, evidence);
    const persisted = await readFile(filePath, 'utf8');
    assert.equal(persisted.includes(PACKAGE_KEY), false);
    assert.equal(JSON.stringify(stored).includes(PACKAGE_KEY), false);
    assert.equal(persisted.includes('IssuedSecretKey'), false);
  });
});

test('CrowdSec install result is rejected unless the bouncer is ready and pulling', async () => {
  const result = await realInstallResult();
  for (const override of [{ pulling: false }, { ready: false }, { pulling: undefined }, { pulling: 'true' }]) {
    await withRegistry(async ({ registry }) => {
      const job = await claimCrowdsecInstall(registry);
      await assert.rejects(registry.complete({ serverId, jobId: job.id, status: 'succeeded',
        result: { ...result, configurationResult: { ...result.configurationResult, ...override } } }), rejectsResult);
      assert.equal((await registry.getJob(job.id)).status, 'running');
    });
  }
});

test('CrowdSec install result carrying a key is rejected and the key is never stored', async () => {
  const result = await realInstallResult();
  const secret = 'LeakedBouncerKey0123456789ABCDEFGHIJ';
  const forged = [
    { apiKey: secret },
    { api_key: secret },
    { scenario: { ...result.configurationResult.scenario, apiKey: secret } },
    { mode: secret },
    { bouncerName: `${secret}\n` },
    { lastPullAt: secret },
    { tables: { ipv4: 'crowdsec', ipv6: `api_key: ${secret}` } },
    { chains: ['INPUT', `${secret}!`] },
  ];
  for (const override of forged) {
    await withRegistry(async ({ registry, filePath }) => {
      const job = await claimCrowdsecInstall(registry);
      await assert.rejects(registry.complete({ serverId, jobId: job.id, status: 'succeeded',
        result: { ...result, configurationResult: { ...result.configurationResult, ...override } } }), rejectsResult);
      assert.equal((await readFile(filePath, 'utf8')).includes(secret), false);
    });
  }
});

test('CrowdSec install result drops unknown fields and keeps only typed bouncer names', async () => {
  const result = await realInstallResult();
  await withRegistry(async ({ registry, filePath }) => {
    const job = await claimCrowdsecInstall(registry);
    const completed = await registry.complete({ serverId, jobId: job.id, status: 'succeeded', result: { ...result,
      configurationResult: {
        ...result.configurationResult,
        mode: 'iptables',
        chains: ['INPUT', 'DOCKER-USER'],
        ipsets: { ipv4: 'crowdsec-blacklists', ipv6: 'crowdsec6-blacklists' },
        coversForwardedTraffic: true,
        stdout: 'PRIVATE',
        scenario: { ...result.configurationResult.scenario, raw: 'PRIVATE' },
      } } });
    assert.equal(completed.status, 'succeeded');
    const evidence = completed.result.configurationResult;
    assert.equal(evidence.mode, 'iptables');
    assert.deepEqual(evidence.chains, ['INPUT', 'DOCKER-USER']);
    assert.deepEqual(evidence.ipsets, { ipv4: 'crowdsec-blacklists', ipv6: 'crowdsec6-blacklists' });
    assert.equal(evidence.coversForwardedTraffic, true);
    assert.equal(Object.hasOwn(evidence, 'stdout'), false);
    assert.deepEqual(Object.keys(evidence.scenario).sort(), ['changed', 'name']);
    assert.equal((await readFile(filePath, 'utf8')).includes('PRIVATE'), false);
  });
});

test('CrowdSec bouncer evidence is not accepted for another managed service', async () => {
  const result = await realInstallResult();
  await withRegistry(async ({ registry }) => {
    const job = await registry.enqueue({
      serverId,
      type: OPERATIONS.SYSTEM_SERVICE_INSTALL,
      operation: OPERATIONS.SYSTEM_SERVICE_INSTALL,
      payload: { serviceId: 'phpmyadmin' },
      resourceType: 'system',
      resourceId: serverId,
    });
    await registry.claimNext(serverId);
    const phpMyAdmin = {
      id: 'phpmyadmin', installed: true, active: false, changed: true,
      packages: ['phpmyadmin', 'php-fpm', 'php-mysql'].map((packageName) => ({ packageName, installed: true, version: '1' })),
      units: [],
      health: { status: 'installed', configuration: 'valid' },
      configurationResult: result.configurationResult,
    };
    await assert.rejects(registry.complete({ serverId, jobId: job.id, status: 'succeeded', result: phpMyAdmin }), rejectsResult);
  });
});
