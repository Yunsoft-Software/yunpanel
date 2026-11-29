import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { databaseManager } from './database-manager.js';
import {
  normalizeLinuxPlatform,
  resolveDistroPackageName,
  resolveDistroUnitName,
  resolvePackageManagerCommands,
} from './os-platform.js';
import { parseSystemdProperties } from './systemd-inspector.js';

const execFileAsync = promisify(execFile);
const DPKG_QUERY = '/usr/bin/dpkg-query';
const APT_GET = '/usr/bin/apt-get';
const ADDUSER = '/usr/sbin/adduser';
const SYSTEMCTL = '/usr/bin/systemctl';
const SERVICE_ACTIONS = new Set(['start', 'stop', 'restart']);
const CONFIGURATION_STATES = Object.freeze({
  NOT_CHECKED: 'not_checked',
  NOT_APPLICABLE: 'not_applicable',
  VALID: 'valid',
  INVALID: 'invalid',
});

function service(definition) {
  return Object.freeze({
    ...definition,
    packages: Object.freeze([...definition.packages]),
    units: Object.freeze([...definition.units]),
    configurationChecks: Object.freeze((definition.configurationChecks ?? []).map((check) => Object.freeze({
      file: check.file,
      args: Object.freeze([...check.args]),
    }))),
    conflicts: Object.freeze([...(definition.conflicts ?? [])]),
    supplementaryGroups: Object.freeze((definition.supplementaryGroups ?? []).map((membership) => Object.freeze({
      user: membership.user,
      group: membership.group,
    }))),
  });
}

