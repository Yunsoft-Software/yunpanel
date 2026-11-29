import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  YUNPANEL_LOGIN_PROTECTION_CONF_PATH,
  renderNginxLoginProtectionConfig,
} from '@yunpanel/config-templates';

export class NginxLoginProtectionError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'NginxLoginProtectionError';
    this.code = code;
  }
}

function execFileSafe(file, args) {
  return new Promise((resolve, reject) => {
    execFile(file, args, {
      encoding: 'utf8',
      timeout: 15_000,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
    }, (error, stdout, stderr) => {
      if (error) {
        error.stdout = stdout;
        error.stderr = stderr;
        reject(error);
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

/**
 * Keeps the managed http-level login rate-limit snippet in place. Same content is a
 * no-op (no write, no reload). A changed file is written atomically, validated with
 * `nginx -t`, and rolled back (previous content restored, or the new file removed)
 * when validation or reload fails; a successful change reloads Nginx exactly once.
 */
export function createNginxLoginProtectionManager({
  configPath = YUNPANEL_LOGIN_PROTECTION_CONF_PATH,
  nginxManager = null,
  withNginxLock = null,
  nginxPath = '/usr/sbin/nginx',
  systemctlPath = '/usr/bin/systemctl',
  execFn = execFileSafe,
  mkdirFn = mkdir,
  readFileFn = readFile,
  writeFileFn = writeFile,
  renameFn = rename,
  rmFn = rm,
} = {}) {
  let applyChain = Promise.resolve();
  const lockFn = typeof withNginxLock === 'function'
    ? withNginxLock
    : (typeof nginxManager?.withConfigLock === 'function' ? (task) => nginxManager.withConfigLock(task) : null);

  async function atomicWrite(targetPath, content) {
    const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${randomBytes(6).toString('hex')}.tmp`;
    try {
      await writeFileFn(tmpPath, content, { encoding: 'utf8', mode: 0o644 });
      await renameFn(tmpPath, targetPath);
    } catch (error) {
      await rmFn(tmpPath, { force: true }).catch(() => {});
      throw error;
    }
  }

  async function restore(targetPath, previousContent) {
    if (previousContent === null) {
      await rmFn(targetPath, { force: true });
      return;
    }
    await atomicWrite(targetPath, previousContent);
  }

  async function applyCriticalSection() {
    const rendered = renderNginxLoginProtectionConfig({ configPath });

    let previousContent = null;
    try {
      previousContent = await readFileFn(rendered.path, 'utf8');
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        throw new NginxLoginProtectionError(
          'nginx_login_protection_config_unreadable',
          'Mevcut Nginx giriş koruması yapılandırması okunamadı.',
        );
      }
    }

    if (previousContent === rendered.content) {
      return Object.freeze({ changed: false, reloaded: false, path: rendered.path, sha256: rendered.sha256 });
    }

    try {
      await mkdirFn(path.dirname(rendered.path), { recursive: true, mode: 0o755 });
      await atomicWrite(rendered.path, rendered.content);
    } catch {
      throw new NginxLoginProtectionError(
        'nginx_login_protection_write_failed',
        'Nginx giriş koruması yapılandırması yazılamadı.',
      );
    }

    try {
      await execFn(nginxPath, ['-t']);
    } catch {
      await restore(rendered.path, previousContent).catch(() => {});
      throw new NginxLoginProtectionError(
        'nginx_login_protection_validation_failed',
        'Nginx giriş koruması yapılandırması doğrulanamadı; önceki yapılandırma geri yüklendi.',
      );
    }

    try {
      await execFn(systemctlPath, ['reload', 'nginx']);
    } catch {
      try {
        await execFn(nginxPath, ['-s', 'reload']);
      } catch {
        await restore(rendered.path, previousContent).catch(() => {});
        throw new NginxLoginProtectionError(
          'nginx_login_protection_reload_failed',
          'Nginx giriş koruması uygulanırken yeniden yükleme başarısız oldu; önceki yapılandırma geri yüklendi.',
        );
      }
    }

    return Object.freeze({ changed: true, reloaded: true, path: rendered.path, sha256: rendered.sha256 });
  }

  function apply() {
    const execute = () => (lockFn ? lockFn(() => applyCriticalSection()) : applyCriticalSection());
    const run = applyChain.then(execute);
    applyChain = run.catch(() => {});
    return run;
  }

  return Object.freeze({ apply });
}
