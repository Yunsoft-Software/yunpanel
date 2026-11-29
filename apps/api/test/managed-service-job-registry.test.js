import assert from 'node:assert/strict';
import test from 'node:test';
import { MANAGED_SERVICE_IDS, OPERATIONS } from '@yunpanel/protocol';
import { createJobRegistry, JobRegistryError } from '../src/jobs/job-registry.js';

const serverId = 'server-1';
const servicePackages = {
  nginx: ['nginx'], mariadb: ['mariadb-server'], mysql: ['mysql-server'], docker: ['docker.io', 'docker-compose-v2'], cron: ['cron'],
  postfix: ['postfix', 'postfix-sqlite', 'sqlite3'],
  dovecot: ['dovecot-imapd', 'dovecot-lmtpd', 'dovecot-sieve', 'dovecot-sqlite', 'sqlite3'],
  rspamd: ['rspamd'],
  roundcube: ['roundcube-core', 'roundcube-sqlite3', 'php-fpm'], phpmyadmin: ['phpmyadmin', 'php-fpm', 'php-mysql'],
  elfinder: ['php-fpm', 'php-mbstring', 'php-zip', 'libjs-jquery', 'libjs-jquery-ui'],
  restic: ['restic'],
  rclone: ['rclone'],
  postsrsd: ['postsrsd'],
  redis: ['redis-server'],
  memcached: ['memcached'],
  netdata: ['netdata'],
  goaccess: ['goaccess'],
  crowdsec: ['crowdsec', 'crowdsec-firewall-bouncer', 'ipset'],
};
const serviceUnits = { redis: ['redis-server.service'], crowdsec: ['crowdsec.service', 'crowdsec-firewall-bouncer.service'] };

function serviceState(id, { installed = false, active = false } = {}) {
  const unitless = ['roundcube', 'phpmyadmin', 'elfinder', 'restic', 'rclone', 'goaccess'].includes(id);
  const effectiveActive = unitless ? false : active;
  const configuration = !installed
    ? 'not_checked'
    : ['postfix', 'dovecot', 'rspamd', 'roundcube', 'phpmyadmin', 'elfinder', 'restic', 'rclone'].includes(id) ? 'valid' : 'not_applicable';
  const unitNames = serviceUnits[id] ?? [`${id}.service`];
  return {
    id,
    label: 'must-not-persist',
    category: 'must-not-persist',
    installed,
    active: effectiveActive,
    packages: servicePackages[id].map((packageName) => ({
      packageName,
      installed,
      version: installed ? '1.2.3-1' : null,
      raw: 'PRIVATE',
    })),
    units: unitless ? [] : unitNames.map((unit) => ({
      unit,
      loadState: installed ? 'loaded' : 'not-found',
      activeState: effectiveActive ? 'active' : 'inactive',
      subState: effectiveActive ? 'running' : 'dead',
      unitFileState: installed ? 'enabled' : 'unknown',
      inspectionError: false,
      rawOutput: 'PRIVATE',
    })),
    health: {
      status: !installed ? 'not_installed' : unitless ? 'installed' : effectiveActive ? 'ready' : 'inactive',
      configuration,
      raw: 'PRIVATE',
    },
    stdout: 'PRIVATE',
  };
}

async function enqueueAndClaim(registry, operation, payload) {
  const job = await registry.enqueue({
    serverId,
    type: operation,
    operation,
    payload,
    resourceType: 'system',
    resourceId: serverId,
  });
  const claimed = await registry.claimNext(serverId);
  assert.equal(claimed.job.id, job.id);
  return claimed.job;
}

test('managed service catalog inspection persists only bounded structured state', async () => {
  const registry = createJobRegistry();
  const job = await enqueueAndClaim(registry, OPERATIONS.SYSTEM_SERVICES_INSPECT, {});
  const result = MANAGED_SERVICE_IDS.map((id) => serviceState(id));
  const completed = await registry.complete({ serverId, jobId: job.id, status: 'succeeded', result });

  assert.equal(completed.result.length, MANAGED_SERVICE_IDS.length);
  assert.deepEqual(completed.result.map((entry) => entry.id), MANAGED_SERVICE_IDS);
  assert.ok(!JSON.stringify(completed.result).includes('PRIVATE'));
  assert.equal(Object.hasOwn(completed.result[0], 'label'), false);
  assert.equal(Object.hasOwn(completed.result[0].packages[0], 'raw'), false);
  assert.equal(Object.hasOwn(completed.result[0].health, 'raw'), false);
});

test('Roundcube install accepts package evidence without inventing an active systemd unit', async () => {
  const registry = createJobRegistry();
  const job = await enqueueAndClaim(registry, OPERATIONS.SYSTEM_SERVICE_INSTALL, { serviceId: 'roundcube' });
  const completed = await registry.complete({
    serverId,
    jobId: job.id,
    status: 'succeeded',
    result: { ...serviceState('roundcube', { installed: true }), changed: true },
  });
  assert.equal(completed.result.id, 'roundcube');
  assert.equal(completed.result.active, false);
  assert.deepEqual(completed.result.units, []);
  assert.deepEqual(completed.result.health, { status: 'installed', configuration: 'valid' });
});

