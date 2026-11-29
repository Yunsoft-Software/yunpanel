import assert from 'node:assert/strict';
import test from 'node:test';
import { createCrowdsecManager, CrowdsecManagerError } from '../src/index.js';

const BOUNCER_ID = 'FirewallBouncer-abcdef0123456789abcdef0123456789';
const NOW = Date.parse('2026-11-29T10:00:00Z');

test('inspectCrowdsec returns engine, bouncer, and conflict status', async () => {
  const manager = createCrowdsecManager({
    readFileFn: async () => `${BOUNCER_ID}\n`,
    nowFn: () => NOW,
    execFn: async (file, args) => {
      if (args[0] === 'version') {
        return { stdout: 'version: v1.6.0\nCodename: alphatest\n' };
      }
      if (args.join(' ') === 'bouncers list -o json') {
        return { stdout: JSON.stringify([{ name: BOUNCER_ID, last_pull: '2026-11-29T09:59:50Z', valid: true }]) };
      }
      if (args[0] === 'is-active' && args[1] === 'crowdsec') {
        return { stdout: 'active\n' };
      }
      if (args[0] === 'is-enabled' && args[1] === 'crowdsec') {
        return { stdout: 'enabled\n' };
      }
      if (args[0] === 'is-active' && args[1] === 'crowdsec-firewall-bouncer') {
        return { stdout: 'active\n' };
      }
      if (args[0] === 'is-enabled' && args[1] === 'crowdsec-firewall-bouncer') {
        return { stdout: 'enabled\n' };
      }
      if (args[0] === 'is-active' && args[1] === 'fail2ban') {
        throw new Error('inactive');
      }
      if (args[0] === 'is-enabled' && args[1] === 'fail2ban') {
        throw new Error('disabled');
      }
      if (file === '/usr/sbin/ipset' && args.join(' ') === 'list -n') {
        return { stdout: 'crowdsec-blacklists\ncrowdsec6-blacklists\n' };
      }
      if (file === '/usr/sbin/iptables' && args.join(' ') === '-S INPUT') {
        return { stdout: '-P INPUT ACCEPT\n-A INPUT -m set --match-set crowdsec-blacklists src -j DROP\n' };
      }
      if (file === '/usr/sbin/iptables' && args.join(' ') === '-S DOCKER-USER') {
        throw Object.assign(new Error('exit 1'), { stderr: 'iptables: No chain/target/match by that name.' });
      }
      throw new Error(`Unexpected: ${file} ${args.join(' ')}`);
    },
  });

  const inspected = await manager.inspectCrowdsec();
  assert.equal(inspected.engine.installed, true);
  assert.equal(inspected.engine.version, '1.6.0');
  assert.equal(inspected.engine.active, true);
  assert.equal(inspected.bouncer.active, true);
  assert.equal(inspected.bouncer.name, BOUNCER_ID);
  assert.equal(inspected.bouncer.registered, true);
  assert.equal(inspected.bouncer.pulling, true);
  assert.equal(inspected.bouncer.lastPullAt, '2026-11-29T09:59:50Z');
  assert.equal(inspected.bouncer.mode, 'iptables');
  assert.deepEqual(inspected.bouncer.ipsets, { ipv4: 'crowdsec-blacklists', ipv6: 'crowdsec6-blacklists' });
  assert.deepEqual(inspected.bouncer.chains, ['INPUT']);
  assert.equal(inspected.bouncer.enforcing, true);
  assert.equal(inspected.bouncer.coversForwardedTraffic, false);
  assert.equal(Object.hasOwn(inspected.bouncer, 'tables'), false);
  assert.equal(Object.hasOwn(inspected.bouncer, 'hooks'), false);
  assert.equal(inspected.conflicts.fail2banActive, false);
  assert.equal(inspected.conflicts.duplicateAuthorityDetected, false);
  assert.equal(inspected.healthy, true);
});

