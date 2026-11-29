import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  createCrowdsecProtectionManager,
  CrowdsecProtectionError,
  listenUriToApiUrl,
  parseBouncerList,
  readListenUriFromConfig,
} from '../src/crowdsec-protection-manager.js';

const PACKAGE_KEY = 'PkgInstalledKeyAAAAAAAAAAAAAAAAAAAA0123';
const DEFAULT_CONFIG = [
  'common:',
  '  daemonize: true',
  'api:',
  '  client:',
  '    credentials_path: /etc/crowdsec/local_api_credentials.yaml',
  '  server:',
  '    log_level: info',
  '    listen_uri: 127.0.0.1:8080',
  '    profiles_path: /etc/crowdsec/profiles.yaml',
  '',
].join('\n');

/**
 * Simulated host: the bouncer registry behaves like `cscli bouncers`, and the firewall bouncer only
 * pulls decisions when the key in `.local` belongs to the bouncer named in `.id`.
 */
async function createHost({
  configText = DEFAULT_CONFIG,
  localText = `mode: nftables\napi_key: ${PACKAGE_KEY}\n`,
  idText = 'FirewallBouncer-abcdef0123456789abcdef0123456789\n',
  registered = { 'FirewallBouncer-abcdef0123456789abcdef0123456789': PACKAGE_KEY },
  bouncerPulls = true,
} = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'yp-crowdsec-protection-'));
  const configPath = path.join(dir, 'config.yaml');
  const bouncerConfigPath = path.join(dir, 'crowdsec-firewall-bouncer.yaml');
  await writeFile(configPath, configText);
  await writeFile(bouncerConfigPath, 'mode: ${BACKEND}\napi_url: http://127.0.0.1:8080/\napi_key: ${API_KEY}\n');
  if (localText !== null) await writeFile(`${bouncerConfigPath}.local`, localText, { mode: 0o600 });
  if (idText !== null) await writeFile(`${bouncerConfigPath}.id`, idText, { mode: 0o600 });

  let clock = Date.parse('2026-11-29T10:00:00Z');
  let keyCounter = 0;
  const bouncers = new Map(Object.entries(registered).map(([name, key]) => [name, { key, lastPull: null, revoked: false }]));
  const calls = [];
  const issuedKeys = [];

  async function bouncerReadsConfig() {
    if (!bouncerPulls) return;
    const local = await readFile(`${bouncerConfigPath}.local`, 'utf8').catch(() => '');
    const id = (await readFile(`${bouncerConfigPath}.id`, 'utf8').catch(() => '')).trim();
    const key = local.match(/^api_key:\s*(\S+)/m)?.[1];
    const mode = local.match(/^mode:\s*(\S+)/m)?.[1];
    const entry = bouncers.get(id);
    if (entry && !entry.revoked && key === entry.key && mode === 'nftables') entry.lastPull = new Date(clock).toISOString();
  }

  const execFn = async (file, args) => {
    calls.push([file, [...args]]);
    if (file === '/usr/bin/cscli' && args.join(' ') === 'bouncers list -o json') {
      return {
        // Field set verified on CrowdSec 1.8.2: last_pull is JSON null until the first pull.
        stdout: JSON.stringify([...bouncers].map(([name, entry]) => ({
          name,
          ip_address: '127.0.0.1',
          revoked: entry.revoked,
          last_pull: entry.lastPull,
          type: 'crowdsec-firewall-bouncer',
          version: 'v0.0.25',
          created_at: '2026-11-29T09:00:00Z',
          updated_at: '2026-11-29T09:00:00Z',
          auth_type: 'api-key',
        }))),
      };
    }
    if (file === '/usr/bin/cscli' && args[0] === 'bouncers' && args[1] === 'add') {
      if (bouncers.has(args[2])) throw Object.assign(new Error('exists'), { stderr: 'bouncer already exists' });
      keyCounter += 1;
      const key = `IssuedSecretKey${String(keyCounter).padStart(4, '0')}ZZZZZZZZZZZZZZZZ`;
      issuedKeys.push(key);
      bouncers.set(args[2], { key, lastPull: null, revoked: false });
      return { stdout: `${key}\n` };
    }
    if (file === '/usr/bin/cscli' && args[0] === 'bouncers' && args[1] === 'delete') {
      bouncers.delete(args[2]);
      return { stdout: '' };
    }
    if (file === '/usr/bin/systemctl' && (args[0] === 'enable' || args[0] === 'restart')) {
      await bouncerReadsConfig();
      return { stdout: '' };
    }
    throw new Error(`unexpected command ${file} ${args.join(' ')}`);
  };

  const manager = createCrowdsecProtectionManager({
    configPath,
    bouncerConfigPath,
    execFn,
    nowFn: () => clock,
    sleepFn: async (ms) => { clock += ms; },
    pullTimeoutMs: 60_000,
    pollIntervalMs: 2_000,
  });
  return {
    dir, configPath, bouncerConfigPath, manager, calls, bouncers, issuedKeys,
    readLocal: () => readFile(`${bouncerConfigPath}.local`, 'utf8'),
    readId: () => readFile(`${bouncerConfigPath}.id`, 'utf8'),
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

async function captureConsole(operation) {
  const lines = [];
  const original = { log: console.log, error: console.error, warn: console.warn, info: console.info };
  for (const method of Object.keys(original)) console[method] = (...args) => { lines.push(args.join(' ')); };
  try {
    return { value: await operation(), lines };
  } catch (error) {
    return { error, lines };
  } finally {
    Object.assign(console, original);
  }
}

function assertNoSecret(secrets, { value, error, lines }, calls) {
  const surfaces = [
    JSON.stringify(value ?? null),
    error ? `${error.message}\n${error.stack}\n${JSON.stringify(error)}` : '',
    lines.join('\n'),
    JSON.stringify(calls),
  ].join('\n');
  for (const secret of secrets) assert.equal(surfaces.includes(secret), false, 'bouncer API key leaked');
}

const commandsOf = (calls) => calls.map(([file, args]) => `${path.basename(file)} ${args.join(' ')}`);

test('reads the local API address from config.yaml and maps wildcard listeners to loopback', () => {
  assert.equal(readListenUriFromConfig(DEFAULT_CONFIG), '127.0.0.1:8080');
  assert.equal(readListenUriFromConfig('api:\n  client:\n    listen_uri: 1.1.1.1:1\n  server:\n    listen_uri: "0.0.0.0:8081" # all\n'), '0.0.0.0:8081');
  assert.equal(readListenUriFromConfig('server:\n  listen_uri: 10.0.0.1:1\n'), null);
  assert.equal(listenUriToApiUrl('127.0.0.1:8080'), 'http://127.0.0.1:8080/');
  assert.equal(listenUriToApiUrl('0.0.0.0:8081'), 'http://127.0.0.1:8081/');
  assert.equal(listenUriToApiUrl('[::]:8080'), 'http://[::1]:8080/');
  assert.equal(listenUriToApiUrl(null), 'http://127.0.0.1:8080/');
  assert.throws(() => listenUriToApiUrl('127.0.0.1:8080\napi_key: x'), { code: 'crowdsec_api_address_invalid' });
  assert.throws(() => listenUriToApiUrl('host:99999'), { code: 'crowdsec_api_address_invalid' });
});

test('parseBouncerList keeps only non-secret fields', () => {
  const parsed = parseBouncerList(JSON.stringify([
    { name: 'a', last_pull: '2026-11-29T10:00:00Z', revoked: false, api_key: 'x'.repeat(32) },
    { name: 'b', last_pull: null, revoked: true },
  ]));
  assert.deepEqual(Object.keys(parsed[0]).sort(), ['lastPull', 'name', 'type', 'valid', 'version']);
  assert.equal(parsed[0].valid, true);
  assert.equal(parsed[1].valid, false);
  assert.equal(parsed[1].lastPull, null);
  assert.deepEqual(parseBouncerList('null'), []);
  assert.equal(parseBouncerList('not json'), null);
});

test('a valid package registration is left untouched and no new key is requested', async (t) => {
  const host = await createHost();
  t.after(host.cleanup);
  const localBefore = await host.readLocal();
  const idBefore = await host.readId();
  const captured = await captureConsole(() => host.manager.ensureFirewallBouncer());
  assert.equal(captured.error, undefined);
  const result = captured.value;
  assert.equal(result.ready, true);
  assert.equal(result.pulling, true);
  assert.equal(result.registered, false);
  assert.equal(result.changed, false);
  assert.equal(result.sideEffects, false);
  assert.equal(result.bouncerName, 'FirewallBouncer-abcdef0123456789abcdef0123456789');
  assert.equal(result.apiUrl, 'http://127.0.0.1:8080/');
  assert.equal(result.mode, 'nftables');
  assert.deepEqual(result.tables, { ipv4: 'crowdsec', ipv6: 'crowdsec6' });
  assert.deepEqual(result.hooks, ['input']);
  assert.equal(result.coversForwardedTraffic, false);
  assert.equal(result.lastPullAt, '2026-11-29T10:00:00.000Z');
  assert.equal(await host.readLocal(), localBefore);
  assert.equal(await host.readId(), idBefore);
  const commands = commandsOf(host.calls);
  assert.equal(commands.some((entry) => entry.startsWith('cscli bouncers add')), false);
  assert.equal(commands.some((entry) => entry.startsWith('cscli bouncers delete')), false);
  assert.ok(commands.includes('systemctl enable --now crowdsec-firewall-bouncer.service'));
  assert.equal(commands.some((entry) => entry.startsWith('systemctl restart')), false);
  assert.equal((await readdir(host.dir)).some((name) => name.includes('yunpanel-backup')), false);
  assertNoSecret([PACKAGE_KEY], captured, host.calls);
});

test('a missing key re-registers the bouncer under its .id name, writes .local atomically with a backup', async (t) => {
  const host = await createHost({ localText: 'mode: nftables\napi_key: ${API_KEY}\nlog_level: info\n' });
  t.after(host.cleanup);
  const captured = await captureConsole(() => host.manager.ensureFirewallBouncer());
  assert.equal(captured.error, undefined);
  const result = captured.value;
  assert.equal(result.registered, true);
  assert.equal(result.changed, true);
  assert.equal(result.pulling, true);
  const commands = commandsOf(host.calls);
  const deleteIndex = commands.indexOf('cscli bouncers delete FirewallBouncer-abcdef0123456789abcdef0123456789');
  const addIndex = commands.indexOf('cscli bouncers add FirewallBouncer-abcdef0123456789abcdef0123456789 -o raw');
  assert.ok(deleteIndex >= 0 && addIndex > deleteIndex);
  assert.ok(commands.includes('systemctl restart crowdsec-firewall-bouncer.service'));

  const [issuedKey] = host.issuedKeys;
  const local = await host.readLocal();
  assert.equal(local, `mode: nftables\napi_key: ${issuedKey}\nlog_level: info\n`);
  assert.equal(local.includes('api_url'), false);
  assert.equal((await stat(`${host.bouncerConfigPath}.local`)).mode & 0o777, 0o600);
  const backups = (await readdir(host.dir)).filter((name) => name.startsWith('crowdsec-firewall-bouncer.yaml.local.yunpanel-backup-'));
  assert.equal(backups.length, 1);
  assert.equal(await readFile(path.join(host.dir, backups[0]), 'utf8'), 'mode: nftables\napi_key: ${API_KEY}\nlog_level: info\n');
  assert.equal((await stat(path.join(host.dir, backups[0]))).mode & 0o777, 0o600);
  assert.equal((await readdir(host.dir)).some((name) => name.endsWith('.tmp')), false);
  assert.equal(await readFile(host.bouncerConfigPath, 'utf8'), 'mode: ${BACKEND}\napi_url: http://127.0.0.1:8080/\napi_key: ${API_KEY}\n');
  assertNoSecret([issuedKey], captured, host.calls.filter(([, args]) => args[1] !== 'add'));

  host.calls.length = 0;
  const second = await captureConsole(() => host.manager.ensureFirewallBouncer());
  assert.equal(second.error, undefined);
  assert.equal(second.value.registered, false);
  assert.equal(second.value.changed, false);
  assert.equal(commandsOf(host.calls).some((entry) => entry.startsWith('cscli bouncers add')), false);
  assert.equal(await host.readLocal(), local);
  assertNoSecret([issuedKey], second, host.calls);
});

test('a name in .id that is not registered gets a fresh registration under that name', async (t) => {
  const host = await createHost({ registered: {} });
  t.after(host.cleanup);
  const result = await host.manager.ensureFirewallBouncer();
  assert.equal(result.registered, true);
  const commands = commandsOf(host.calls);
  assert.equal(commands.some((entry) => entry.startsWith('cscli bouncers delete')), false);
  assert.ok(commands.includes('cscli bouncers add FirewallBouncer-abcdef0123456789abcdef0123456789 -o raw'));
  assert.equal((await host.readLocal()).includes(PACKAGE_KEY), false);
  assert.equal(JSON.stringify(result).includes(host.issuedKeys[0]), false);
});

test('without .id and .local the fallback yunpanel-firewall name is registered and recorded', async (t) => {
  const host = await createHost({ localText: null, idText: null, registered: {} });
  t.after(host.cleanup);
  const result = await host.manager.ensureFirewallBouncer();
  assert.equal(result.bouncerName, 'yunpanel-firewall');
  assert.equal(await host.readId(), 'yunpanel-firewall\n');
  assert.equal(await host.readLocal(), `mode: nftables\napi_key: ${host.issuedKeys[0]}\n`);
  assert.equal((await stat(`${host.bouncerConfigPath}.id`)).mode & 0o777, 0o600);
  assert.equal((await readdir(host.dir)).some((name) => name.includes('yunpanel-backup')), false);
});

test('a wrong mode is corrected without requesting a new key', async (t) => {
  const host = await createHost({ localText: `mode: iptables\napi_key: ${PACKAGE_KEY}\n` });
  t.after(host.cleanup);
  const result = await host.manager.ensureFirewallBouncer();
  assert.equal(result.registered, false);
  assert.equal(result.changed, true);
  assert.equal(await host.readLocal(), `mode: nftables\napi_key: ${PACKAGE_KEY}\n`);
  assert.equal(commandsOf(host.calls).some((entry) => entry.startsWith('cscli bouncers add')), false);
  assert.ok(commandsOf(host.calls).includes('systemctl restart crowdsec-firewall-bouncer.service'));
  assert.equal(JSON.stringify(result).includes(PACKAGE_KEY), false);
});

test('a non-default local API address is written as api_url, and only once', async (t) => {
  const host = await createHost({ configText: DEFAULT_CONFIG.replace('127.0.0.1:8080', '0.0.0.0:8081') });
  t.after(host.cleanup);
  const result = await host.manager.ensureFirewallBouncer();
  assert.equal(result.apiUrl, 'http://127.0.0.1:8081/');
  assert.equal(result.registered, false);
  assert.equal(await host.readLocal(), `mode: nftables\napi_key: ${PACKAGE_KEY}\napi_url: http://127.0.0.1:8081/\n`);
  host.calls.length = 0;
  const second = await host.manager.ensureFirewallBouncer();
  assert.equal(second.changed, false);
  assert.equal(commandsOf(host.calls).some((entry) => entry.startsWith('systemctl restart')), false);
});

test('the step fails when the bouncer never reports a last pull, without leaking the key', async (t) => {
  const host = await createHost({ localText: null, bouncerPulls: false });
  t.after(host.cleanup);
  const captured = await captureConsole(() => host.manager.ensureFirewallBouncer());
  assert.ok(captured.error instanceof CrowdsecProtectionError);
  assert.equal(captured.error.code, 'crowdsec_bouncer_not_pulling');
  const listCalls = host.calls.filter(([, args]) => args.join(' ') === 'bouncers list -o json');
  assert.ok(listCalls.length > 2 && listCalls.length <= 33, 'polling is bounded');
  assertNoSecret([host.issuedKeys[0]], captured, host.calls.filter(([, args]) => args[1] !== 'add'));
});

test('a stale last pull does not count as pulling', async (t) => {
  const host = await createHost({ bouncerPulls: false });
  t.after(host.cleanup);
  host.bouncers.get('FirewallBouncer-abcdef0123456789abcdef0123456789').lastPull = '2026-11-28T10:00:00Z';
  await assert.rejects(host.manager.ensureFirewallBouncer(), { code: 'crowdsec_bouncer_not_pulling' });
  host.bouncers.get('FirewallBouncer-abcdef0123456789abcdef0123456789').lastPull = '0001-01-01T00:00:00Z';
  await assert.rejects(host.manager.ensureFirewallBouncer(), { code: 'crowdsec_bouncer_not_pulling' });
});

test('registration command failures never echo command output', async (t) => {
  const host = await createHost({ localText: null, registered: {} });
  t.after(host.cleanup);
  const manager = createCrowdsecProtectionManager({
    configPath: host.configPath,
    bouncerConfigPath: host.bouncerConfigPath,
    execFn: async (file, args) => {
      if (args.join(' ') === 'bouncers list -o json') return { stdout: '[]' };
      throw Object.assign(new Error('failed LeakedKeyMaterial0123456789'), { stdout: 'LeakedKeyMaterial0123456789', stderr: 'LeakedKeyMaterial0123456789' });
    },
  });
  const captured = await captureConsole(() => manager.ensureFirewallBouncer());
  assert.equal(captured.error.code, 'crowdsec_bouncer_register_failed');
  assertNoSecret(['LeakedKeyMaterial0123456789'], captured, []);
  await assert.rejects(readFile(`${host.bouncerConfigPath}.local`), { code: 'ENOENT' });
});

test('a missing CrowdSec config fails closed before any command', async (t) => {
  const host = await createHost();
  t.after(host.cleanup);
  await rm(host.configPath);
  await assert.rejects(host.manager.ensureFirewallBouncer(), { code: 'crowdsec_config_missing' });
  assert.equal(host.calls.length, 0);
});

test('a revoked registration is deleted and registered again under the same name', async (t) => {
  const host = await createHost();
  t.after(host.cleanup);
  host.bouncers.get('FirewallBouncer-abcdef0123456789abcdef0123456789').revoked = true;
  const result = await host.manager.ensureFirewallBouncer();
  assert.equal(result.registered, true);
  assert.equal(result.pulling, true);
  const commands = commandsOf(host.calls);
  const deleteIndex = commands.indexOf('cscli bouncers delete FirewallBouncer-abcdef0123456789abcdef0123456789');
  assert.ok(deleteIndex >= 0 && commands.indexOf('cscli bouncers add FirewallBouncer-abcdef0123456789abcdef0123456789 -o raw') > deleteIndex);
  assert.equal((await host.readLocal()).includes(PACKAGE_KEY), false);
  assert.equal(JSON.stringify(result).includes(host.issuedKeys[0]), false);
});
