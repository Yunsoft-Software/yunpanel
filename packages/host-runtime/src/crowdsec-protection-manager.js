import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const CROWDSEC_CONFIG_PATH = '/etc/crowdsec/config.yaml';
export const CROWDSEC_FIREWALL_BOUNCER_CONFIG_PATH = '/etc/crowdsec/bouncers/crowdsec-firewall-bouncer.yaml';
export const CROWDSEC_FIREWALL_BOUNCER_UNIT = 'crowdsec-firewall-bouncer.service';
export const DEFAULT_FIREWALL_BOUNCER_NAME = 'yunpanel-firewall';
export const DEFAULT_LOCAL_API_URL = 'http://127.0.0.1:8080/';
export const DEFAULT_PULL_MAX_AGE_MS = 10 * 60 * 1000;
/** Package defaults of crowdsec-firewall-bouncer 0.0.25 (Ubuntu 24.04): own tables, input hook only. */
export const FIREWALL_BOUNCER_LAYOUT = Object.freeze({
  mode: 'nftables',
  tables: Object.freeze({ ipv4: 'crowdsec', ipv6: 'crowdsec6' }),
  hooks: Object.freeze(['input']),
  coversForwardedTraffic: false,
});

const DEFAULT_LISTEN_URI = '127.0.0.1:8080';
const BOUNCER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,63}$/;
const API_KEY_RE = /^[A-Za-z0-9+/=_.-]{16,512}$/;
const LISTEN_URI_RE = /^(\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9.-]{1,253}):([0-9]{1,5})$/;
const MANAGED_LOCAL_KEYS = new Set(['mode', 'api_key', 'api_url']);
const GO_ZERO_TIME_PREFIX = '0001-01-01';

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