test('inspectCrowdsec is unhealthy while an active bouncer does not pull decisions', async () => {
  const cases = [
    [[{ name: BOUNCER_ID, last_pull: null }], null],
    [[{ name: BOUNCER_ID, last_pull: '0001-01-01T00:00:00Z' }], null],
    [[{ name: BOUNCER_ID, last_pull: '2026-11-28T10:00:00Z' }], '2026-11-28T10:00:00Z'],
    [[{ name: 'someone-else', last_pull: '2026-11-29T09:59:59Z' }], null],
    [[{ name: BOUNCER_ID, last_pull: '2026-11-29T09:59:59Z', revoked: true }], '2026-11-29T09:59:59Z'],
  ];
  for (const [bouncers, lastPullAt] of cases) {
    const manager = createCrowdsecManager({
      readFileFn: async () => BOUNCER_ID,
      nowFn: () => NOW,
      execFn: async (file, args) => {
        if (args[0] === 'version') return { stdout: 'version: v1.8.2\n' };
        if (args.join(' ') === 'bouncers list -o json') return { stdout: JSON.stringify(bouncers) };
        if (args[1] === 'fail2ban') throw new Error('inactive');
        return { stdout: args[0] === 'is-active' ? 'active\n' : 'enabled\n' };
      },
    });
    const inspected = await manager.inspectCrowdsec();
    assert.equal(inspected.bouncer.active, true);
    assert.equal(inspected.bouncer.registered, bouncers[0].name === BOUNCER_ID && bouncers[0].revoked !== true);
    assert.equal(inspected.bouncer.pulling, false);
    assert.equal(inspected.bouncer.lastPullAt, lastPullAt);
    assert.equal(inspected.healthy, false);
  }
});

test('inspectCrowdsec falls back to the yunpanel-firewall name and never reports pulling for an inactive unit', async () => {
  const manager = createCrowdsecManager({
    readFileFn: async () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }); },
    nowFn: () => NOW,
    execFn: async (file, args) => {
      if (args[0] === 'version') return { stdout: 'version: v1.8.2\n' };
      if (args.join(' ') === 'bouncers list -o json') {
        return { stdout: JSON.stringify([{ name: 'yunpanel-firewall', last_pull: '2026-11-29T09:59:59Z' }]) };
      }
      if (args[1] === 'crowdsec') return { stdout: args[0] === 'is-active' ? 'active\n' : 'enabled\n' };
      throw Object.assign(new Error('inactive'), { stdout: 'inactive\n' });
    },
  });
  const inspected = await manager.inspectCrowdsec();
  assert.equal(inspected.bouncer.name, 'yunpanel-firewall');
  assert.equal(inspected.bouncer.registered, true);
  assert.equal(inspected.bouncer.active, false);
  assert.equal(inspected.bouncer.pulling, false);
  assert.equal(inspected.bouncer.lastPullAt, '2026-11-29T09:59:59Z');
  assert.equal(inspected.healthy, false);
});

function enforcementManager({ sets, input, dockerUser }) {
  const calls = [];
  const manager = createCrowdsecManager({
    readFileFn: async () => BOUNCER_ID,
    nowFn: () => NOW,
    execFn: async (file, args) => {
      calls.push(`${file} ${args.join(' ')}`);
      if (args[0] === 'version') return { stdout: 'version: v1.8.2\n' };
      if (args.join(' ') === 'bouncers list -o json') {
        return { stdout: JSON.stringify([{ name: BOUNCER_ID, last_pull: '2026-11-29T09:59:50Z' }]) };
      }
      if (args[1] === 'fail2ban') throw new Error('inactive');
      if (file === '/usr/sbin/ipset') return { stdout: sets };
      if (file === '/usr/sbin/iptables' && args[1] === 'INPUT') return { stdout: input };
      if (file === '/usr/sbin/iptables' && args[1] === 'DOCKER-USER') {
        if (dockerUser === null) throw Object.assign(new Error('exit 1'), { stderr: 'No chain/target/match' });
        return { stdout: dockerUser };
      }
      if (args[0] === 'is-active' || args[0] === 'is-enabled') return { stdout: args[0] === 'is-active' ? 'active\n' : 'enabled\n' };
      throw new Error(`Unexpected: ${file} ${args.join(' ')}`);
    },
  });
  return { manager, calls };
}

