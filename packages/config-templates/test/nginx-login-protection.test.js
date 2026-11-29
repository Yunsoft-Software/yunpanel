import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  NginxLoginProtectionTemplateError,
  YUNPANEL_LOGIN_PROTECTION_CONF_PATH,
  renderNginxLoginProtectionConfig,
} from '../src/index.js';
import {
  renderPassengerSiteConfig,
  renderPhpSiteConfig,
  renderProxySiteConfig,
  renderPythonSiteConfig,
  renderRedirectSiteConfig,
  renderStaticSiteConfig,
} from '../src/nginx.js';

// Parses `map "<source>" $var { ... }` blocks into { source, entries: Map<key, value> }.
function parseMaps(content) {
  const maps = new Map();
  const blockRe = /^map\s+"([^"]+)"\s+(\$[a-z_]+)\s*\{\n([\s\S]*?)\n\}/gm;
  let match = blockRe.exec(content);
  while (match) {
    const entries = new Map();
    for (const line of match[3].split('\n')) {
      const entry = line.trim().match(/^(default|"[^"]*")\s+(\S+);$/);
      assert.ok(entry, `unexpected map line: ${line}`);
      entries.set(entry[1].replace(/^"|"$/g, ''), entry[2]);
    }
    maps.set(match[2], { source: match[1], entries });
    match = blockRe.exec(content);
  }
  return maps;
}

// Evaluates the rendered map the way Nginx does for an exact-string map.
function keyFor(maps, variable, method, uri) {
  const map = maps.get(variable);
  const value = map.entries.get(`${method}:${uri}`) ?? map.entries.get('default');
  return value === '""' ? '' : value;
}

// Strips comments and returns the top-level (http-context) statements and their brace depth.
function topLevelStatements(content) {
  const statements = [];
  let depth = 0;
  for (const raw of content.split('\n')) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    if (depth === 0) statements.push(line);
    depth += (line.match(/\{/g) ?? []).length - (line.match(/\}/g) ?? []).length;
    assert.ok(depth >= 0, 'unbalanced braces');
  }
  assert.equal(depth, 0, 'unbalanced braces');
  return statements;
}

test('login protection keys only POST /wp-login.php and POST /xmlrpc.php by client address', () => {
  const rendered = renderNginxLoginProtectionConfig();
  assert.equal(rendered.path, YUNPANEL_LOGIN_PROTECTION_CONF_PATH);
  assert.equal(rendered.path, '/etc/nginx/conf.d/yunpanel-login-protection.conf');
  assert.equal(rendered.sha256, createHash('sha256').update(rendered.content).digest('hex'));

  const maps = parseMaps(rendered.content);
  assert.deepEqual([...maps.keys()].sort(), ['$yunpanel_wp_login_key', '$yunpanel_wp_xmlrpc_key']);
  for (const map of maps.values()) {
    assert.equal(map.source, '$request_method:$uri');
    assert.equal(map.entries.size, 2, 'each map has exactly one keyed entry plus the empty default');
    assert.equal(map.entries.get('default'), '""');
  }

  assert.equal(keyFor(maps, '$yunpanel_wp_login_key', 'POST', '/wp-login.php'), '$binary_remote_addr');
  assert.equal(keyFor(maps, '$yunpanel_wp_xmlrpc_key', 'POST', '/xmlrpc.php'), '$binary_remote_addr');
  // Each zone keys only its own path.
  assert.equal(keyFor(maps, '$yunpanel_wp_login_key', 'POST', '/xmlrpc.php'), '');
  assert.equal(keyFor(maps, '$yunpanel_wp_xmlrpc_key', 'POST', '/wp-login.php'), '');

  const unlimited = [
    ['GET', '/wp-login.php'],
    ['GET', '/xmlrpc.php'],
    ['HEAD', '/wp-login.php'],
    ['POST', '/api/auth/login'],
    ['POST', '/api/auth/mfa'],
    ['GET', '/api/auth/session'],
    ['POST', '/wp-admin/admin-ajax.php'],
    ['POST', '/index.php'],
    ['GET', '/'],
  ];
  for (const [method, uri] of unlimited) {
    for (const variable of maps.keys()) {
      assert.equal(keyFor(maps, variable, method, uri), '', `${method} ${uri} must not be limited by ${variable}`);
    }
  }
});

