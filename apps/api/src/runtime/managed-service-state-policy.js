import { MANAGED_SERVICE_IDS } from '@yunpanel/protocol';

function definition(packages, units, checksConfiguration = false) {
  return Object.freeze({
    packages: Object.freeze([...packages]),
    units: Object.freeze([...units]),
    checksConfiguration,
  });
}

const POLICY = new Map([
  ['nginx', definition(['nginx'], ['nginx.service'])],
  ['mariadb', definition(['mariadb-server'], ['mariadb.service'])],
  ['mysql', definition(['mysql-server'], ['mysql.service'])],
  ['docker', definition(['docker.io', 'docker-compose-v2'], ['docker.service'])],
  ['cron', definition(['cron'], ['cron.service'])],
  ['postfix', definition(['postfix', 'postfix-sqlite', 'sqlite3'], ['postfix.service'], true)],
  ['dovecot', definition(['dovecot-imapd', 'dovecot-lmtpd', 'dovecot-sieve', 'dovecot-sqlite', 'sqlite3'], ['dovecot.service'], true)],
  ['rspamd', definition(['rspamd'], ['rspamd.service'], true)],
  ['roundcube', definition(['roundcube-core', 'roundcube-sqlite3', 'php-fpm'], [], true)],
  ['phpmyadmin', definition(['phpmyadmin', 'php-fpm', 'php-mysql'], [], true)],
  ['elfinder', definition(['php-fpm', 'php-mbstring', 'php-zip', 'libjs-jquery', 'libjs-jquery-ui'], [], true)],
  ['restic', definition(['restic'], [], true)],
  ['rclone', definition(['rclone'], [], true)],
  ['postsrsd', definition(['postsrsd'], ['postsrsd.service'])],
  ['redis', definition(['redis-server'], ['redis-server.service'])],
  ['memcached', definition(['memcached'], ['memcached.service'])],
  ['netdata', definition(['netdata'], ['netdata.service'], true)],
  ['goaccess', definition(['goaccess'], [], true)],
  ['crowdsec', definition(['crowdsec', 'crowdsec-firewall-bouncer', 'ipset'], ['crowdsec.service', 'crowdsec-firewall-bouncer.service'], true)],
]);

if (POLICY.size !== MANAGED_SERVICE_IDS.length || MANAGED_SERVICE_IDS.some((id) => !POLICY.has(id))) {
  throw new Error('Managed service state policy does not match the protocol catalog');
}

export function managedServiceStatePolicy(serviceId) {
  return POLICY.get(serviceId) ?? null;
}