function renderLocalOverride(previousText, { apiKey, apiUrl }) {
  const preserved = [];
  let skippingManagedBlock = false;
  for (const rawLine of String(previousText ?? '').split(/\r?\n/)) {
    const topLevel = rawLine.match(/^([A-Za-z0-9_.-]+)\s*:/);
    if (topLevel) skippingManagedBlock = MANAGED_LOCAL_KEYS.has(topLevel[1]);
    else if (rawLine.trim() && !/^\s/.test(rawLine)) skippingManagedBlock = false;
    if (skippingManagedBlock) continue;
    preserved.push(rawLine);
  }
  while (preserved.length > 0 && !preserved[preserved.length - 1].trim()) preserved.pop();
  while (preserved.length > 0 && !preserved[0].trim()) preserved.shift();
  const managed = [`mode: ${FIREWALL_BOUNCER_LAYOUT.mode}`, `api_key: ${apiKey}`];
  if (apiUrl) managed.push(`api_url: ${apiUrl}`);
  return `${[...managed, ...preserved].join('\n')}\n`;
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
  execFn = execFileSafe,
  readFileFn = readFile,
  writeFileFn = writeFile,
  renameFn = rename,
  rmFn = rm,
  nowFn = Date.now,
  sleepFn = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }),
  pullTimeoutMs = 60_000,
  pollIntervalMs = 2_000,
  pullMaxAgeMs = DEFAULT_PULL_MAX_AGE_MS,
} = {}) {
  const localPath = `${bouncerConfigPath}.local`;
  const idPath = `${bouncerConfigPath}.id`;
  const commandEnv = { ...process.env, LC_ALL: 'C' };

  async function readOptional(filePath) {
    try {
      return await readFileFn(filePath, 'utf8');
    } catch (error) {
      if (error?.code === 'ENOENT') return null;
      throw new CrowdsecProtectionError('crowdsec_bouncer_config_unreadable', 'Ağ engelleyicisi yapılandırması okunamadı');
    }
  }

  async function atomicWrite(targetPath, content) {
    const tmpPath = `${targetPath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
    try {
      await writeFileFn(tmpPath, content, { encoding: 'utf8', mode: 0o600 });
      await renameFn(tmpPath, targetPath);
    } catch {
      await rmFn(tmpPath, { force: true }).catch(() => {});
      throw new CrowdsecProtectionError('crowdsec_bouncer_config_write_failed', 'Ağ engelleyicisi yapılandırması yazılamadı');
    }
  }

  async function backupAndWrite(targetPath, previousContent, nextContent) {
    if (previousContent !== null) {
      const stamp = new Date(nowFn()).toISOString().replace(/[:.]/g, '-');
      await atomicWrite(`${targetPath}.yunpanel-backup-${stamp}`, previousContent);
    }
    await atomicWrite(targetPath, nextContent);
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
      await execFn(cscliPath, ['bouncers', 'delete', name], { env: commandEnv, timeout: 30_000 }).catch(() => {});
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

  async function readExpectedApiUrl() {
    const configText = await readOptional(configPath);
    if (configText === null) throw new CrowdsecProtectionError('crowdsec_config_missing', 'CrowdSec yapılandırması bulunamadı');
    return listenUriToApiUrl(readListenUriFromConfig(configText));
  }

  /**
   * Verifies the firewall bouncer registration the Ubuntu package created (`.local` + `.id`) and repairs it
   * only when the key, mode or registration is missing. Never returns or reports the API key.
   */
  async function ensureFirewallBouncer() {
    const apiUrl = await readExpectedApiUrl();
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

    const needsRegistration = !storedName || !registeredValid || !keyPresent;
    const modeValid = local.get('mode') === FIREWALL_BOUNCER_LAYOUT.mode;
    const apiUrlValid = normalizeApiUrl(local.get('api_url')) === desiredApiUrl;

    let apiKey = keyPresent ? storedKey : null;
    if (needsRegistration) apiKey = await registerBouncer(name, listed);

    const localChanged = needsRegistration || !modeValid || !apiUrlValid;
    try {
      if (localChanged) await backupAndWrite(localPath, localText, renderLocalOverride(localText, { apiKey, apiUrl: desiredApiUrl }));
      if (idText === null || idText.trim() !== name) await backupAndWrite(idPath, idText, `${name}\n`);
    } catch (error) {
      if (needsRegistration) {
        await execFn(cscliPath, ['bouncers', 'delete', name], { env: commandEnv, timeout: 30_000 }).catch(() => {});
      }
      throw error;
    }
    apiKey = null;
    const idChanged = idText === null || idText.trim() !== name;

    await systemctl(['enable', '--now', CROWDSEC_FIREWALL_BOUNCER_UNIT], 'crowdsec_bouncer_enable_failed', 'Ağ engelleyicisi başlatılamadı');
    if (localChanged) {
      await systemctl(['restart', CROWDSEC_FIREWALL_BOUNCER_UNIT], 'crowdsec_bouncer_restart_failed', 'Ağ engelleyicisi yeniden başlatılamadı');
    }
    const pull = await waitForPull(name);
    const sideEffects = needsRegistration || localChanged || idChanged;
    return Object.freeze({
      applied: true,
      ready: true,
      changed: sideEffects,
      sideEffects,
      registered: needsRegistration,
      bouncerName: name,
      apiUrl,
      mode: FIREWALL_BOUNCER_LAYOUT.mode,
      tables: FIREWALL_BOUNCER_LAYOUT.tables,
      hooks: FIREWALL_BOUNCER_LAYOUT.hooks,
      coversForwardedTraffic: FIREWALL_BOUNCER_LAYOUT.coversForwardedTraffic,
      pulling: pull.pulling,
      lastPullAt: pull.lastPullAt,
    });
  }

  return Object.freeze({ ensureFirewallBouncer });
}

export const crowdsecProtectionInternals = Object.freeze({
  parseTopLevel,
  renderLocalOverride,
  sanitizeBouncerName,
  API_KEY_RE,
});
