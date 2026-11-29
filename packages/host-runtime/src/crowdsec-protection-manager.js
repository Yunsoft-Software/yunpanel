import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const CROWDSEC_CONFIG_PATH = '/etc/crowdsec/config.yaml';
export const CROWDSEC_FIREWALL_BOUNCER_CONFIG_PATH = '/etc/crowdsec/bouncers/crowdsec-firewall-bouncer.yaml';
export const CROWDSEC_FIREWALL_BOUNCER_UNIT = 'crowdsec-firewall-bouncer.service';
export const CROWDSEC_UNIT = 'crowdsec.service';
export const CROWDSEC_SCENARIOS_DIR = '/etc/crowdsec/scenarios';
/** Scenario shipped with YunPanel; installed as a local CrowdSec scenario, never fetched from the hub. */
export const WORDPRESS_LOGIN_SCENARIO = Object.freeze({
  name: 'yunpanel/wordpress-login-bf',
  fileName: 'yunpanel-wordpress-login-bf.yaml',
  sourcePath: fileURLToPath(new URL('./crowdsec-scenarios/yunpanel-wordpress-login-bf.yaml', import.meta.url)),
});
export const DEFAULT_FIREWALL_BOUNCER_NAME = 'yunpanel-firewall';
export const DEFAULT_LOCAL_API_URL = 'http://127.0.0.1:8080/';
export const DEFAULT_PULL_MAX_AGE_MS = 10 * 60 * 1000;
/**
 * crowdsec-firewall-bouncer 0.0.25 (Ubuntu 24.04) runs in iptables mode: its nftables backend writes IPv4
 * set elements byte-reversed. Set names are the package defaults; INPUT is always protected and Docker's
 * DOCKER-USER chain is added when it exists, so ports published by Docker are covered too.
 */
export const FIREWALL_BOUNCER_LAYOUT = Object.freeze({
  mode: 'iptables',
  ipsets: Object.freeze({ ipv4: 'crowdsec-blacklists', ipv6: 'crowdsec6-blacklists' }),
  inputChain: 'INPUT',
  dockerChain: 'DOCKER-USER',
});
export const IPTABLES_PATH = '/usr/sbin/iptables';
export const IP6TABLES_PATH = '/usr/sbin/ip6tables';
export const IPSET_PATH = '/usr/sbin/ipset';
/**
 * The packaged unit has `Restart=no` and no ordering against Docker: started before Docker on boot, the
 * bouncer fails on the missing DOCKER-USER chain and stays down. Ordering only (no `Wants=`) and retries.
 */
export const CROWDSEC_FIREWALL_BOUNCER_DROP_IN_PATH = '/etc/systemd/system/crowdsec-firewall-bouncer.service.d/yunpanel.conf';
export const FIREWALL_BOUNCER_DROP_IN = [
  '# Managed by YunPanel: start after Docker (DOCKER-USER chain) and retry a failed start.',
  '[Unit]',
  'After=docker.service',
  '',
  '[Service]',
  'Restart=on-failure',
  'RestartSec=5s',
  '',
].join('\n');

const DEFAULT_LISTEN_URI = '127.0.0.1:8080';
const BOUNCER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,63}$/;
const API_KEY_RE = /^[A-Za-z0-9+/=_.-]{16,512}$/;
const LISTEN_URI_RE = /^(\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9.-]{1,253}):([0-9]{1,5})$/;
const MANAGED_LOCAL_KEYS = new Set(['mode', 'api_key', 'api_url', 'iptables_chains']);
const CHAIN_NAME_RE = /^[A-Za-z0-9_-]{1,28}$/;
const GO_ZERO_TIME_PREFIX = '0001-01-01';
const BACKUP_MARKER = '.yunpanel-backup-';

export class CrowdsecProtectionError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'CrowdsecProtectionError';
    this.code = code;
  }
}

function execFileSafe(file, args, options = {}) {
  return execFileAsync(file, args, {
    encoding: 'utf8',
    timeout: 60_000,
    maxBuffer: 2 * 1024 * 1024,
    windowsHide: true,
    ...options,
  });
}