test('phpMyAdmin repair preserves verified configuration evidence and strips private extra fields', async () => {
  const registry = createJobRegistry();
  const job = await enqueueAndClaim(registry, OPERATIONS.SYSTEM_SERVICE_INSTALL, { serviceId: 'phpmyadmin' });
  const proof = { version: 1, transactionId: '8edf95c0-72ae-4a31-bd4a-cb95d15a61f1',
    previewSha256: 'a'.repeat(64), fpmSha256: 'b'.repeat(64), nginxSha256: 'c'.repeat(64),
    signonConfigSha256: 'd'.repeat(64), signonBridgeSha256: 'e'.repeat(64),
    applied: true, sideEffects: true, httpHealthy: true, fpmSocketHealthy: true, gatewaySocketHealthy: true };
  const completed = await registry.complete({ serverId, jobId: job.id, status: 'succeeded',
    result: { ...serviceState('phpmyadmin', { installed: true }), changed: true,
      configurationResult: { ...proof, password: 'PRIVATE', stdout: 'PRIVATE' } } });
  assert.deepEqual(completed.result.configurationResult, proof);
  assert.equal(JSON.stringify(completed.result).includes('PRIVATE'), false);
});

test('phpMyAdmin repair rejects successful-looking unverified gateway evidence', async () => {
  const registry = createJobRegistry();
  const job = await enqueueAndClaim(registry, OPERATIONS.SYSTEM_SERVICE_INSTALL, { serviceId: 'phpmyadmin' });
  await assert.rejects(registry.complete({ serverId, jobId: job.id, status: 'succeeded',
    result: { ...serviceState('phpmyadmin', { installed: true }), changed: true,
      configurationResult: { version: 1, transactionId: '8edf95c0-72ae-4a31-bd4a-cb95d15a61f1',
        previewSha256: 'a'.repeat(64), fpmSha256: 'b'.repeat(64), nginxSha256: 'c'.repeat(64),
        signonConfigSha256: 'd'.repeat(64), signonBridgeSha256: 'e'.repeat(64),
        applied: true, sideEffects: true, httpHealthy: true, fpmSocketHealthy: true, gatewaySocketHealthy: false } } }),
  error => error instanceof JobRegistryError && error.code === 'invalid_job_result');
});

test('single-service inspection must return the queued service identity', async () => {
  const registry = createJobRegistry();
  const job = await enqueueAndClaim(registry, OPERATIONS.SYSTEM_SERVICES_INSPECT, { serviceId: 'docker' });
  await assert.rejects(
    registry.complete({ serverId, jobId: job.id, status: 'succeeded', result: serviceState('nginx') }),
    (error) => error instanceof JobRegistryError && error.code === 'invalid_job_result',
  );
});

test('managed service completion rejects forged package and unit identities', async () => {
  const registry = createJobRegistry();
  const job = await enqueueAndClaim(registry, OPERATIONS.SYSTEM_SERVICES_INSPECT, { serviceId: 'roundcube' });
  const forged = serviceState('roundcube', { installed: true });
  forged.packages[0].packageName = 'openssh-server';
  await assert.rejects(
    registry.complete({ serverId, jobId: job.id, status: 'succeeded', result: forged }),
    (error) => error instanceof JobRegistryError && error.code === 'invalid_job_result',
  );
});

test('managed service install requires confirmed installed and active state', async () => {
  const registry = createJobRegistry();
  const job = await enqueueAndClaim(registry, OPERATIONS.SYSTEM_SERVICE_INSTALL, { serviceId: 'mariadb' });
  await assert.rejects(
    registry.complete({ serverId, jobId: job.id, status: 'succeeded', result: { ...serviceState('mariadb'), changed: true } }),
    (error) => error instanceof JobRegistryError && error.code === 'invalid_job_result',
  );

  const validRegistry = createJobRegistry();
  const validJob = await enqueueAndClaim(validRegistry, OPERATIONS.SYSTEM_SERVICE_INSTALL, { serviceId: 'mariadb' });
  const completed = await validRegistry.complete({
    serverId,
    jobId: validJob.id,
    status: 'succeeded',
    result: { ...serviceState('mariadb', { installed: true, active: true }), changed: true },
  });
  assert.equal(completed.result.id, 'mariadb');
  assert.equal(completed.result.changed, true);
});

test('managed service control result must match action and resulting active state', async () => {
  const registry = createJobRegistry();
  const job = await enqueueAndClaim(registry, OPERATIONS.SYSTEM_SERVICE_CONTROL, { serviceId: 'nginx', action: 'stop' });
  const completed = await registry.complete({
    serverId,
    jobId: job.id,
    status: 'succeeded',
    result: { ...serviceState('nginx', { installed: true, active: false }), action: 'stop' },
  });
  assert.equal(completed.result.action, 'stop');
  assert.equal(completed.result.active, false);

  const invalidRegistry = createJobRegistry();
  const invalidJob = await enqueueAndClaim(invalidRegistry, OPERATIONS.SYSTEM_SERVICE_CONTROL, { serviceId: 'nginx', action: 'restart' });
  await assert.rejects(
    invalidRegistry.complete({
      serverId,
      jobId: invalidJob.id,
      status: 'succeeded',
      result: { ...serviceState('nginx', { installed: true, active: false }), action: 'stop' },
    }),
    (error) => error instanceof JobRegistryError && error.code === 'invalid_job_result',
  );
});

test('job enqueue rejects unsupported managed service payloads through protocol validation', async () => {
  const registry = createJobRegistry();
  await assert.rejects(
    registry.enqueue({
      serverId,
      type: 'system.service.install',
      operation: OPERATIONS.SYSTEM_SERVICE_INSTALL,
      payload: { serviceId: 'ssh' },
      resourceType: 'system',
      resourceId: serverId,
    }),
    (error) => error instanceof JobRegistryError && error.code === 'invalid_operation_payload',
  );
});
