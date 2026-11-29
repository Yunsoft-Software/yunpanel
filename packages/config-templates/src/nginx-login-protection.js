import { createHash } from 'node:crypto';
import path from 'node:path';

export const YUNPANEL_LOGIN_PROTECTION_CONF_PATH = '/etc/nginx/conf.d/yunpanel-login-protection.conf';

const SAFE_PATH = /^\/[A-Za-z0-9._/-]+$/;

// Only these two request lines are keyed by client address; every other request
// (GET, the panel's own /api/auth/, other paths) gets an empty key and is not limited.
export const nginxLoginProtectionPolicy = Object.freeze({
  zones: Object.freeze([
    Object.freeze({
      zone: 'yunpanel_wp_login',
      keyVariable: '$yunpanel_wp_login_key',
      match: 'POST:/wp-login.php',
      ratePerMinute: 10,
      burst: 10,
      sizeMb: 10,
    }),
    Object.freeze({
      zone: 'yunpanel_wp_xmlrpc',
      keyVariable: '$yunpanel_wp_xmlrpc_key',
      match: 'POST:/xmlrpc.php',
      ratePerMinute: 30,
      burst: 20,
      sizeMb: 10,
    }),
  ]),
  status: 429,
  logLevel: 'warn',
});

export class NginxLoginProtectionTemplateError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'NginxLoginProtectionTemplateError';
    this.code = code;
  }
}

function assertSafeAbsolutePath(value, fieldName) {
  if (typeof value !== 'string' || !SAFE_PATH.test(value)) {
    throw new NginxLoginProtectionTemplateError('invalid_path', `${fieldName} must be a safe absolute POSIX path`);
  }
  const normalized = path.posix.normalize(value);
  if (normalized === '/' || normalized !== value || value.includes('/../') || value.endsWith('/..')) {
    throw new NginxLoginProtectionTemplateError('invalid_path', `${fieldName} must not be root or contain traversal segments`);
  }
  return value;
}

/**
 * Renders the http-context snippet (included from /etc/nginx/conf.d) that rate-limits
 * WordPress login and XML-RPC POSTs per client address. Site server blocks must not
 * declare their own limit_req, otherwise this inherited http-level limit is overridden.
 */
export function renderNginxLoginProtectionConfig({
  configPath = YUNPANEL_LOGIN_PROTECTION_CONF_PATH,
} = {}) {
  const safeConfigPath = assertSafeAbsolutePath(configPath, 'configPath');
  const { zones, status, logLevel } = nginxLoginProtectionPolicy;

  const lines = [
    '# Managed by YunPanel — WordPress login/XML-RPC POST rate limit per client address (http context)',
    '',
  ];
  for (const zone of zones) {
    lines.push(
      `map "$request_method:$uri" ${zone.keyVariable} {`,
      '  default "";',
      `  "${zone.match}" $binary_remote_addr;`,
      '}',
      '',
    );
  }
  for (const zone of zones) {
    lines.push(`limit_req_zone ${zone.keyVariable} zone=${zone.zone}:${zone.sizeMb}m rate=${zone.ratePerMinute}r/m;`);
  }
  lines.push('');
  for (const zone of zones) {
    lines.push(`limit_req zone=${zone.zone} burst=${zone.burst} nodelay;`);
  }
  lines.push(
    `limit_req_status ${status};`,
    `limit_req_log_level ${logLevel};`,
    '',
  );

  const content = lines.join('\n');
  return Object.freeze({
    path: safeConfigPath,
    content,
    sha256: createHash('sha256').update(content).digest('hex'),
  });
}
