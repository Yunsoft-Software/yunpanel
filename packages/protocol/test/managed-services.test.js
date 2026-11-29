import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AGENT_PROTOCOL_VERSION,
  createOperationEnvelope,
  isReadOnlyOperation,
  MANAGED_SERVICE_ACTIONS,
  MANAGED_SERVICE_CONTROL_IDS,
  MANAGED_SERVICE_IDS,
  OPERATIONS,
  validateOperationEnvelope,
} from '@yunpanel/protocol';

const id = '12345678-1234-4234-8234-123456789012';

function validate(operation, payload) {
  return validateOperationEnvelope({ id, operation, payload, protocolVersion: AGENT_PROTOCOL_VERSION });
}

test('managed hosting service protocol exposes the fixed supported catalog', () => {
  assert.deepEqual(MANAGED_SERVICE_IDS, [
    'nginx', 'mariadb', 'mysql', 'docker', 'cron', 'postfix', 'dovecot', 'rspamd',
    'roundcube', 'phpmyadmin', 'elfinder', 'restic', 'rclone', 'postsrsd', 'redis', 'memcached',
    'netdata', 'goaccess', 'crowdsec',
  ]);
  assert.deepEqual(MANAGED_SERVICE_CONTROL_IDS, [
    'nginx', 'mariadb', 'mysql', 'docker', 'cron', 'postfix', 'dovecot', 'rspamd', 'postsrsd', 'redis', 'memcached',
    'netdata', 'crowdsec',
  ]);
  assert.deepEqual(MANAGED_SERVICE_ACTIONS, ['start', 'stop', 'restart']);
  assert.equal(isReadOnlyOperation(OPERATIONS.SYSTEM_SERVICES_INSPECT), true);
  assert.equal(isReadOnlyOperation(OPERATIONS.SYSTEM_SERVICE_INSTALL), false);
  assert.equal(isReadOnlyOperation(OPERATIONS.SYSTEM_SERVICE_CONTROL), false);
});

test('service inspection accepts either the full catalog or one allowlisted service', () => {
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICES_INSPECT, {}).ok, true);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICES_INSPECT, { serviceId: 'docker' }).ok, true);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICES_INSPECT, { serviceId: 'postsrsd' }).ok, true);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICES_INSPECT, { serviceId: 'netdata' }).ok, true);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICES_INSPECT, { serviceId: 'goaccess' }).ok, true);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICES_INSPECT, { serviceId: 'crowdsec' }).ok, true);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICES_INSPECT, { serviceId: 'restic' }).ok, true);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICES_INSPECT, { serviceId: 'ssh' }).ok, false);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICES_INSPECT, { serviceId: 'docker', command: 'id' }).ok, false);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICES_INSPECT, { serviceId: 'postsrsd', command: 'id' }).ok, false);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICES_INSPECT, { serviceId: 'netdata', command: 'id' }).ok, false);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICES_INSPECT, { serviceId: 'goaccess', command: 'id' }).ok, false);
});

test('service install accepts exactly one allowlisted service id', () => {
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICE_INSTALL, { serviceId: 'mariadb' }).ok, true);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICE_INSTALL, { serviceId: 'roundcube' }).ok, true);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICE_INSTALL, { serviceId: 'phpmyadmin' }).ok, true);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICE_INSTALL, { serviceId: 'elfinder' }).ok, true);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICE_INSTALL, { serviceId: 'postsrsd' }).ok, true);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICE_INSTALL, { serviceId: 'goaccess' }).ok, true);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICE_INSTALL, { serviceId: 'crowdsec' }).ok, true);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICE_INSTALL, { serviceId: 'crowdsec', packages: ['fail2ban'] }).ok, false);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICE_INSTALL, { serviceId: 'restic' }).ok, true);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICE_INSTALL, { serviceId: 'rclone' }).ok, true);
  const envelope = createOperationEnvelope({
    id,
    operation: OPERATIONS.SYSTEM_SERVICE_INSTALL,
    payload: { serviceId: 'postsrsd' },
  });
  assert.equal(envelope.payload.serviceId, 'postsrsd');
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICE_INSTALL, {}).ok, false);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICE_INSTALL, { serviceId: 'openssh-server' }).ok, false);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICE_INSTALL, { serviceId: 'mariadb', packages: ['curl'] }).ok, false);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICE_INSTALL, { serviceId: 'postsrsd', packages: ['curl'] }).ok, false);
});

test('service control accepts only start stop and restart without shell arguments', () => {
  for (const action of MANAGED_SERVICE_ACTIONS) {
    const envelope = createOperationEnvelope({ id, operation: OPERATIONS.SYSTEM_SERVICE_CONTROL, payload: { serviceId: 'nginx', action } });
    assert.equal(envelope.payload.action, action);
    const srsEnvelope = createOperationEnvelope({
      id,
      operation: OPERATIONS.SYSTEM_SERVICE_CONTROL,
      payload: { serviceId: 'postsrsd', action },
    });
    assert.equal(srsEnvelope.payload.action, action);
  }
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICE_CONTROL, { serviceId: 'nginx', action: 'enable' }).ok, false);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICE_CONTROL, { serviceId: 'postsrsd', action: 'enable' }).ok, false);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICE_CONTROL, { serviceId: 'nginx', action: 'restart', args: ['--now'] }).ok, false);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICE_CONTROL, { serviceId: 'postsrsd', action: 'restart', args: ['--now'] }).ok, false);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICE_CONTROL, { serviceId: 'ssh', action: 'restart' }).ok, false);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICE_CONTROL, { serviceId: 'roundcube', action: 'restart' }).ok, false);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICE_CONTROL, { serviceId: 'phpmyadmin', action: 'restart' }).ok, false);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICE_CONTROL, { serviceId: 'elfinder', action: 'restart' }).ok, false);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICE_CONTROL, { serviceId: 'restic', action: 'restart' }).ok, false);
  assert.equal(validate(OPERATIONS.SYSTEM_SERVICE_CONTROL, { serviceId: 'rclone', action: 'restart' }).ok, false);
});
