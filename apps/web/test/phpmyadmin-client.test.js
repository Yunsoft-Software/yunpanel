import assert from 'node:assert/strict';
import test from 'node:test';
import {
  openWebsitePhpMyAdmin,
  phpMyAdminBrowserHandoffInternals,
  PhpMyAdminBrowserHandoffError,
} from '../src/workspace/phpmyadmin-client.js';

const serverId = '12345678-1234-4234-8234-123456789012';
const websiteId = '22345678-1234-4234-8234-123456789012';
const credentialId = '32345678-1234-4234-8234-123456789012';
const capability = 'A'.repeat(43);

function handoff(overrides = {}) {
  return {
    capability,
    expiresAt: 50_000,
    protocol: 'yunpanel-phpmyadmin-signon-v1',
    target: {
      serverId,
      websiteId,
      databaseCredentialId: credentialId,
      databaseName: 'site_main',
    },
    ...overrides,
  };
}

function browserLocation() {
  return {
    origin: 'https://panel.example.test',
    assigned: [],
    assign(path) { this.assigned.push(path); },
  };
}

test('database import/export tasks navigate only to the credential-bound database after signon', async () => {
  for (const task of ['import', 'export', 'operations', 'sql']) {
    const locationImpl = browserLocation();
    await openWebsitePhpMyAdmin({ serverId, websiteId, credentialId, task, locationImpl, now: () => 10000,
      issueHandoff: async () => handoff(), fetchImpl: async () => ({ ok: true, status: 200, url: 'https://panel.example.test/tools/phpmyadmin/' }) });
    const selected = new URL(locationImpl.assigned[0], locationImpl.origin);
    assert.equal(selected.origin, locationImpl.origin);
    assert.equal(selected.searchParams.get('db'), 'site_main');
    assert.equal(selected.searchParams.get('route'), '/database/' + task);
    assert.equal(selected.href.includes(capability), false);
  }
  let issued = false;
  await assert.rejects(openWebsitePhpMyAdmin({ serverId, websiteId, credentialId, task: '../../server/privileges',
    issueHandoff: async () => { issued = true; return handoff(); } }), { code: 'phpmyadmin_task_invalid' });
  assert.equal(issued, false);
});

test('phpMyAdmin browser handoff posts the capability without putting it in the URL or browser storage', async () => {
  const issueCalls = [];
  const fetchCalls = [];
  const locationImpl = browserLocation();

  await openWebsitePhpMyAdmin({
    serverId,
    websiteId,
    credentialId,
    issueHandoff: async (...args) => {
      issueCalls.push(args);
      return handoff();
    },
    fetchImpl: async (url, options) => {
      fetchCalls.push({
        url,
        method: options.method,
        credentials: options.credentials,
        mode: options.mode,
        redirect: options.redirect,
        cache: options.cache,
        referrerPolicy: options.referrerPolicy,
        body: String(options.body),
      });
      return {
        ok: true,
        status: 200,
        url: 'https://panel.example.test/tools/phpmyadmin/',
      };
    },
    locationImpl,
    now: () => 10_000,
  });

  assert.deepEqual(issueCalls, [[serverId, websiteId, credentialId]]);
  assert.deepEqual(fetchCalls, [{
    url: '/tools/phpmyadmin/__yunpanel/signon',
    method: 'POST',
    credentials: 'same-origin',
    mode: 'same-origin',
    redirect: 'follow',
    cache: 'no-store',
    referrerPolicy: 'same-origin',
    body: `capability=${capability}`,
  }]);
  assert.equal(fetchCalls[0].url.includes(capability), false);
  assert.equal(fetchCalls[0].url.includes('?'), false);
  const target = new URL(locationImpl.assigned[0], locationImpl.origin);
  assert.equal(target.pathname, '/tools/phpmyadmin/index.php');
  assert.equal(target.searchParams.get('db'), 'site_main');
  assert.equal(target.searchParams.get('route'), '/database/structure');
  assert.equal(target.href.includes(capability), false);
});

test('phpMyAdmin browser handoff rejects target drift before posting the capability', async () => {
  let signonCalls = 0;
  const locationImpl = browserLocation();

  await assert.rejects(
    openWebsitePhpMyAdmin({
      serverId,
      websiteId,
      credentialId,
      issueHandoff: async () => handoff({
        target: {
          serverId,
          websiteId: '42345678-1234-4234-8234-123456789012',
          databaseCredentialId: credentialId,
          databaseName: 'site_main',
        },
      }),
      fetchImpl: async () => {
        signonCalls += 1;
        return { ok: true, status: 200, url: 'https://panel.example.test/tools/phpmyadmin/' };
      },
      locationImpl,
      now: () => 10_000,
    }),
    (error) => error instanceof PhpMyAdminBrowserHandoffError
      && error.code === 'phpmyadmin_handoff_invalid'
      && !error.message.includes(capability),
  );

  assert.equal(signonCalls, 0);
  assert.deepEqual(locationImpl.assigned, []);
});