function stripComment(line) {
  const index = line.search(/(^|\s)#/);
  return index === -1 ? line : line.slice(0, index);
}

function unquote(value) {
  const trimmed = String(value ?? '').trim();
  if (trimmed.length >= 2 && ((trimmed.startsWith('"') && trimmed.endsWith('"'))
    || (trimmed.startsWith("'") && trimmed.endsWith("'")))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/** Reads `api.server.listen_uri` from CrowdSec's main config by indentation; no YAML library needed. */
export function readListenUriFromConfig(text) {
  const path = ['api', 'server', 'listen_uri'];
  const stack = [];
  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    const line = stripComment(rawLine).replace(/\s+$/, '');
    if (!line.trim() || line.trim().startsWith('-')) continue;
    const match = line.match(/^(\s*)([A-Za-z0-9_.-]+)\s*:(.*)$/);
    if (!match) continue;
    const indent = match[1].length;
    while (stack.length > 0 && stack[stack.length - 1].indent >= indent) stack.pop();
    stack.push({ indent, key: match[2] });
    const keys = stack.map((entry) => entry.key);
    if (keys.length === path.length && keys.every((key, index) => key === path[index])) {
      const value = unquote(match[3]);
      return value || null;
    }
  }
  return null;
}

export function listenUriToApiUrl(listenUri) {
  const value = typeof listenUri === 'string' && listenUri.trim() ? listenUri.trim() : DEFAULT_LISTEN_URI;
  const withoutScheme = value.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const match = withoutScheme.match(LISTEN_URI_RE);
  const port = match ? Number(match[2]) : 0;
  if (!match || !Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new CrowdsecProtectionError('crowdsec_api_address_invalid', 'CrowdSec yerel API adresi okunamadı');
  }
  let host = match[1];
  if (host === '0.0.0.0') host = '127.0.0.1';
  if (host === '[::]') host = '[::1]';
  return `http://${host}:${port}/`;
}

function normalizeApiUrl(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return null;
  return text.endsWith('/') ? text : `${text}/`;
}

function parseTopLevel(text) {
  const values = new Map();
  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    const match = rawLine.match(/^([A-Za-z0-9_.-]+)\s*:(.*)$/);
    if (!match) continue;
    values.set(match[1], unquote(stripComment(match[2])));
  }
  return values;
}

/** A block sequence may sit at the key's own indentation (`key:\n- a`); it still belongs to that key. */
const isColumnZeroSequenceItem = (line) => /^-(\s|$)/.test(line);

/**
 * Reads a top-level YAML list written as a block sequence (indented or not) or a flow sequence of plain
 * chain names. Returns null when the key is absent and false for a repeated key or any other form.
 */
function readTopLevelList(text, key) {
  const lines = String(text ?? '').split(/\r?\n/);
  let items = null;
  for (let index = 0; index < lines.length; index += 1) {
    const match = lines[index].match(/^([A-Za-z0-9_.-]+)\s*:(.*)$/);
    if (!match || match[1] !== key) continue;
    if (items !== null) return false;
    const inline = stripComment(match[2]).trim();
    if (inline) {
      const flow = inline.match(/^\[(.*)\]$/);
      if (!flow) return false;
      items = flow[1].trim() ? flow[1].split(',').map((item) => unquote(item)) : [];
      continue;
    }
    items = [];
    while (index + 1 < lines.length) {
      const line = stripComment(lines[index + 1]).replace(/\s+$/, '');
      if (line.trim()) {
        const item = line.match(/^\s*-\s+(.+)$/);
        if (!item || (!/^\s/.test(line) && !isColumnZeroSequenceItem(line))) break;
        items.push(unquote(item[1]));
      }
      index += 1;
    }
  }
  if (items === null) return null;
  return items.every((item) => CHAIN_NAME_RE.test(item)) ? items : false;
}

function renderLocalOverride(previousText, { apiKey, apiUrl, chains }) {
  const preserved = [];
  let skippingManagedBlock = false;
  for (const rawLine of String(previousText ?? '').split(/\r?\n/)) {
    const topLevel = rawLine.match(/^([A-Za-z0-9_.-]+)\s*:/);
    if (topLevel) skippingManagedBlock = MANAGED_LOCAL_KEYS.has(topLevel[1]);
    else if (rawLine.trim() && !/^\s/.test(rawLine) && !isColumnZeroSequenceItem(rawLine)) skippingManagedBlock = false;
    if (skippingManagedBlock) continue;
    preserved.push(rawLine);
  }
  while (preserved.length > 0 && !preserved[preserved.length - 1].trim()) preserved.pop();
  while (preserved.length > 0 && !preserved[0].trim()) preserved.shift();
  const managed = [`mode: ${FIREWALL_BOUNCER_LAYOUT.mode}`, `api_key: ${apiKey}`];
  if (apiUrl) managed.push(`api_url: ${apiUrl}`);
  // The `.local` override replaces the package's `iptables_chains: [INPUT]`, so the full list is written.
  managed.push('iptables_chains:', ...chains.map((chain) => `  - ${chain}`));
  return `${[...managed, ...preserved].join('\n')}\n`;
}

/** `ipset list -n` prints one set name per line. */
function parseIpsetNames(stdout) {
  return new Set(String(stdout ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean));
}

/** True when `iptables -S <chain>` lists exactly the bouncer's rule: drop sources found in the set. */
function chainHasBlocklistRule(stdout, chain, setName) {
  const expected = ['-A', chain, '-m', 'set', '--match-set', setName, 'src', '-j', 'DROP'].join(' ');
  return String(stdout ?? '').split(/\r?\n/).some((line) => line.trim().split(/\s+/).join(' ') === expected);
}

/**
 * Reads the kernel state the iptables backend manages. Never throws and never returns command output:
 * a failing command counts as a missing set or rule. `DOCKER-USER` exists only when Docker is installed.
 */
export async function inspectFirewallEnforcement({
  execFn = execFileSafe,
  iptablesPath = IPTABLES_PATH,
  ipsetPath = IPSET_PATH,
  env = { ...process.env, LC_ALL: 'C' },
} = {}) {
  const read = async (file, args) => {
    try {
      const { stdout } = await execFn(file, args, { env, timeout: 30_000 });
      return { ok: true, stdout: String(stdout ?? '') };
    } catch {
      return { ok: false, stdout: '' };
    }
  };
  const { ipsets, inputChain, dockerChain } = FIREWALL_BOUNCER_LAYOUT;
  const sets = await read(ipsetPath, ['list', '-n']);
  const names = parseIpsetNames(sets.stdout);
  const ipsetsPresent = sets.ok && names.has(ipsets.ipv4) && names.has(ipsets.ipv6);
  const input = await read(iptablesPath, ['-S', inputChain]);
  const docker = await read(iptablesPath, ['-S', dockerChain]);
  const chains = [];
  if (input.ok && chainHasBlocklistRule(input.stdout, inputChain, ipsets.ipv4)) chains.push(inputChain);
  if (docker.ok && chainHasBlocklistRule(docker.stdout, dockerChain, ipsets.ipv4)) chains.push(dockerChain);
  return Object.freeze({
    ipsetsPresent,
    dockerChainPresent: docker.ok,
    chains: Object.freeze(chains),
    enforcing: ipsetsPresent && chains.includes(inputChain),
  });
}

function sanitizeBouncerName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  return BOUNCER_NAME_RE.test(name) ? name : null;
}