const SERVICE_CATALOG = Object.freeze([
  service({ id: 'nginx', label: 'Nginx', category: 'web', packages: ['nginx'], units: ['nginx.service'] }),
  service({ id: 'mariadb', label: 'MariaDB', category: 'database', packages: ['mariadb-server'], units: ['mariadb.service'], conflicts: ['mysql'] }),
  service({ id: 'mysql', label: 'MySQL', category: 'database', packages: ['mysql-server'], units: ['mysql.service'], conflicts: ['mariadb'] }),
  service({ id: 'docker', label: 'Docker', category: 'containers', packages: ['docker.io', 'docker-compose-v2'], units: ['docker.service'] }),
  service({ id: 'cron', label: 'Cron', category: 'scheduler', packages: ['cron'], units: ['cron.service'] }),
  service({
    id: 'postfix',
    label: 'Postfix',
    category: 'mail',
    packages: ['postfix', 'postfix-sqlite', 'sqlite3'],
    units: ['postfix.service'],
    supplementaryGroups: [{ user: 'postfix', group: 'yunpanel-mailauth' }],
    configurationChecks: [{ file: '/usr/sbin/postfix', args: ['check'] }],
  }),
  service({
    id: 'dovecot',
    label: 'Dovecot',
    category: 'mail',
    packages: ['dovecot-imapd', 'dovecot-lmtpd', 'dovecot-sieve', 'dovecot-sqlite', 'sqlite3'],
    units: ['dovecot.service'],
    supplementaryGroups: [{ user: 'dovecot', group: 'yunpanel-mailauth' }],
    configurationChecks: [{ file: '/usr/bin/doveconf', args: ['-n'] }],
  }),
  service({
    id: 'rspamd', label: 'Rspamd', category: 'mail', packages: ['rspamd'], units: ['rspamd.service'],
    configurationChecks: [{ file: '/usr/bin/rspamadm', args: ['configtest'] }],
  }),
  service({
    id: 'roundcube',
    label: 'Roundcube',
    category: 'mail',
    packages: ['roundcube-core', 'roundcube-sqlite3', 'php-fpm'],
    units: [],
    configurationChecks: [
      { file: '/usr/bin/test', args: ['-f', '/var/lib/roundcube/public_html/index.php'] },
      { file: '/usr/bin/test', args: ['-f', '/usr/share/roundcube/SQL/sqlite.initial.sql'] },
      { file: '/usr/bin/test', args: ['-f', '/etc/roundcube/config.inc.php'] },
      { file: '/usr/bin/php', args: ['-l', '/etc/roundcube/config.inc.php'] },
    ],
  }),
  service({
    id: 'phpmyadmin',
    label: 'phpMyAdmin',
    category: 'database_tool',
    packages: ['phpmyadmin', 'php-fpm', 'php-mysql'],
    units: [],
    configurationChecks: [
      { file: '/usr/bin/test', args: ['-f', '/usr/share/phpmyadmin/index.php'] },
      { file: '/usr/bin/test', args: ['-f', '/etc/phpmyadmin/config.inc.php'] },
      { file: '/usr/bin/php', args: ['-l', '/etc/phpmyadmin/config.inc.php'] },
    ],
  }),
  service({
    id: 'elfinder',
    label: 'elFinder',
    category: 'file_tool',
    packages: ['php-fpm', 'php-mbstring', 'php-zip', 'libjs-jquery', 'libjs-jquery-ui'],
    units: [],
    configurationChecks: [
      { file: '/usr/bin/test', args: ['-f', '/usr/share/yunpanel/elfinder/VERSION'] },
      { file: '/usr/bin/test', args: ['-f', '/usr/share/yunpanel/elfinder/index.html'] },
      { file: '/usr/bin/test', args: ['-f', '/usr/share/yunpanel/elfinder/yunpanel-client.js'] },
      { file: '/usr/bin/test', args: ['-f', '/usr/share/yunpanel/elfinder/vendor/elfinder/js/elfinder.min.js'] },
      { file: '/usr/bin/test', args: ['-f', '/usr/share/yunpanel/elfinder/vendor/elfinder/css/elfinder.min.css'] },
      { file: '/usr/bin/test', args: ['-f', '/usr/share/yunpanel/elfinder/vendor/elfinder/img/toolbar.png'] },
      { file: '/usr/bin/test', args: ['-f', '/usr/share/yunpanel/elfinder/vendor/elfinder/php/autoload.php'] },
      { file: '/usr/bin/test', args: ['-f', '/usr/share/yunpanel/elfinder/connector.php'] },
      { file: '/usr/bin/test', args: ['-f', '/usr/share/javascript/jquery/jquery.min.js'] },
      { file: '/usr/bin/test', args: ['-f', '/usr/share/javascript/jquery-ui/jquery-ui.min.js'] },
      { file: '/usr/bin/test', args: ['-f', '/usr/share/javascript/jquery-ui/themes/base/jquery-ui.min.css'] },
      { file: '/usr/bin/php', args: ['-l', '/usr/share/yunpanel/elfinder/connector.php'] },
      {
        file: '/usr/bin/php',
        args: ['-r', 'exit(function_exists("posix_geteuid") && function_exists("posix_getpwuid") && function_exists("mb_strlen") && class_exists("ZipArchive") ? 0 : 1);'],
      },
    ],
  }),
  service({
    id: 'restic', label: 'restic', category: 'backup_tool', packages: ['restic'], units: [],
    configurationChecks: [{ file: '/usr/bin/restic', args: ['version'] }],
  }),
  service({
    id: 'rclone', label: 'rclone', category: 'backup_tool', packages: ['rclone'], units: [],
    configurationChecks: [{ file: '/usr/bin/rclone', args: ['version'] }],
  }),
  service({
    id: 'postsrsd', label: 'PostSRSd', category: 'mail', packages: ['postsrsd'], units: ['postsrsd.service'],
  }),
  service({
    id: 'redis', label: 'Redis', category: 'cache', packages: ['redis-server'], units: ['redis-server.service'],
  }),
  service({
    id: 'memcached', label: 'Memcached', category: 'cache', packages: ['memcached'], units: ['memcached.service'],
  }),
  service({
    id: 'netdata',
    label: 'Netdata',
    category: 'monitoring',
    packages: ['netdata'],
    units: ['netdata.service'],
    configurationChecks: [
      { file: '/usr/sbin/netdata', args: ['-v'] },
      { file: '/usr/bin/test', args: ['-f', '/etc/netdata/netdata.conf'] },
    ],
  }),
  service({
    id: 'goaccess',
    label: 'GoAccess',
    category: 'monitoring',
    packages: ['goaccess'],
    units: [],
    configurationChecks: [
      { file: '/usr/bin/goaccess', args: ['--version'] },
    ],
  }),
  service({
    id: 'crowdsec',
    label: 'CrowdSec saldırı koruması',
    category: 'security',
    packages: ['crowdsec', 'crowdsec-firewall-bouncer', 'ipset'],
    units: ['crowdsec.service', 'crowdsec-firewall-bouncer.service'],
    configurationChecks: [{ file: '/usr/bin/cscli', args: ['version'] }],
  }),
]);
const CROWDSEC_BOUNCER_UNIT = 'crowdsec-firewall-bouncer.service';
const FAIL2BAN_UNIT = 'fail2ban.service';
const SERVICE_BY_ID = new Map(SERVICE_CATALOG.map((entry) => [entry.id, entry]));