test('login protection declares two zones with the agreed rates and http-level limits', () => {
  const { content } = renderNginxLoginProtectionConfig();

  const zones = [...content.matchAll(/^limit_req_zone (\$\S+) zone=(\S+):(\d+)m rate=(\d+)r\/m;$/gm)]
    .map((m) => ({ key: m[1], zone: m[2], sizeMb: Number(m[3]), rate: Number(m[4]) }));
  assert.deepEqual(zones, [
    { key: '$yunpanel_wp_login_key', zone: 'yunpanel_wp_login', sizeMb: 10, rate: 10 },
    { key: '$yunpanel_wp_xmlrpc_key', zone: 'yunpanel_wp_xmlrpc', sizeMb: 10, rate: 30 },
  ]);

  const limits = [...content.matchAll(/^limit_req zone=(\S+) burst=(\d+) nodelay;$/gm)]
    .map((m) => ({ zone: m[1], burst: Number(m[2]) }));
  assert.deepEqual(limits, [
    { zone: 'yunpanel_wp_login', burst: 10 },
    { zone: 'yunpanel_wp_xmlrpc', burst: 20 },
  ]);

  // Every limit_* directive is a top-level statement of the snippet, i.e. http context,
  // and the snippet opens no server/location/http block of its own.
  const statements = topLevelStatements(content);
  const limitStatements = statements.filter((line) => line.startsWith('limit_req'));
  assert.deepEqual(limitStatements, [
    'limit_req_zone $yunpanel_wp_login_key zone=yunpanel_wp_login:10m rate=10r/m;',
    'limit_req_zone $yunpanel_wp_xmlrpc_key zone=yunpanel_wp_xmlrpc:10m rate=30r/m;',
    'limit_req zone=yunpanel_wp_login burst=10 nodelay;',
    'limit_req zone=yunpanel_wp_xmlrpc burst=20 nodelay;',
    'limit_req_status 429;',
    'limit_req_log_level warn;',
  ]);
  for (const line of statements) {
    assert.match(line, /^(map |limit_req|\}|[^{]*;$)/, `unexpected top-level statement: ${line}`);
  }
  assert.doesNotMatch(content, /^\s*(server|location|http|if)\b/m);
});

test('login protection rendering is deterministic and rejects unsafe config paths', () => {
  assert.equal(renderNginxLoginProtectionConfig().content, renderNginxLoginProtectionConfig().content);
  assert.equal(renderNginxLoginProtectionConfig({ configPath: '/tmp/yp/login.conf' }).path, '/tmp/yp/login.conf');
  for (const configPath of ['relative.conf', '/', '/etc/nginx/../passwd', '/etc/nginx/conf.d/a b.conf', 42]) {
    assert.throws(
      () => renderNginxLoginProtectionConfig({ configPath }),
      (error) => error instanceof NginxLoginProtectionTemplateError && error.code === 'invalid_path',
    );
  }
});

test('managed site configs never declare limit_req, so the http-level limit is inherited', () => {
  const root = '/var/lib/yunpanel/apps/6dcb8908-3f3e-43da-9452-15fd6b51ac76/current/public';
  const tls = {
    fullchainPath: '/etc/letsencrypt/live/example.com/fullchain.pem',
    privateKeyPath: '/etc/letsencrypt/live/example.com/privkey.pem',
  };
  const outputs = {};
  for (const withTls of [null, tls]) {
    const suffix = withTls ? 'tls' : 'plain';
    outputs[`php-${suffix}`] = renderPhpSiteConfig({
      primaryDomain: 'example.com', aliases: ['www.example.com'], root,
      socketPath: '/run/php/yunpanel-yunapp-0123456789ab.sock', tls: withTls,
    });
    outputs[`static-${suffix}`] = renderStaticSiteConfig({ primaryDomain: 'example.com', root, tls: withTls });
    outputs[`proxy-${suffix}`] = renderProxySiteConfig({ primaryDomain: 'example.com', upstreamPort: 3000, tls: withTls });
    outputs[`redirect-${suffix}`] = renderRedirectSiteConfig({
      primaryDomain: 'example.com', target: { url: 'https://example.org', status: 301, preservePath: true }, tls: withTls,
    });
  }
  const appRoot = '/var/lib/yunpanel/apps/6dcb8908-3f3e-43da-9452-15fd6b51ac76/current';
  outputs.passenger = renderPassengerSiteConfig({
    primaryDomain: 'example.com',
    target: {
      appRoot, documentRoot: appRoot, startupFile: 'server.js', nodeBinary: '/usr/bin/node',
      user: 'yunapp-0123456789ab', group: 'yunapp-0123456789ab',
    },
  });
  outputs.python = renderPythonSiteConfig({
    primaryDomain: 'example.com', socketPath: '/run/yunpanel/python-11111111-1111-4111-8111-111111111111.sock',
  });

  for (const [name, rendered] of Object.entries(outputs)) {
    assert.equal(typeof rendered, 'string', name);
    assert.match(rendered, /server_name example\.com/, name);
    assert.doesNotMatch(rendered, /limit_req/, `${name} must not override the http-level limit_req`);
  }
});

test('login protection snippet passes nginx -t when a local nginx binary exists', (t) => {
  const which = spawnSync('sh', ['-c', 'command -v nginx'], { encoding: 'utf8' });
  const nginxBin = which.status === 0 ? which.stdout.trim() : '';
  if (!nginxBin) {
    t.skip('nginx binary not available');
    return;
  }
  const dir = mkdtempSync(path.join(os.tmpdir(), 'yunpanel-login-protection-'));
  try {
    const snippet = path.join(dir, 'login-protection.conf');
    writeFileSync(snippet, renderNginxLoginProtectionConfig().content);
    const main = path.join(dir, 'nginx.conf');
    writeFileSync(main, [
      `pid ${path.join(dir, 'nginx.pid')};`,
      `error_log ${path.join(dir, 'error.log')};`,
      'events {}',
      'http {',
      `  include ${snippet};`,
      '  server { listen 127.0.0.1:18080; location / { return 204; } }',
      '}',
      '',
    ].join('\n'));
    execFileSync(nginxBin, ['-t', '-p', dir, '-c', main], { stdio: 'pipe' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
