import assert from 'node:assert/strict';
import test from 'node:test';
import { createNftablesManager, NftablesManagerError } from '../src/index.js';
import { inspectCrowdsecFirewall } from '../src/nftables-manager.js';

test('inspectNftables returns version, service status and conflict metadata', async () => {
  const manager = createNftablesManager({
    execFn: async (file, args) => {
      if (args[0] === '--version') {
        return { stdout: 'nftables v1.0.9 (Old Doc Halsey)\n' };
      }
      if (args[0] === 'is-active' && args[1] === 'nftables') {
        return { stdout: 'active\n' };
      }
      if (args[0] === 'is-enabled' && args[1] === 'nftables') {
        return { stdout: 'enabled\n' };
      }
      if (args[0] === 'is-active' && args[1] === 'ufw') {
        return { stdout: 'inactive\n' };
      }
      if (args[0] === 'is-enabled' && args[1] === 'ufw') {
        return { stdout: 'disabled\n' };
      }
      if (args[0] === 'is-active' && args[1] === 'firewalld') {
        throw new Error('inactive');
      }
      if (args[0] === 'is-enabled' && args[1] === 'firewalld') {
        throw new Error('disabled');
      }
      if (args[0] === 'list' && args[1] === 'ruleset') {
        return {
          stdout: `table inet yunpanel {
  chain input {
    type filter hook input priority 0;
  }
}
`,
        };
      }
      throw new Error(`Unexpected command: ${file} ${args.join(' ')}`);
    },
    statFn: async () => {
      const err = new Error('ENOENT');
      err.code = 'ENOENT';
      throw err;
    },
  });

  const inspected = await manager.inspectNftables();
  assert.equal(inspected.satisfied, true);
  assert.equal(inspected.version, '1.0.9');
  assert.equal(inspected.serviceStatus.active, true);
  assert.equal(inspected.serviceStatus.enabled, true);
  assert.equal(inspected.conflictingFirewalls.conflictDetected, false);
  assert.equal(inspected.ruleset.loaded, true);
  assert.equal(inspected.ruleset.hasYunpanelTable, true);
});

test('inspectNftables detects active UFW conflict', async () => {
  const manager = createNftablesManager({
    execFn: async (file, args) => {
      if (args[0] === '--version') {
        return { stdout: 'nftables v1.0.9\n' };
      }
      if (args[0] === 'is-active' || args[0] === 'is-enabled') {
        return { stdout: 'active\n' };
      }
      if (file === '/usr/sbin/ufw' && args[0] === 'status') {
        return { stdout: 'Status: active\nLogging: on (low)\nDefault: deny (incoming), allow (outgoing)\n' };
      }
      if (args[0] === 'list' && args[1] === 'ruleset') {
        return { stdout: '' };
      }
      return { stdout: '' };
    },
    statFn: async () => ({ isFile: () => true }),
  });

  const inspected = await manager.inspectNftables();
  assert.equal(inspected.conflictingFirewalls.ufw.statusActive, true);
  assert.equal(inspected.conflictingFirewalls.conflictDetected, true);
});

test('validateRulesetCandidate rejects candidates that do not allow SSH port (lockout prevention)', async () => {
  const manager = createNftablesManager();

  const unsafeRuleset = `
table inet filter {
  chain input {
    type filter hook input priority 0; policy drop;
    tcp dport 80 accept
    tcp dport 443 accept
  }
}
`;

  await assert.rejects(
    () => manager.validateRulesetCandidate(unsafeRuleset, { allowedSshPort: 22 }),
    (err) => {
      assert.equal(err instanceof NftablesManagerError, true);
      assert.equal(err.code, 'ssh_lockout_risk');
      return true;
    },
  );
});

test('validateRulesetCandidate rejects candidates with invalid syntax via nft -c', async () => {
  const manager = createNftablesManager({
    execFn: async (file, args) => {
      if (args[0] === '-c' && args[1] === '-f') {
        const err = new Error('Syntax error');
        err.stderr = 'Error: syntax error, unexpected newline\n';
        throw err;
      }
      return { stdout: '' };
    },
    writeFileFn: async () => {},
    rmFn: async () => {},
  });

  const candidate = `
table inet filter {
  chain input {
    tcp dport 22 accept
    invalid syntax here
  }
}
`;

  await assert.rejects(
    () => manager.validateRulesetCandidate(candidate, { allowedSshPort: 22 }),
    (err) => {
      assert.equal(err instanceof NftablesManagerError, true);
      assert.equal(err.code, 'candidate_syntax_error');
      assert.match(err.message, /syntax error/);
      return true;
    },
  );
});

