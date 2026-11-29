import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { renderNginxLoginProtectionConfig } from '@yunpanel/config-templates';
import {
  createNginxLoginProtectionManager,
  NginxLoginProtectionError,
} from '../src/index.js';

const NGINX = '/usr/sbin/nginx';
const SYSTEMCTL = '/usr/bin/systemctl';

function fixture() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'yunpanel-login-protection-'));
  const configPath = path.join(dir, 'conf.d', 'yunpanel-login-protection.conf');
  return { dir, configPath, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

function recordingExec({ failNginxTest = false, failReload = false } = {}) {
  const calls = [];
  const execFn = async (file, args) => {
    calls.push([file, ...args].join(' '));
    if (failNginxTest && file === NGINX && args[0] === '-t') {
      const error = new Error('nginx: [emerg] invalid parameter');
      error.stderr = 'nginx: configuration file /etc/nginx/nginx.conf test failed';
      throw error;
    }
    if (failReload && (file === SYSTEMCTL || args.includes('reload'))) {
      throw new Error('reload failed');
    }
    return { stdout: '', stderr: '' };
  };
  return { calls, execFn };
}

const isReload = (call) => call === `${SYSTEMCTL} reload nginx` || call === `${NGINX} -s reload`;

test('first apply writes the managed snippet, validates it, and reloads exactly once', async () => {
  const { dir, configPath, cleanup } = fixture();
  try {
    const { calls, execFn } = recordingExec();
    const manager = createNginxLoginProtectionManager({ configPath, execFn });
    const result = await manager.apply();

    const expected = renderNginxLoginProtectionConfig({ configPath });
    assert.equal(result.changed, true);
    assert.equal(result.reloaded, true);
    assert.equal(result.path, configPath);
    assert.equal(result.sha256, expected.sha256);
    assert.equal(readFileSync(configPath, 'utf8'), expected.content);
    assert.equal(statSync(configPath).mode & 0o777, 0o644);
    assert.deepEqual(calls, [`${NGINX} -t`, `${SYSTEMCTL} reload nginx`]);
    assert.equal(calls.filter(isReload).length, 1);
    assert.deepEqual(readdirSync(path.dirname(configPath)), ['yunpanel-login-protection.conf'], 'no temp files left behind');
  } finally {
    cleanup();
    assert.equal(existsSync(dir), false);
  }
});

test('same content is a no-op: no write, no nginx -t, no reload', async () => {
  const { configPath, cleanup } = fixture();
  try {
    const expected = renderNginxLoginProtectionConfig({ configPath });
    mkdirSync(path.dirname(configPath), { recursive: true });
    writeFileSync(configPath, expected.content);

    const { calls, execFn } = recordingExec();
    let writes = 0;
    let renames = 0;
    const manager = createNginxLoginProtectionManager({
      configPath,
      execFn,
      writeFileFn: async () => { writes += 1; },
      renameFn: async () => { renames += 1; },
    });
    const result = await manager.apply();
    assert.equal(result.changed, false);
    assert.equal(result.reloaded, false);
    assert.equal(writes, 0);
    assert.equal(renames, 0);
    assert.deepEqual(calls, []);
    assert.equal(readFileSync(configPath, 'utf8'), expected.content);
  } finally {
    cleanup();
  }
});

test('changed content replaces the previous file and reloads once', async () => {
  const { configPath, cleanup } = fixture();
  try {
    mkdirSync(path.dirname(configPath), { recursive: true });
    writeFileSync(configPath, '# outdated managed snippet\n');
    const { calls, execFn } = recordingExec();
    const result = await createNginxLoginProtectionManager({ configPath, execFn }).apply();
    assert.equal(result.changed, true);
    assert.equal(readFileSync(configPath, 'utf8'), renderNginxLoginProtectionConfig({ configPath }).content);
    assert.equal(calls.filter(isReload).length, 1);

    const again = recordingExec();
    const second = await createNginxLoginProtectionManager({ configPath, execFn: again.execFn }).apply();
    assert.equal(second.changed, false);
    assert.deepEqual(again.calls, [], 'second run is idempotent');
  } finally {
    cleanup();
  }
});

test('nginx -t failure restores the previous file, does not reload, and returns a code without host output', async () => {
  const { configPath, cleanup } = fixture();
  try {
    mkdirSync(path.dirname(configPath), { recursive: true });
    const previous = '# operator-approved previous snippet\n';
    writeFileSync(configPath, previous);

    const { calls, execFn } = recordingExec({ failNginxTest: true });
    const manager = createNginxLoginProtectionManager({ configPath, execFn });
    await assert.rejects(manager.apply(), (error) => {
      assert.ok(error instanceof NginxLoginProtectionError);
      assert.equal(error.code, 'nginx_login_protection_validation_failed');
      assert.doesNotMatch(error.message, /emerg|nginx\.conf|test failed/);
      return true;
    });
    assert.equal(readFileSync(configPath, 'utf8'), previous);
    assert.deepEqual(calls, [`${NGINX} -t`]);
    assert.equal(calls.filter(isReload).length, 0);
    assert.deepEqual(readdirSync(path.dirname(configPath)), ['yunpanel-login-protection.conf'], 'no temp files left behind');
  } finally {
    cleanup();
  }
});

test('nginx -t failure without a previous file removes the new file and does not reload', async () => {
  const { configPath, cleanup } = fixture();
  try {
    const { calls, execFn } = recordingExec({ failNginxTest: true });
    await assert.rejects(
      createNginxLoginProtectionManager({ configPath, execFn }).apply(),
      { code: 'nginx_login_protection_validation_failed' },
    );
    assert.equal(existsSync(configPath), false);
    assert.equal(calls.filter(isReload).length, 0);
  } finally {
    cleanup();
  }
});

test('reload failure restores the previous file and reports a reload error code', async () => {
  const { configPath, cleanup } = fixture();
  try {
    mkdirSync(path.dirname(configPath), { recursive: true });
    const previous = '# previous snippet\n';
    writeFileSync(configPath, previous);
    const { calls, execFn } = recordingExec({ failReload: true });
    await assert.rejects(
      createNginxLoginProtectionManager({ configPath, execFn }).apply(),
      { code: 'nginx_login_protection_reload_failed' },
    );
    assert.equal(readFileSync(configPath, 'utf8'), previous);
    assert.deepEqual(calls, [`${NGINX} -t`, `${SYSTEMCTL} reload nginx`, `${NGINX} -s reload`]);
  } finally {
    cleanup();
  }
});

test('apply runs inside the shared Nginx config lock and serializes concurrent calls', async () => {
  const { configPath, cleanup } = fixture();
  try {
    const events = [];
    let active = 0;
    const nginxManager = {
      async withConfigLock(task) {
        assert.equal(active, 0, 'lock holders never overlap');
        active += 1;
        events.push('lock');
        try {
          return await task();
        } finally {
          active -= 1;
          events.push('unlock');
        }
      },
    };
    const { calls, execFn } = recordingExec();
    const manager = createNginxLoginProtectionManager({ configPath, execFn, nginxManager });
    const [first, second] = await Promise.all([manager.apply(), manager.apply()]);
    assert.equal(first.changed, true);
    assert.equal(second.changed, false);
    assert.deepEqual(events, ['lock', 'unlock', 'lock', 'unlock']);
    assert.equal(calls.filter(isReload).length, 1);
  } finally {
    cleanup();
  }
});