/** Parses `cscli bouncers list -o json`; returns only non-secret fields. */
export function parseBouncerList(stdout) {
  const trimmed = String(stdout ?? '').trim();
  if (!trimmed || trimmed === 'null') return Object.freeze([]);
  let parsed;
  try { parsed = JSON.parse(trimmed); } catch { return null; }
  if (!Array.isArray(parsed)) return null;
  return Object.freeze(parsed
    .filter((entry) => entry && typeof entry === 'object' && typeof entry.name === 'string')
    .map((entry) => Object.freeze({
      name: entry.name,
      lastPull: typeof entry.last_pull === 'string' && entry.last_pull.trim() ? entry.last_pull.trim() : null,
      valid: entry.revoked === true ? false : entry.valid !== false,
      type: typeof entry.type === 'string' ? entry.type : null,
      version: typeof entry.version === 'string' ? entry.version : null,
    })));
}

/** A bouncer is pulling when its last pull timestamp is set and recent. */
export function bouncerPullState(entry, { now = Date.now(), maxAgeMs = DEFAULT_PULL_MAX_AGE_MS } = {}) {
  const lastPullAt = entry?.lastPull && !entry.lastPull.startsWith(GO_ZERO_TIME_PREFIX) ? entry.lastPull : null;
  if (!lastPullAt) return Object.freeze({ pulling: false, lastPullAt: null });
  const pulledAt = Date.parse(lastPullAt);
  if (!Number.isFinite(pulledAt)) return Object.freeze({ pulling: false, lastPullAt });
  return Object.freeze({ pulling: now - pulledAt <= maxAgeMs, lastPullAt });
}