test('phpMyAdmin browser handoff rejects an already expired capability before signon', async () => {
  let signonCalls = 0;
  const locationImpl = browserLocation();

  await assert.rejects(
    openWebsitePhpMyAdmin({
      serverId,
      websiteId,
      credentialId,
      issueHandoff: async () => handoff({ expiresAt: 9_999 }),
      fetchImpl: async () => {
        signonCalls += 1;
        return { ok: true, status: 200, url: 'https://panel.example.test/tools/phpmyadmin/' };
      },
      locationImpl,
      now: () => 10_000,
    }),
    (error) => error instanceof PhpMyAdminBrowserHandoffError
      && error.code === 'phpmyadmin_handoff_expired'
      && !error.message.includes(capability),
  );

  assert.equal(signonCalls, 0);
  assert.deepEqual(locationImpl.assigned, []);
});

test('phpMyAdmin browser handoff reports consumed or expired capabilities without leaking them', async () => {
  const locationImpl = browserLocation();

  await assert.rejects(
    openWebsitePhpMyAdmin({
      serverId,
      websiteId,
      credentialId,
      issueHandoff: async () => handoff(),
      fetchImpl: async () => ({
        ok: false,
        status: 401,
        url: 'https://panel.example.test/tools/phpmyadmin/__yunpanel/signon',
      }),
      locationImpl,
      now: () => 10_000,
    }),
    (error) => error instanceof PhpMyAdminBrowserHandoffError
      && error.code === 'phpmyadmin_handoff_expired'
      && !error.message.includes(capability),
  );

  assert.deepEqual(locationImpl.assigned, []);
});

test('phpMyAdmin browser handoff refuses a cross-origin redirect before navigation', async () => {
  const locationImpl = browserLocation();

  await assert.rejects(
    openWebsitePhpMyAdmin({
      serverId,
      websiteId,
      credentialId,
      issueHandoff: async () => handoff(),
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        url: 'https://attacker.example/tools/phpmyadmin/',
      }),
      locationImpl,
      now: () => 10_000,
    }),
    (error) => error instanceof PhpMyAdminBrowserHandoffError
      && error.code === 'phpmyadmin_handoff_navigation_invalid',
  );

  assert.deepEqual(locationImpl.assigned, []);
});

test('phpMyAdmin browser handoff protocol constants stay pinned to the protected gateway routes', () => {
  assert.equal(phpMyAdminBrowserHandoffInternals.protocol, 'yunpanel-phpmyadmin-signon-v1');
  assert.equal(phpMyAdminBrowserHandoffInternals.signonPath, '/tools/phpmyadmin/__yunpanel/signon');
  assert.equal(phpMyAdminBrowserHandoffInternals.gatewayBase, '/tools/phpmyadmin/');
});

test('phpMyAdmin browser handoff yields visible error for missing packages', async () => {
  for (const errCode of ['managed_service_not_installed', 'phpmyadmin_not_installed', 'phpmyadmin_package_missing', 'phpmyadmin_packages_missing']) {
    const locationImpl = browserLocation();
    await assert.rejects(
      openWebsitePhpMyAdmin({
        serverId,
        websiteId,
        credentialId,
        issueHandoff: async () => {
          const err = new Error('The host service is not installed.');
          err.code = errCode;
          throw err;
        },
        locationImpl,
        now: () => 10_000,
      }),
      (error) => error instanceof PhpMyAdminBrowserHandoffError
        && error.code === 'phpmyadmin_package_missing'
        && error.message.includes('paketleri'),
    );
    assert.deepEqual(locationImpl.assigned, []);
  }
});

test('phpMyAdmin browser handoff yields visible error for popup blockers', async () => {
  const locationImpl = browserLocation();

  // Case A: targetWindow is null (popup blocked on window.open)
  await assert.rejects(
    openWebsitePhpMyAdmin({
      serverId,
      websiteId,
      credentialId,
      issueHandoff: async () => handoff(),
      targetWindow: null,
      locationImpl,
      now: () => 10_000,
    }),
    (error) => error instanceof PhpMyAdminBrowserHandoffError
      && error.code === 'phpmyadmin_popup_blocked'
      && error.message.includes('açılır pencere'),
  );

  // Case B: targetWindow is closed
  await assert.rejects(
    openWebsitePhpMyAdmin({
      serverId,
      websiteId,
      credentialId,
      issueHandoff: async () => handoff(),
      targetWindow: { closed: true, location: { assign() {} } },
      locationImpl,
      now: () => 10_000,
    }),
    (error) => error instanceof PhpMyAdminBrowserHandoffError
      && error.code === 'phpmyadmin_popup_blocked',
  );

  // Case C: locationImpl is closed
  await assert.rejects(
    openWebsitePhpMyAdmin({
      serverId,
      websiteId,
      credentialId,
      issueHandoff: async () => handoff(),
      locationImpl: { origin: 'https://panel.example.test', closed: true, assign() {} },
      now: () => 10_000,
    }),
    (error) => error instanceof PhpMyAdminBrowserHandoffError
      && error.code === 'phpmyadmin_popup_blocked',
  );
  assert.deepEqual(locationImpl.assigned, []);

  // Case D: targetWindow is open and valid, navigates targetWindow
  const validWindow = { closed: false, location: { assign(url) { validWindow.assigned = url; } }, assigned: null };
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    url: 'https://panel.example.test/tools/phpmyadmin/',
  });
  await openWebsitePhpMyAdmin({
    serverId,
    websiteId,
    credentialId,
    issueHandoff: async () => handoff(),
    targetWindow: validWindow,
    fetchImpl,
    locationImpl,
    now: () => 10_000,
  });
  assert.equal(new URL(validWindow.assigned, locationImpl.origin).searchParams.get('db'), 'site_main');
  assert.deepEqual(locationImpl.assigned, []);
});