test('applyRuleset blocks when conflicting firewall is active unless forceConflictOverride is true', async () => {
  const manager = createNftablesManager({
    execFn: async (file, args) => {
      if (file === '/usr/sbin/ufw' && args[0] === 'status') {
        return { stdout: 'Status: active\n' };
      }
      if (args[0] === 'is-active' || args[0] === 'is-enabled') {
        return { stdout: 'active\n' };
      }
      return { stdout: '' };
    },
    statFn: async () => ({ isFile: () => true }),
  });

  await assert.rejects(
    () => manager.applyRuleset({ allowedSshPort: 22 }),
    (err) => {
      assert.equal(err instanceof NftablesManagerError, true);
      assert.equal(err.code, 'conflicting_firewall_detected');
      return true;
    },
  );
});

test('applyRuleset successfully applies ruleset, snapshots backup, and persists config', async () => {
  const calls = [];
  const files = new Map();

  const manager = createNftablesManager({
    configPath: '/etc/nftables.conf',
    execFn: async (file, args) => {
      calls.push(['exec', file, ...args]);
      if (args[0] === 'list' && args[1] === 'ruleset') {
        return { stdout: 'table inet old { chain input { type filter hook input priority 0; } }\n' };
      }
      if (args[0] === 'is-active') {
        return { stdout: args[1] === 'nftables' ? 'active\n' : 'inactive\n' };
      }
      if (args[0] === 'is-enabled') {
        return { stdout: args[1] === 'nftables' ? 'enabled\n' : 'disabled\n' };
      }
      return { stdout: '' };
    },
    statFn: async () => {
      const err = new Error('ENOENT');
      err.code = 'ENOENT';
      throw err;
    },
    writeFileFn: async (target, content) => {
      files.set(target, content);
      calls.push(['writeFile', target]);
    },
    chmodFn: async (target, mode) => {
      calls.push(['chmod', target, mode]);
    },
    renameFn: async (src, dst) => {
      files.set(dst, files.get(src));
      files.delete(src);
      calls.push(['rename', src, dst]);
    },
    rmFn: async (target) => {
      files.delete(target);
      calls.push(['rm', target]);
    },
  });

  const result = await manager.applyRuleset({
    allowedSshPort: 22,
    renderOptions: {
      allowWeb: true,
      allowDns: true,
    },
  });

  assert.equal(result.success, true);
  assert.equal(result.persisted, true);
  assert.equal(result.serviceEnabled, true);
  assert.equal(result.allowedSshPort, 22);
  assert.ok(result.appliedRulesetSha256);
  assert.ok(result.backupRulesetSha256);

  // Verified persisted file
  assert.equal(files.has('/etc/nftables.conf'), true);
  assert.match(files.get('/etc/nftables.conf'), /table inet yunpanel/);
  assert.match(files.get('/etc/nftables.conf'), /tcp dport \{ 22, 25, 53, 80, 143, 443, 465, 587, 993 \} accept/);
});

test('rollbackRuleset restores previous ruleset from text', async () => {
  const calls = [];
  const files = new Map();

  const manager = createNftablesManager({
    configPath: '/etc/nftables.conf',
    execFn: async (file, args) => {
      calls.push(['exec', file, ...args]);
      return { stdout: '' };
    },
    writeFileFn: async (target, content) => {
      files.set(target, content);
    },
    chmodFn: async () => {},
    renameFn: async (src, dst) => {
      files.set(dst, files.get(src));
    },
    rmFn: async () => {},
  });

  const previousRuleset = `table inet backup {
  chain input {
    type filter hook input priority 0;
    tcp dport 22 accept
  }
}
`;

  const result = await manager.rollbackRuleset(previousRuleset);
  assert.equal(result.success, true);
  assert.equal(result.rolledBack, true);
  assert.ok(result.rulesetSha256);
  assert.equal(calls.some(([op, , ...args]) => op === 'exec' && args[0] === '-f'), true);
});