const SETS = 'crowdsec-blacklists\ncrowdsec6-blacklists\n';
const INPUT_RULE = '-P INPUT ACCEPT\n-A INPUT -m set --match-set crowdsec-blacklists src -j DROP\n';

test('inspectCrowdsec reports DOCKER-USER coverage only when that chain carries the DROP rule', async () => {
  const covered = await enforcementManager({
    sets: SETS, input: INPUT_RULE, dockerUser: '-N DOCKER-USER\n-A DOCKER-USER -m set --match-set crowdsec-blacklists src -j DROP\n-A DOCKER-USER -j RETURN\n',
  }).manager.inspectCrowdsec();
  assert.deepEqual(covered.bouncer.chains, ['INPUT', 'DOCKER-USER']);
  assert.equal(covered.bouncer.coversForwardedTraffic, true);
  assert.equal(covered.healthy, true);

  const uncovered = await enforcementManager({ sets: SETS, input: INPUT_RULE, dockerUser: '-N DOCKER-USER\n-A DOCKER-USER -j RETURN\n' }).manager.inspectCrowdsec();
  assert.deepEqual(uncovered.bouncer.chains, ['INPUT']);
  assert.equal(uncovered.bouncer.coversForwardedTraffic, false);
  assert.equal(uncovered.bouncer.enforcing, true);
  assert.equal(uncovered.healthy, true);
});

test('inspectCrowdsec is unhealthy while a pulling bouncer has no ipsets or no INPUT DROP rule', async () => {
  for (const [sets, input] of [
    ['crowdsec-blacklists\n', INPUT_RULE],
    ['crowdsec-blacklists-old\ncrowdsec6-blacklists\n', INPUT_RULE],
    [SETS, '-P INPUT ACCEPT\n-A INPUT -m set --match-set crowdsec-blacklists dst -j DROP\n'],
  ]) {
    const inspected = await enforcementManager({ sets, input, dockerUser: null }).manager.inspectCrowdsec();
    assert.equal(inspected.bouncer.pulling, true);
    assert.equal(inspected.bouncer.enforcing, false);
    assert.equal(inspected.healthy, false);
  }
});

test('inspectCrowdsec does not run firewall commands for an inactive bouncer', async () => {
  const calls = [];
  const manager = createCrowdsecManager({
    readFileFn: async () => BOUNCER_ID,
    nowFn: () => NOW,
    execFn: async (file, args) => {
      calls.push(file);
      if (args[0] === 'version') return { stdout: 'version: v1.8.2\n' };
      if (args.join(' ') === 'bouncers list -o json') return { stdout: '[]' };
      if (args[1] === 'crowdsec') return { stdout: args[0] === 'is-active' ? 'active\n' : 'enabled\n' };
      throw Object.assign(new Error('inactive'), { stdout: 'inactive\n' });
    },
  });
  const inspected = await manager.inspectCrowdsec();
  assert.equal(inspected.bouncer.enforcing, false);
  assert.deepEqual(inspected.bouncer.chains, []);
  assert.equal(calls.some((file) => file === '/usr/sbin/ipset' || file === '/usr/sbin/iptables'), false);
});

test('inspectCrowdsec detects fail2ban conflict (duplicate authority)', async () => {
  const manager = createCrowdsecManager({
    execFn: async (file, args) => {
      if (args[0] === 'version') {
        return { stdout: 'version: v1.6.0\n' };
      }
      if (args[0] === 'is-active' || args[0] === 'is-enabled') {
        return { stdout: 'active\n' };
      }
      return { stdout: '' };
    },
  });

  const inspected = await manager.inspectCrowdsec();
  assert.equal(inspected.conflicts.fail2banActive, true);
  assert.equal(inspected.conflicts.duplicateAuthorityDetected, true);
  assert.equal(inspected.healthy, false);
});