test('phpMyAdmin browser handoff yields visible error for backend rejections', async () => {
  for (const errCode of ['phpmyadmin_handoff_authorized_required', 'phpmyadmin_handoff_forbidden', 'site_scope_forbidden']) {
    const locationImpl = browserLocation();
    await assert.rejects(
      openWebsitePhpMyAdmin({
        serverId,
        websiteId,
        credentialId,
        issueHandoff: async () => {
          const err = new Error('Forbidden');
          err.code = errCode;
          err.status = 403;
          throw err;
        },
        locationImpl,
        now: () => 10_000,
      }),
      (error) => error instanceof PhpMyAdminBrowserHandoffError
        && error.code === 'phpmyadmin_handoff_forbidden'
        && error.message.includes('yetkili değil'),
    );
    assert.deepEqual(locationImpl.assigned, []);
  }
});

function notApplied() {
  return Object.assign(new Error('The Website database credential is not in a verified applied state'), {
    code: 'phpmyadmin_handoff_credential_not_applied', status: 409,
  });
}
const signedOn = async () => ({ ok: true, status: 200, url: 'https://panel.example.test/tools/phpmyadmin/' });

test('T976: an unapplied access is re-applied once and phpMyAdmin then opens', async () => {
  const locationImpl = browserLocation();
  const calls = [];
  let attempt = 0;
  await openWebsitePhpMyAdmin({
    serverId, websiteId, credentialId, locationImpl, now: () => 10_000, fetchImpl: signedOn,
    issueHandoff: async () => { attempt += 1; calls.push(`issue${attempt}`); if (attempt === 1) throw notApplied(); return handoff(); },
    repairCredential: async (...args) => { calls.push(['repair', ...args]); },
  });
  assert.deepEqual(calls, ['issue1', ['repair', serverId, credentialId], 'issue2']);
  assert.equal(new URL(locationImpl.assigned[0], locationImpl.origin).searchParams.get('db'), 'site_main');
});

test('T976: without repair, or when it still fails, the user sees a Turkish message with the next step', async () => {
  const expectTurkish = (error) => error instanceof PhpMyAdminBrowserHandoffError
    && error.code === 'phpmyadmin_handoff_credential_not_applied' && /yetkileri yeniden uygulayın/.test(error.message)
    && !/verified applied state/.test(error.message);
  await assert.rejects(openWebsitePhpMyAdmin({ serverId, websiteId, credentialId, locationImpl: browserLocation(), now: () => 10_000,
    fetchImpl: signedOn, issueHandoff: async () => { throw notApplied(); } }), expectTurkish);
  let repairs = 0;
  await assert.rejects(openWebsitePhpMyAdmin({ serverId, websiteId, credentialId, locationImpl: browserLocation(), now: () => 10_000,
    fetchImpl: signedOn, issueHandoff: async () => { throw notApplied(); }, repairCredential: async () => { repairs += 1; } }), expectTurkish);
  assert.equal(repairs, 1, 'repair runs at most once');
  await assert.rejects(openWebsitePhpMyAdmin({ serverId, websiteId, credentialId, locationImpl: browserLocation(), now: () => 10_000,
    fetchImpl: signedOn, issueHandoff: async () => { throw notApplied(); }, repairCredential: async () => { throw new Error('job failed'); } }),
  (error) => error.code === 'phpmyadmin_credential_repair_failed' && /yeniden uygulanamadı/.test(error.message));
});

test('T976: other handoff failures never trigger a repair', async () => {
  let repairs = 0;
  await assert.rejects(openWebsitePhpMyAdmin({ serverId, websiteId, credentialId, locationImpl: browserLocation(), now: () => 10_000,
    fetchImpl: signedOn, repairCredential: async () => { repairs += 1; },
    issueHandoff: async () => { throw Object.assign(new Error('x'), { code: 'phpmyadmin_handoff_binding_drift', status: 409 }); } }),
  (error) => error.code === 'phpmyadmin_handoff_binding_drift' && /eşleşmiyor/.test(error.message));
  assert.equal(repairs, 0);
});