// Real `ipset list` output of the iptables-mode bouncer (crowdsec-firewall-bouncer 0.0.25, Ubuntu 24.04).
const IPSET_V4_OUTPUT = `Name: crowdsec-blacklists
Type: hash:net
Revision: 7
Header: family inet hashsize 1024 maxelem 65536 timeout 0
Size in memory: 2248
References: 1
Number of entries: 3
Members:
2.57.121.112 timeout 8933
198.51.100.10 timeout 604712
203.0.113.0/24 timeout 120
`;
const IPSET_V6_OUTPUT = `Name: crowdsec6-blacklists
Type: hash:net
Revision: 7
Header: family inet6 hashsize 1024 maxelem 65536 timeout 0
Size in memory: 1304
References: 1
Number of entries: 2
Members:
2001:db8::1 timeout 3600
2001:db8:abcd::/48 timeout 7200
`;
const IPTABLES_INPUT_WITH_DROP = `-P INPUT ACCEPT
-A INPUT -m set --match-set crowdsec-blacklists src -j DROP
`;
const NFT_RULESET_WITH_CROWDSEC_SETS = `table ip crowdsec {
  set crowdsec-blacklists {
    type ipv4_addr
    flags timeout
    elements = { 198.51.100.10, 192.0.2.7 }
  }
}
table ip6 crowdsec6 {
  set crowdsec6-blacklists {
    type ipv6_addr
    flags timeout
    elements = { 2001:db8::1 }
  }
}
`;

function crowdsecInspectExec({
  ruleset = '',
  bouncer = 'active\n',
  ipsetV4 = IPSET_V4_OUTPUT,
  ipsetV6 = IPSET_V6_OUTPUT,
  input = IPTABLES_INPUT_WITH_DROP,
  calls = [],
} = {}) {
  const outcome = (value) => {
    if (value instanceof Error) throw value;
    return { stdout: value };
  };
  return async (file, args) => {
    calls.push([file, ...args]);
    if (file === '/usr/sbin/nft' && args[0] === 'list' && args[1] === 'ruleset') return outcome(ruleset);
    if (args[0] === 'is-active' && args[1] === 'crowdsec-firewall-bouncer') return outcome(bouncer);
    if (file === '/usr/sbin/ipset' && args[0] === 'list' && args[1] === 'crowdsec-blacklists') return outcome(ipsetV4);
    if (file === '/usr/sbin/ipset' && args[0] === 'list' && args[1] === 'crowdsec6-blacklists') return outcome(ipsetV6);
    if (file === '/usr/sbin/iptables' && args[0] === '-S' && args[1] === 'INPUT') return outcome(input);
    throw new Error(`unexpected command ${file} ${args.join(' ')}`);
  };
}

test('inspectCrowdsecFirewall counts iptables-mode bans from the ipset Members section only', async () => {
  const calls = [];
  const manager = createNftablesManager({ execFn: crowdsecInspectExec({ calls }) });
  const inspected = await manager.inspectCrowdsecFirewall();

  assert.equal(inspected.bouncerActive, true);
  assert.equal(inspected.hasCrowdsecTable, false);
  assert.equal(inspected.hasCrowdsecSets, false);
  assert.equal(inspected.earlyDropActive, false);
  assert.equal(inspected.hasCrowdsecIpsets, true);
  assert.equal(inspected.ipsetDropActive, true);
  assert.deepEqual(inspected.ipv4Bans, ['2.57.121.112', '198.51.100.10', '203.0.113.0/24']);
  assert.deepEqual(inspected.ipv6Bans, ['2001:db8::1', '2001:db8:abcd::/48']);
  assert.equal(inspected.bannedIpsCount, 5);
  assert.ok(calls.some(([file, ...args]) => file === '/usr/sbin/ipset' && args.join(' ') === 'list crowdsec-blacklists'));
  assert.ok(calls.some(([file, ...args]) => file === '/usr/sbin/ipset' && args.join(' ') === 'list crowdsec6-blacklists'));
  assert.ok(calls.some(([file, ...args]) => file === '/usr/sbin/iptables' && args.join(' ') === '-S INPUT'));
});

test('inspectCrowdsecFirewall ignores ipset header lines and invalid member lines', async () => {
  const noisy = `Name: crowdsec-blacklists
Type: hash:net
Header: family inet hashsize 1024 maxelem 65536 timeout 0
Number of entries: 4
Members:
198.51.100.10 timeout 10
999.1.1.1 timeout 10
2001:db8::5 timeout 10
not-an-address
198.51.100.0/33 timeout 10
`;
  const inspected = await inspectCrowdsecFirewall({
    execFn: crowdsecInspectExec({ ipsetV4: noisy, ipsetV6: 'Name: crowdsec6-blacklists\nHeader: family inet6 hashsize 1024\nMembers:\n' }),
  });
  assert.deepEqual(inspected.ipv4Bans, ['198.51.100.10']);
  assert.deepEqual(inspected.ipv6Bans, []);
  assert.equal(inspected.bannedIpsCount, 1);
  assert.equal(inspected.hasCrowdsecIpsets, true);
});