test('listDecisions parses decision array and handles empty or null output', async () => {
  const mockDecisions = [
    {
      id: 42,
      origin: 'cscli',
      scope: 'ip',
      value: '198.51.100.23',
      scenario: 'crowdsecurity/ssh-bf',
      duration: '3h59m',
      type: 'ban',
      simulated: false,
      created_at: '2026-09-20T12:00:00Z',
    },
  ];

  const manager = createCrowdsecManager({
    execFn: async (file, args) => {
      assert.equal(args[0], 'decisions');
      assert.equal(args[1], 'list');
      assert.equal(args[2], '-o');
      assert.equal(args[3], 'json');
      return { stdout: JSON.stringify(mockDecisions) };
    },
  });

  const decisions = await manager.listDecisions();
  assert.equal(decisions.length, 1);
  assert.equal(decisions[0].id, 42);
  assert.equal(decisions[0].value, '198.51.100.23');
  assert.equal(decisions[0].reason, 'crowdsecurity/ssh-bf');
  assert.equal(decisions[0].type, 'ban');

  // Test empty output
  const emptyManager = createCrowdsecManager({
    execFn: async () => ({ stdout: 'null\n' }),
  });
  const emptyList = await emptyManager.listDecisions();
  assert.deepEqual(emptyList, []);
});

test('addDecision validates IP and duration and adds decision', async () => {
  const calls = [];
  const manager = createCrowdsecManager({
    execFn: async (file, args) => {
      calls.push(['exec', file, ...args]);
      return { stdout: '' };
    },
  });

  // Valid IPv4
  const res1 = await manager.addDecision({
    ip: '198.51.100.5',
    duration: '24h',
    reason: 'manual-test',
  });
  assert.equal(res1.success, true);
  assert.equal(res1.ip, '198.51.100.5');
  assert.equal(res1.duration, '24h');

  // Valid IPv6
  const res2 = await manager.addDecision({
    ip: '2001:db8::1',
    duration: '4h',
  });
  assert.equal(res2.success, true);

  // Valid CIDR
  const res3 = await manager.addDecision({
    ip: '198.51.100.0/24',
    duration: '1h',
  });
  assert.equal(res3.success, true);

  // Invalid IP
  await assert.rejects(
    () => manager.addDecision({ ip: 'not-an-ip' }),
    (err) => {
      assert.equal(err instanceof CrowdsecManagerError, true);
      assert.equal(err.code, 'invalid_ip');
      return true;
    },
  );

  // Invalid duration
  await assert.rejects(
    () => manager.addDecision({ ip: '198.51.100.5', duration: 'forever' }),
    (err) => {
      assert.equal(err instanceof CrowdsecManagerError, true);
      assert.equal(err.code, 'invalid_duration');
      return true;
    },
  );
});

test('deleteDecision deletes by IP or by ID and rejects missing target', async () => {
  const calls = [];
  const manager = createCrowdsecManager({
    execFn: async (file, args) => {
      calls.push(['exec', file, ...args]);
      return { stdout: '' };
    },
  });

  // Delete by IP
  const delIp = await manager.deleteDecision({ ip: '198.51.100.5' });
  assert.equal(delIp.success, true);
  assert.equal(delIp.target, '198.51.100.5');
  assert.equal(delIp.targetType, 'ip');

  // Delete by ID
  const delId = await manager.deleteDecision({ id: 42 });
  assert.equal(delId.success, true);
  assert.equal(delId.target, 42);
  assert.equal(delId.targetType, 'id');

  // Missing target
  await assert.rejects(
    () => manager.deleteDecision({}),
    (err) => {
      assert.equal(err instanceof CrowdsecManagerError, true);
      assert.equal(err.code, 'missing_target');
      return true;
    },
  );
});

test('getMetrics and listAlerts return parsed responses', async () => {
  const manager = createCrowdsecManager({
    execFn: async (file, args) => {
      if (args[0] === 'metrics') {
        return { stdout: JSON.stringify({ acquisition: { total: 120 } }) };
      }
      if (args[0] === 'alerts') {
        return { stdout: JSON.stringify([{ id: 1, message: 'bruteforce' }]) };
      }
      return { stdout: '' };
    },
  });

  const metrics = await manager.getMetrics();
  assert.equal(metrics.acquisition.total, 120);

  const alerts = await manager.listAlerts({ limit: 10 });
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].id, 1);
});