export function createCrowdsecProtectionManager({
  cscliPath = '/usr/bin/cscli',
  systemctlPath = '/usr/bin/systemctl',
  configPath = CROWDSEC_CONFIG_PATH,
  bouncerConfigPath = CROWDSEC_FIREWALL_BOUNCER_CONFIG_PATH,
  scenariosDir = CROWDSEC_SCENARIOS_DIR,
  scenarioSourcePath = WORDPRESS_LOGIN_SCENARIO.sourcePath,
  execFn = execFileSafe,
  readFileFn = readFile,
  writeFileFn = writeFile,
  renameFn = rename,
  rmFn = rm,
  mkdirFn = mkdir,
  readdirFn = readdir,
  iptablesPath = IPTABLES_PATH,
  ip6tablesPath = IP6TABLES_PATH,
  ipsetPath = IPSET_PATH,
  bouncerUnitDropInPath = CROWDSEC_FIREWALL_BOUNCER_DROP_IN_PATH,
  nowFn = Date.now,
  sleepFn = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }),
  pullTimeoutMs = 60_000,
  pollIntervalMs = 2_000,
  pullMaxAgeMs = DEFAULT_PULL_MAX_AGE_MS,
  ruleCheckAttempts = 3,
} = {}) {
  const localPath = `${bouncerConfigPath}.local`;
  const idPath = `${bouncerConfigPath}.id`;
  const commandEnv = { ...process.env, LC_ALL: 'C' };

  async function readOptional(
    filePath,
    code = 'crowdsec_bouncer_config_unreadable',
    message = 'Ağ engelleyicisi yapılandırması okunamadı',
  ) {
    try {
      return await readFileFn(filePath, 'utf8');
    } catch (error) {
      if (error?.code === 'ENOENT') return null;
      throw new CrowdsecProtectionError(code, message);
    }
  }

  async function atomicWrite(targetPath, content, {
    mode = 0o600,
    code = 'crowdsec_bouncer_config_write_failed',
    message = 'Ağ engelleyicisi yapılandırması yazılamadı',
  } = {}) {
    const tmpPath = `${targetPath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
    try {
      await writeFileFn(tmpPath, content, { encoding: 'utf8', mode });
      await renameFn(tmpPath, targetPath);
    } catch {
      await rmFn(tmpPath, { force: true }).catch(() => {});
      throw new CrowdsecProtectionError(code, message);
    }
  }

  /** Writes the target atomically after saving the previous content; returns the new backup path, if any. */
  async function backupAndWrite(targetPath, previousContent, nextContent) {
    let backupPath = null;
    if (previousContent !== null) {
      const stamp = new Date(nowFn()).toISOString().replace(/[:.]/g, '-');
      backupPath = `${targetPath}${BACKUP_MARKER}${stamp}`;
      await atomicWrite(backupPath, previousContent);
    }
    await atomicWrite(targetPath, nextContent);
    return backupPath;
  }

  /** Backups of `.local` hold an earlier API key: only the newest backup of each file is kept. */
  async function pruneOlderBackups(keptBackupPaths) {
    for (const keptPath of keptBackupPaths) {
      const dir = path.dirname(keptPath);
      const keptName = path.basename(keptPath);
      const prefix = keptName.slice(0, keptName.indexOf(BACKUP_MARKER) + BACKUP_MARKER.length);
      try {
        const names = await readdirFn(dir);
        for (const name of names) {
          if (name !== keptName && name.startsWith(prefix)) await rmFn(path.join(dir, name), { force: true });
        }
      } catch {
        throw new CrowdsecProtectionError('crowdsec_bouncer_backup_cleanup_failed', 'Eski engelleyici yapılandırma yedekleri silinemedi');
      }
    }
  }

  async function deleteRegistrationQuietly(name) {
    await execFn(cscliPath, ['bouncers', 'delete', name], { env: commandEnv, timeout: 30_000 }).catch(() => {});
  }

  /**
   * Writes `.local` / `.id` when they changed. A registration made in this run is removed again when the
   * write fails, so no key exists only in CrowdSec. Older backups are pruned after a successful write.
   */
  async function writeBouncerFiles({ name, localText, idText, apiKey, apiUrl, chains, localChanged, registeredNow }) {
    const idChanged = idText === null || idText.trim() !== name;
    const backups = [];
    try {
      if (localChanged) backups.push(await backupAndWrite(localPath, localText, renderLocalOverride(localText, { apiKey, apiUrl, chains })));
      if (idChanged) backups.push(await backupAndWrite(idPath, idText, `${name}\n`));
    } catch (error) {
      if (registeredNow) await deleteRegistrationQuietly(name);
      throw error;
    }
    await pruneOlderBackups(backups.filter(Boolean));
    return idChanged;
  }

  /** Copies the packaged scenario into CrowdSec's local scenarios; reloads CrowdSec only when it changed. */
  async function ensureScenario() {
    const content = await readOptional(scenarioSourcePath, 'crowdsec_scenario_source_unreadable', 'YunPanel CrowdSec senaryosu okunamadı');
    if (content === null) throw new CrowdsecProtectionError('crowdsec_scenario_source_missing', 'YunPanel CrowdSec senaryosu bulunamadı');
    const targetPath = path.join(scenariosDir, WORDPRESS_LOGIN_SCENARIO.fileName);
    const current = await readOptional(targetPath, 'crowdsec_scenario_unreadable', 'CrowdSec senaryosu okunamadı');
    const scenario = { name: WORDPRESS_LOGIN_SCENARIO.name, path: targetPath };
    if (current === content) return Object.freeze({ ...scenario, changed: false });
    const writeError = { mode: 0o644, code: 'crowdsec_scenario_write_failed', message: 'CrowdSec senaryosu yazılamadı' };
    try {
      await mkdirFn(scenariosDir, { recursive: true, mode: 0o755 });
    } catch {
      throw new CrowdsecProtectionError(writeError.code, writeError.message);
    }
    await atomicWrite(targetPath, content, writeError);
    try {
      await systemctl(['reload', CROWDSEC_UNIT], 'crowdsec_scenario_reload_failed', 'CrowdSec senaryoları yeniden yüklenemedi');
    } catch (error) {
      // The unit's config test also runs before every start: a file it rejected must not stay on disk,
      // and restoring the previous state makes the next run write and reload again.
      await restoreScenario(targetPath, current);
      throw error;
    }
    return Object.freeze({ ...scenario, changed: true });
  }

  async function restoreScenario(targetPath, previousContent) {
    const restoreError = { mode: 0o644, code: 'crowdsec_scenario_restore_failed', message: 'CrowdSec senaryosu eski haline getirilemedi' };
    if (previousContent !== null) {
      await atomicWrite(targetPath, previousContent, restoreError);
      return;
    }
    try {
      await rmFn(targetPath, { force: true });
    } catch {
      throw new CrowdsecProtectionError(restoreError.code, restoreError.message);
    }
  }

  async function listBouncers() {
    let stdout;
    try {
      ({ stdout } = await execFn(cscliPath, ['bouncers', 'list', '-o', 'json'], { env: commandEnv, timeout: 30_000 }));
    } catch {
      throw new CrowdsecProtectionError('crowdsec_bouncer_list_failed', 'CrowdSec engelleyici listesi okunamadı');
    }
    const bouncers = parseBouncerList(stdout);
    if (!bouncers) throw new CrowdsecProtectionError('crowdsec_bouncer_list_invalid', 'CrowdSec engelleyici listesi çözümlenemedi');
    return bouncers;
  }

  async function registerBouncer(name, alreadyListed) {
    if (alreadyListed) {
      try {
        await execFn(cscliPath, ['bouncers', 'delete', name], { env: commandEnv, timeout: 30_000 });
      } catch {
        throw new CrowdsecProtectionError('crowdsec_bouncer_delete_failed', 'Geçersiz engelleyici kaydı kaldırılamadı');
      }
    }
    let stdout;
    try {
      ({ stdout } = await execFn(cscliPath, ['bouncers', 'add', name, '-o', 'raw'], { env: commandEnv, timeout: 30_000 }));
    } catch {
      throw new CrowdsecProtectionError('crowdsec_bouncer_register_failed', 'Ağ engelleyicisi CrowdSec\'e kaydedilemedi');
    }
    const apiKey = String(stdout ?? '').trim();
    if (!API_KEY_RE.test(apiKey)) {
      await deleteRegistrationQuietly(name);
      throw new CrowdsecProtectionError('crowdsec_bouncer_key_invalid', 'CrowdSec geçerli bir engelleyici anahtarı vermedi');
    }
    return apiKey;
  }

  async function systemctl(args, code, message) {
    try {
      await execFn(systemctlPath, args, { env: commandEnv, timeout: 120_000 });
    } catch {
      throw new CrowdsecProtectionError(code, message);
    }
  }

  async function waitForPull(name) {
    const deadline = nowFn() + pullTimeoutMs;
    for (;;) {
      let entry = null;
      try {
        entry = (await listBouncers()).find((candidate) => candidate.name === name) ?? null;
      } catch {
        entry = null;
      }
      const state = bouncerPullState(entry, { now: nowFn(), maxAgeMs: pullMaxAgeMs });
      if (entry?.valid === true && state.pulling) return state;
      if (nowFn() >= deadline) {
        throw new CrowdsecProtectionError('crowdsec_bouncer_not_pulling', 'Ağ engelleyicisi CrowdSec kararlarını çekmiyor');
      }
      await sleepFn(pollIntervalMs);
    }
  }

  /**
   * INPUT always; DOCKER-USER only when both `iptables -S DOCKER-USER` and `ip6tables -S DOCKER-USER`
   * succeed. The bouncer applies the chain list to both families and cannot start when the IPv6 chain is
   * missing (Docker with IPv6 off).
   */
  async function desiredChains() {
    const { inputChain, dockerChain } = FIREWALL_BOUNCER_LAYOUT;
    try {
      await execFn(iptablesPath, ['-S', dockerChain], { env: commandEnv, timeout: 30_000 });
      await execFn(ip6tablesPath, ['-S', dockerChain], { env: commandEnv, timeout: 30_000 });
      return Object.freeze([inputChain, dockerChain]);
    } catch {
      return Object.freeze([inputChain]);
    }
  }

  /** Installs the unit drop-in; writes and reloads systemd only when its content differs. */
  async function ensureUnitDropIn() {
    const current = await readOptional(bouncerUnitDropInPath);
    if (current === FIREWALL_BOUNCER_DROP_IN) return false;
    const writeError = { mode: 0o644, code: 'crowdsec_bouncer_config_write_failed', message: 'Ağ engelleyicisi hizmet ayarı yazılamadı' };
    try {
      await mkdirFn(path.dirname(bouncerUnitDropInPath), { recursive: true, mode: 0o755 });
    } catch {
      throw new CrowdsecProtectionError(writeError.code, writeError.message);
    }
    await atomicWrite(bouncerUnitDropInPath, FIREWALL_BOUNCER_DROP_IN, writeError);
    await systemctl(['daemon-reload'], 'crowdsec_bouncer_enable_failed', 'Ağ engelleyicisi hizmet ayarı yüklenemedi');
    return true;
  }

  /** A bouncer that pulls but did not create its sets and DROP rules blocks nothing. Bounded re-checks. */
  async function waitForEnforcement(chains) {
    for (let attempt = 1; ; attempt += 1) {
      const state = await inspectFirewallEnforcement({ execFn, iptablesPath, ipsetPath, env: commandEnv });
      if (state.ipsetsPresent && chains.every((chain) => state.chains.includes(chain))) return state;
      if (attempt >= ruleCheckAttempts) {
        throw new CrowdsecProtectionError('crowdsec_bouncer_rules_missing', 'Ağ engelleyicisinin güvenlik duvarı kuralları bulunamadı');
      }
      await sleepFn(pollIntervalMs);
    }
  }

  async function readExpectedApiUrl() {
    const configText = await readOptional(configPath);
    if (configText === null) throw new CrowdsecProtectionError('crowdsec_config_missing', 'CrowdSec yapılandırması bulunamadı');
    return listenUriToApiUrl(readListenUriFromConfig(configText));
  }

  /**
   * Verifies the firewall bouncer registration the Ubuntu package created (`.local` + `.id`) and repairs it
   * only when the key, mode or registration is missing. A registration that looks valid but never pulls
   * (the key in `.local` belongs to another registration) is registered again once under the same name.
   * Also installs the packaged WordPress login scenario. The bouncer runs in iptables mode with the chain
   * list written in full to `.local`; it is ready only when it pulls and its ipsets and DROP rules exist.
   * Its systemd drop-in (after Docker, restart on failure) is installed before the bouncer is started.
   * Never returns or reports the API key.
   */
  async function ensureFirewallBouncer() {
    const apiUrl = await readExpectedApiUrl();
    const scenario = await ensureScenario();
    // Before any (re)start in this run, so the bouncer is started with the ordering and restart policy.
    const unitChanged = await ensureUnitDropIn();
    const desiredApiUrl = apiUrl === DEFAULT_LOCAL_API_URL ? null : apiUrl;
    const localText = await readOptional(localPath);
    const idText = await readOptional(idPath);
    const local = parseTopLevel(localText);
    const storedName = sanitizeBouncerName(idText);
    const name = storedName ?? DEFAULT_FIREWALL_BOUNCER_NAME;
    const bouncers = await listBouncers();
    const listedEntry = bouncers.find((entry) => entry.name === name) ?? null;
    const listed = Boolean(listedEntry);
    // A revoked entry is not a valid registration; it must be deleted before the name can be added again.
    const registeredValid = listed && listedEntry.valid === true;
    const storedKey = local.get('api_key') ?? '';
    const keyPresent = API_KEY_RE.test(storedKey);
    const chains = await desiredChains();
    const storedChains = readTopLevelList(localText, 'iptables_chains');
    const chainsValid = Array.isArray(storedChains)
      && storedChains.length === chains.length && storedChains.every((chain, index) => chain === chains[index]);

    const needsRegistration = !storedName || !registeredValid || !keyPresent;
    const modeValid = local.get('mode') === FIREWALL_BOUNCER_LAYOUT.mode;
    const apiUrlValid = normalizeApiUrl(local.get('api_url')) === desiredApiUrl;

    let apiKey = keyPresent ? storedKey : null;
    if (needsRegistration) apiKey = await registerBouncer(name, listed);

    const localChanged = needsRegistration || !modeValid || !apiUrlValid || !chainsValid;
    const idChanged = await writeBouncerFiles({
      name, localText, idText, apiKey, apiUrl: desiredApiUrl, chains, localChanged, registeredNow: needsRegistration,
    });
    apiKey = null;

    await systemctl(['enable', '--now', CROWDSEC_FIREWALL_BOUNCER_UNIT], 'crowdsec_bouncer_enable_failed', 'Ağ engelleyicisi başlatılamadı');
    if (localChanged) await restartBouncer();
    let pull;
    let reregistered = false;
    try {
      pull = await waitForPull(name);
    } catch (error) {
      // A registration made in this run is not retried; neither are other failures.
      if (needsRegistration || error?.code !== 'crowdsec_bouncer_not_pulling') throw error;
      await reregisterAfterPullTimeout(name, desiredApiUrl, chains);
      reregistered = true;
      pull = await waitForPull(name);
    }
    const enforcement = await waitForEnforcement(chains);
    const sideEffects = needsRegistration || reregistered || localChanged || idChanged || scenario.changed || unitChanged;
    return Object.freeze({
      applied: true,
      ready: true,
      changed: sideEffects,
      sideEffects,
      registered: needsRegistration || reregistered,
      reregisteredAfterPullTimeout: reregistered,
      bouncerName: name,
      apiUrl,
      mode: FIREWALL_BOUNCER_LAYOUT.mode,
      ipsets: FIREWALL_BOUNCER_LAYOUT.ipsets,
      chains,
      coversForwardedTraffic: enforcement.chains.includes(FIREWALL_BOUNCER_LAYOUT.dockerChain),
      pulling: pull.pulling,
      lastPullAt: pull.lastPullAt,
      scenario,
    });
  }

  async function restartBouncer() {
    await systemctl(['restart', CROWDSEC_FIREWALL_BOUNCER_UNIT], 'crowdsec_bouncer_restart_failed', 'Ağ engelleyicisi yeniden başlatılamadı');
  }

  /** One repair for a registration that looked valid but did not pull within the wait: new key, same name. */
  async function reregisterAfterPullTimeout(name, desiredApiUrl, chains) {
    const localText = await readOptional(localPath);
    const idText = await readOptional(idPath);
    const listed = (await listBouncers()).some((entry) => entry.name === name);
    let apiKey = await registerBouncer(name, listed);
    await writeBouncerFiles({
      name, localText, idText, apiKey, apiUrl: desiredApiUrl, chains, localChanged: true, registeredNow: true,
    });
    apiKey = null;
    await restartBouncer();
  }

  return Object.freeze({ ensureFirewallBouncer, ensureScenario });
}

export const crowdsecProtectionInternals = Object.freeze({
  parseTopLevel,
  readTopLevelList,
  renderLocalOverride,
  parseIpsetNames,
  chainHasBlocklistRule,
  sanitizeBouncerName,
  API_KEY_RE,
});