test('inspectCrowdsecFirewall merges nft and ipset bans without duplicates', async () => {
  const inspected = await inspectCrowdsecFirewall({
    execFn: crowdsecInspectExec({ ruleset: NFT_RULESET_WITH_CROWDSEC_SETS }),
  });
  assert.equal(inspected.hasCrowdsecTable, true);
  assert.equal(inspected.hasCrowdsecSets, true);
  assert.equal(inspected.hasCrowdsecIpsets, true);
  assert.deepEqual([...inspected.ipv4Bans].sort(), ['192.0.2.7', '198.51.100.10', '2.57.121.112', '203.0.113.0/24'].sort());
  assert.deepEqual([...inspected.ipv6Bans].sort(), ['2001:db8::1', '2001:db8:abcd::/48'].sort());
  assert.equal(inspected.bannedIpsCount, 6);
});

test('inspectCrowdsecFirewall counts zero and returns no raw output when ipset and iptables fail', async () => {
  const failure = Object.assign(new Error('ipset v7.19: The set with the given name does not exist PRIVATE'), {
    stderr: 'PRIVATE_STDERR',
  });
  const inspected = await inspectCrowdsecFirewall({
    execFn: crowdsecInspectExec({ ipsetV4: failure, ipsetV6: failure, input: failure }),
  });
  assert.equal(inspected.bouncerActive, true);
  assert.equal(inspected.hasCrowdsecIpsets, false);
  assert.equal(inspected.ipsetDropActive, false);
  assert.equal(inspected.bannedIpsCount, 0);
  assert.deepEqual(inspected.ipv4Bans, []);
  assert.deepEqual(inspected.ipv6Bans, []);
  assert.equal(/PRIVATE|ipset v7/.test(JSON.stringify(inspected)), false);
});

test('inspectCrowdsecFirewall requires the exact INPUT DROP rule for ipsetDropActive', async () => {
  for (const input of [
    '-A INPUT -m set --match-set crowdsec-blacklists dst -j DROP\n',
    '-A INPUT -m set --match-set crowdsec-blacklists src -j ACCEPT\n',
    '-A INPUT -m set ! --match-set crowdsec-blacklists src -j DROP\n',
    '-A INPUT -m set --match-set crowdsec-blacklists-x src -j DROP\n',
    '# -A INPUT -m set --match-set crowdsec-blacklists src -j DROP\n',
    '-A FORWARD -m set --match-set crowdsec-blacklists src -j DROP\n',
  ]) {
    const inspected = await inspectCrowdsecFirewall({ execFn: crowdsecInspectExec({ input }) });
    assert.equal(inspected.ipsetDropActive, false, input);
  }
});

test('inspectCrowdsecFirewall skips ipset reads while the bouncer is inactive', async () => {
  const calls = [];
  const inspected = await inspectCrowdsecFirewall({
    execFn: crowdsecInspectExec({ bouncer: 'inactive\n', calls }),
  });
  assert.equal(inspected.bouncerActive, false);
  assert.equal(inspected.hasCrowdsecIpsets, false);
  assert.equal(inspected.ipsetDropActive, false);
  assert.equal(inspected.bannedIpsCount, 0);
  assert.equal(calls.some(([file]) => file === '/usr/sbin/ipset' || file === '/usr/sbin/iptables'), false);
});

test('inspectCrowdsecFirewall uses the configured ipset and iptables paths', async () => {
  const requested = [];
  const exec = crowdsecInspectExec();
  const manager = createNftablesManager({
    ipsetPath: '/opt/bin/ipset',
    iptablesPath: '/opt/bin/iptables',
    execFn: async (file, args) => {
      requested.push(file);
      const mapped = { '/opt/bin/ipset': '/usr/sbin/ipset', '/opt/bin/iptables': '/usr/sbin/iptables' }[file] ?? file;
      if (mapped === file && (file === '/usr/sbin/ipset' || file === '/usr/sbin/iptables')) throw new Error('default path used');
      return exec(mapped, args);
    },
  });
  const inspected = await manager.inspectCrowdsecFirewall();
  assert.equal(inspected.bannedIpsCount, 5);
  assert.equal(inspected.ipsetDropActive, true);
  assert.ok(requested.includes('/opt/bin/ipset'));
  assert.ok(requested.includes('/opt/bin/iptables'));
});