export class ManagedServiceError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ManagedServiceError';
    this.code = code;
  }
}

function parsePackageStatus(packageName, output) {
  const [status = '', version = ''] = String(output ?? '').trim().split('\t');
  const installed = status === 'install ok installed';
  return { packageName, installed, version: installed && version ? version : null };
}

function requireService(serviceId) {
  const definition = SERVICE_BY_ID.get(serviceId);
  if (!definition) throw new ManagedServiceError('unsupported_managed_service', 'Managed service is not supported');
  return definition;
}

function requireAction(action) {
  if (!SERVICE_ACTIONS.has(action)) {
    throw new ManagedServiceError('unsupported_managed_service_action', 'Managed service action is not supported');
  }
  return action;
}

export function createManagedServiceManager({
  run = (file, args, options = {}) => execFileAsync(file, args, {
    encoding: 'utf8',
    timeout: 10 * 60 * 1000,
    maxBuffer: 2 * 1024 * 1024,
    windowsHide: true,
    ...options,
  }),
  databaseSecurityInspector = null,
  configurePhpMyAdmin = null,
  configureCrowdsec = null,
  platform = null,
} = {}) {
  if (databaseSecurityInspector !== null && typeof databaseSecurityInspector !== 'function') {
    throw new ManagedServiceError('managed_service_dependencies_invalid', 'Database security inspector is invalid');
  }
  const normalizedPlatform = platform
    ? (typeof platform.family === 'string' ? platform : normalizeLinuxPlatform(platform))
    : { family: 'debian' };
  const pkgCommands = resolvePackageManagerCommands({ family: normalizedPlatform.family });
  let activeMutation = null;

  function resolveServiceDefinition(serviceId) {
    const base = requireService(serviceId);
    if (normalizedPlatform.family !== 'rhel') {
      return base;
    }
    const packages = [...new Set(base.packages.map((pkg) => resolveDistroPackageName(pkg, normalizedPlatform)))];
    const units = [...new Set(base.units.map((unit) => resolveDistroUnitName(unit, normalizedPlatform)))];
    return Object.freeze({
      ...base,
      packages: Object.freeze(packages),
      units: Object.freeze(units),
    });
  }

  async function inspectPackage(packageName) {
    try {
      const { stdout } = await run(pkgCommands.queryBinary, pkgCommands.buildQueryArgs(packageName), {
        env: { ...process.env, LC_ALL: 'C' },
      });
      return parsePackageStatus(packageName, stdout);
    } catch {
      return { packageName, installed: false, version: null };
    }
  }

  async function inspectUnit(unit) {
    const args = ['show', unit, '--property=LoadState', '--property=ActiveState', '--property=SubState', '--property=UnitFileState', '--no-pager'];
    try {
      const { stdout } = await run(SYSTEMCTL, args, { timeout: 5000, maxBuffer: 128 * 1024 });
      return { unit, ...parseSystemdProperties(stdout), inspectionError: false };
    } catch (error) {
      const parsed = typeof error?.stdout === 'string' ? parseSystemdProperties(error.stdout) : null;
      return {
        unit,
        loadState: parsed?.loadState ?? 'unknown',
        activeState: parsed?.activeState ?? 'unknown',
        subState: parsed?.subState ?? 'unknown',
        unitFileState: parsed?.unitFileState ?? 'unknown',
        inspectionError: true,
      };
    }
  }

  async function inspectConfiguration(definition, installed) {
    if (!installed) return CONFIGURATION_STATES.NOT_CHECKED;
    if (definition.configurationChecks.length === 0) return CONFIGURATION_STATES.NOT_APPLICABLE;
    try {
      for (const check of definition.configurationChecks) {
        await run(check.file, check.args, {
          timeout: 30_000,
          maxBuffer: 128 * 1024,
          env: { ...process.env, LC_ALL: 'C' },
        });
      }
      return CONFIGURATION_STATES.VALID;
    } catch {
      return CONFIGURATION_STATES.INVALID;
    }
  }

  function healthFor({ installed, active, units, configuration }) {
    if (!installed) return { status: 'not_installed', configuration };
    if (units.some((entry) => entry.inspectionError)) return { status: 'unknown', configuration };
    if (configuration === CONFIGURATION_STATES.INVALID) return { status: 'configuration_invalid', configuration };
    if (units.length === 0) return { status: 'installed', configuration };
    if (units.length > 0 && !active) return { status: 'inactive', configuration };
    return { status: 'ready', configuration };
  }

  async function inspectOne(serviceId) {
    const definition = resolveServiceDefinition(serviceId);
    const [packages, units] = await Promise.all([
      Promise.all(definition.packages.map(inspectPackage)),
      Promise.all(definition.units.map(inspectUnit)),
    ]);
    const installed = packages.every((entry) => entry.installed);
    const active = units.length > 0 && units.every((entry) => entry.activeState === 'active');
    const configuration = await inspectConfiguration(definition, installed);
    return {
      id: definition.id,
      label: definition.label,
      category: definition.category,
      installed,
      active,
      packages,
      units,
      health: healthFor({ installed, active, units, configuration }),
    };
  }

  async function inspect(serviceId = null) {
    if (serviceId !== null) return inspectOne(serviceId);
    return Promise.all(SERVICE_CATALOG.map((entry) => inspectOne(entry.id)));
  }

  async function withMutation(operation) {
    if (activeMutation) {
      throw new ManagedServiceError('managed_service_operation_in_progress', 'Another managed service operation is already running');
    }
    const pending = Promise.resolve().then(operation);
    activeMutation = pending;
    try {
      return await pending;
    } finally {
      if (activeMutation === pending) activeMutation = null;
    }
  }

  async function assertNoConflict(definition) {
    for (const conflictId of definition.conflicts) {
      const conflict = await inspectOne(conflictId);
      if (conflict.installed) {
        throw new ManagedServiceError('managed_service_conflict', `${definition.label} conflicts with installed ${conflict.label}`);
      }
    }
  }

  async function assertNoDuplicateBlockingAuthority(serviceId) {
    if (serviceId !== 'crowdsec') return;
    const fail2ban = await inspectUnit(FAIL2BAN_UNIT);
    if (fail2ban.inspectionError && fail2ban.loadState === 'unknown') {
      throw new ManagedServiceError('crowdsec_fail2ban_state_unknown', 'fail2ban durumu doğrulanamadı; CrowdSec kurulmadı');
    }
    if (fail2ban.activeState === 'active' || fail2ban.unitFileState === 'enabled') {
      throw new ManagedServiceError(
        'crowdsec_fail2ban_conflict',
        'fail2ban etkin; iki ayrı engelleme yetkisi olmaması için CrowdSec kurulmadı',
      );
    }
  }

  async function install(serviceId) {
    const definition = resolveServiceDefinition(serviceId);
    return withMutation(async () => {
      await assertNoDuplicateBlockingAuthority(serviceId);
      const before = await inspectOne(serviceId);
      if (!before.installed) {
        await assertNoConflict(definition);
        try {
          await run(pkgCommands.installBinary, pkgCommands.buildUpdateArgs(), {
            env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive', LC_ALL: 'C' },
          });
        } catch {
          throw new ManagedServiceError('managed_service_apt_update_failed', 'APT package indexes could not be refreshed');
        }
        try {
          await run(pkgCommands.installBinary, pkgCommands.buildInstallArgs(definition.packages), {
            env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive', LC_ALL: 'C' },
          });
        } catch {
          throw new ManagedServiceError('managed_service_install_failed', `${definition.label} packages could not be installed`);
        }
      }

      if (definition.supplementaryGroups.length > 0) {
        try {
          for (const membership of definition.supplementaryGroups) {
            await run(pkgCommands.groupAddBinary, pkgCommands.buildGroupAddArgs(membership.user, membership.group), {
              env: { ...process.env, LC_ALL: 'C' },
            });
          }
        } catch {
          throw new ManagedServiceError(
            'managed_service_identity_group_failed',
            `${definition.label} runtime identity could not be bound to its managed access group`,
          );
        }
      }

      // The CrowdSec firewall bouncer is started by its protection step after its registration is verified.
      const startUnits = serviceId === 'crowdsec'
        ? definition.units.filter((unit) => unit !== CROWDSEC_BOUNCER_UNIT)
        : definition.units;
      if (startUnits.length > 0) {
        try {
          for (const unit of startUnits) await run(SYSTEMCTL, ['enable', '--now', unit]);
          if (definition.supplementaryGroups.length > 0) {
            for (const unit of definition.units) await run(SYSTEMCTL, ['restart', unit]);
          }
        } catch {
          throw new ManagedServiceError('managed_service_enable_failed', `${definition.label} was installed but could not be enabled and started`);
        }
      }

      let after = await inspectOne(serviceId);
      let configurationResult = null;
      if (serviceId === 'phpmyadmin') {
        if (typeof configurePhpMyAdmin !== 'function') throw new ManagedServiceError('phpmyadmin_configuration_unavailable', 'phpMyAdmin giriş köprüsü yapılandırılamıyor');
        configurationResult = await configurePhpMyAdmin();
        if (configurationResult?.applied !== true || configurationResult.httpHealthy !== true) throw new ManagedServiceError('phpmyadmin_configuration_result_unverified', 'phpMyAdmin giriş köprüsü doğrulanamadı');
        after = await inspectOne(serviceId);
      }
      if (serviceId === 'crowdsec') {
        if (typeof configureCrowdsec !== 'function') {
          throw new ManagedServiceError('crowdsec_protection_unavailable', 'CrowdSec ağ engelleyicisi hazırlanamıyor');
        }
        try {
          configurationResult = await configureCrowdsec();
        } catch (error) {
          const code = typeof error?.code === 'string' && /^crowdsec_[a-z0-9_]+$/.test(error.code)
            ? error.code
            : 'crowdsec_protection_failed';
          throw new ManagedServiceError(code, 'CrowdSec ağ engelleyicisi hazırlanamadı');
        }
        if (configurationResult?.ready !== true || configurationResult.pulling !== true) {
          throw new ManagedServiceError('crowdsec_protection_result_unverified', 'CrowdSec ağ engelleyicisinin karar çektiği doğrulanamadı');
        }
        after = await inspectOne(serviceId);
      }
      if (!after.installed) throw new ManagedServiceError('managed_service_install_incomplete', `${definition.label} package installation could not be confirmed`);
      if (definition.units.length > 0 && !after.active) throw new ManagedServiceError('managed_service_not_active', `${definition.label} is installed but not active`);
      if (definition.category === 'backup_tool' && after.health.configuration !== CONFIGURATION_STATES.VALID) {
        throw new ManagedServiceError('managed_backup_binary_unhealthy', `${definition.label} binary health could not be confirmed`);
      }
      if (definition.category === 'database') {
        if (!databaseSecurityInspector) {
          throw new ManagedServiceError('managed_database_security_inspection_unavailable', `${definition.label} security baseline is unavailable`);
        }
        let baseline;
        try { baseline = await databaseSecurityInspector(); }
        catch {
          throw new ManagedServiceError('managed_database_security_inspection_failed', `${definition.label} security baseline could not be inspected`);
        }
        if (!baseline || baseline.engine !== serviceId || baseline.ready !== true
          || baseline.connection?.protocol !== 'socket' || baseline.connection?.nativeSocketAuth !== true) {
          throw new ManagedServiceError('managed_database_security_not_ready', `${definition.label} security baseline is not ready`);
        }
      }
      return { ...after, changed: !before.installed || configurationResult?.sideEffects === true,
        ...(configurationResult ? { configurationResult } : {}) };
    });
  }

  async function control(serviceId, action) {
    const definition = resolveServiceDefinition(serviceId);
    const safeAction = requireAction(action);
    if (definition.units.length === 0) {
      throw new ManagedServiceError('managed_service_not_controllable', 'Managed application does not expose a systemd service control');
    }
    return withMutation(async () => {
      const before = await inspectOne(serviceId);
      if (!before.installed) throw new ManagedServiceError('managed_service_not_installed', `${definition.label} is not installed`);
      try {
        for (const unit of definition.units) await run(SYSTEMCTL, [safeAction, unit]);
      } catch {
        throw new ManagedServiceError('managed_service_action_failed', `${definition.label} ${safeAction} failed`);
      }
      const after = await inspectOne(serviceId);
      if ((safeAction === 'start' || safeAction === 'restart') && !after.active) {
        throw new ManagedServiceError('managed_service_not_active', `${definition.label} did not become active`);
      }
      if (safeAction === 'stop' && after.active) {
        throw new ManagedServiceError('managed_service_still_active', `${definition.label} remained active after stop`);
      }
      return { ...after, action: safeAction };
    });
  }

  return { inspect, install, control };
}

export const managedServiceManager = createManagedServiceManager({
  databaseSecurityInspector: () => databaseManager.inspectSecurityBaseline(),
});
export const managedServicePolicy = Object.freeze({
  dpkgQueryPath: DPKG_QUERY,
  aptGetPath: APT_GET,
  adduserPath: ADDUSER,
  systemctlPath: SYSTEMCTL,
  services: SERVICE_CATALOG,
  actions: Object.freeze([...SERVICE_ACTIONS]),
});
export const managedServiceInternals = Object.freeze({ parsePackageStatus, requireService, requireAction, CONFIGURATION_STATES });
