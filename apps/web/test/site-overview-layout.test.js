import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { chromium } from '@playwright/test';
import { createPanelServer } from '../server.js';
import { createApp } from '../../api/src/http/app.js';
import { createApplicationRegistry } from '../../api/src/applications/application-registry.js';
import { createAuthenticatedApi } from '../../api/src/auth/auth-http.js';
import { createAuthStore } from '../../api/src/auth/auth-store.js';
import { createDomainRegistry } from '../../api/src/domains/domain-registry.js';
import { createServerRegistry } from '../../api/src/runtime/server-registry.js';
import { createWebsiteRegistry } from '../../api/src/websites/website-registry.js';
import { SITE_QUICK_LINK_LIMIT, SITE_TABS, certificateState, certificateTone, siteQuickLinks } from '../src/workspace/site-model.js';

const source = (file) => readFile(new URL(`../src/workspace/${file}`, import.meta.url), 'utf8');
const DAY = 86400000;
const NOW = Date.parse('2026-11-28T12:00:00Z');
const domain = { id: 'd1', certificateId: 'c1', httpsMode: 'managed' };
const cert = (days) => [{ id: 'c1', state: 'active', validTo: new Date(NOW + days * DAY).toISOString() }];

test('SSL badge reads "SSL · N gün" with tone by remaining days and keeps the old fields', () => {
  assert.equal(certificateTone(45), 'success');
  assert.equal(certificateTone(31), 'success');
  assert.equal(certificateTone(30), 'warning');
  assert.equal(certificateTone(29), 'warning');
  assert.equal(certificateTone(7), 'warning');
  assert.equal(certificateTone(6), 'danger');
  const ok = certificateState(domain, cert(42), NOW);
  assert.equal(ok.state, 'active');
  assert.equal(ok.label, '42 gün');
  assert.equal(ok.days, 42);
  assert.equal(ok.certificate.id, 'c1');
  assert.equal(ok.badgeLabel, 'SSL · 42 gün');
  assert.equal(ok.tone, 'success');
  assert.equal(ok.badgeState, 'active');
  assert.equal(ok.expiresAt, cert(42)[0].validTo);
  assert.match(ok.title, /^SSL sertifikası bitişi: /);
  // The badge tone uses the same threshold as the 30-day warning state (30 days included).
  assert.deepEqual([certificateState(domain, cert(30), NOW).state, certificateState(domain, cert(30), NOW).tone, certificateState(domain, cert(30), NOW).badgeState], ['warning', 'warning', 'warning']);
  assert.deepEqual([certificateState(domain, cert(31), NOW).state, certificateState(domain, cert(31), NOW).tone, certificateState(domain, cert(31), NOW).badgeState], ['active', 'success', 'active']);
  assert.deepEqual([certificateState(domain, cert(20), NOW).tone, certificateState(domain, cert(20), NOW).badgeState], ['warning', 'warning']);
  assert.deepEqual([certificateState(domain, cert(3), NOW).tone, certificateState(domain, cert(3), NOW).badgeState], ['danger', 'error']);
  const expired = certificateState(domain, cert(-2), NOW);
  assert.deepEqual([expired.state, expired.label, expired.tone, expired.badgeLabel], ['expired', 'Süresi dolmuş', 'danger', 'SSL · Süresi dolmuş']);
  assert.equal(certificateState({ id: 'd', httpsMode: 'off' }, [], NOW).badgeLabel, 'SSL kapalı');
  assert.equal(certificateState(domain, null, NOW).state, 'unknown');
});

test('overview quick links are at most six and use the tab names', () => {
  const links = siteQuickLinks(SITE_TABS);
  assert.ok(links.length <= SITE_QUICK_LINK_LIMIT && SITE_QUICK_LINK_LIMIT <= 6);
  const labels = Object.fromEntries(SITE_TABS);
  for (const [key, label] of links) assert.equal(label, labels[key]);
  assert.deepEqual(links.map(([key]) => key), ['files', 'databases', 'ssl', 'mail', 'backup', 'hosting']);
  assert.deepEqual(siteQuickLinks(SITE_TABS.filter(([key]) => ['overview', 'ssl', 'logs'].includes(key))).map(([key]) => key), ['ssl', 'logs']);
});

test('source: status summary comes before the tool links and the duplicate tool grid is gone', async () => {
  const page = await source('SiteDetailPage.jsx');
  const overview = page.slice(page.indexOf("{tab === 'overview' && <>"), page.indexOf("{tab === 'hosting'"));
  assert.ok(overview.indexOf('<SiteStatusSummary') >= 0);
  assert.ok(overview.indexOf('<SiteStatusSummary') < overview.indexOf('ws-site-quick-links'));
  assert.ok(overview.indexOf('ws-site-quick-links') < overview.indexOf('title="Yayın bilgileri"'));
  assert.match(overview, /title="Yayın ve uygulama ayrıntıları"/);
  assert.doesNotMatch(page, /toolCategories|toolSubtitles|Sık kullanılan araçlar|Geliştirici ve sunucu araçları/);
  assert.match(page, /<Badge state=\{ssl\.badgeState\}>\{ssl\.badgeLabel\}<\/Badge>/);
  assert.match(page, /title=\{ssl\.title\}/);
  // Disk/traffic measurement runs du under the site user per request; the overview must not trigger it.
  assert.doesNotMatch(page, /getWebsiteConsumption|\/consumption/);
  assert.match(page.slice(page.indexOf("function SiteStatusSummary")), /Kaynak kullanımını gör/);
  const css = await source('ui/site-overview.css');
  assert.doesNotMatch(css, /#[a-f0-9]{3,8}\b|font-family:|--ws-[\w-]+\s*:/i);
});

function reservePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
  });
}
function listen(server, port = 0) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({
      port: server.address().port,
      close: () => new Promise((done) => { server.closeAllConnections?.(); server.close(() => done()); }),
    }));
  });
}

test('Real Playwright Chromium: grouped site tabs, keyboard menu, every tool reachable, summary first, no overflow at 390px', async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'yunpanel-site-overview-'));
  const password = crypto.randomBytes(18).toString('base64url');
  let api = null; let web = null; let browser = null; let auth = null;
  try {
    const webPort = await reservePort();
    const publicOrigin = `http://127.0.0.1:${webPort}`;
    const proxyToken = crypto.randomBytes(32).toString('base64url');
    auth = createAuthStore({ filePath: path.join(tmp, 'auth.sqlite'), masterKey: crypto.randomBytes(32).toString('hex') });
    const setup = auth.issueSetupToken();
    await auth.completeSetup({ setupToken: setup.token, username: 'owneradmin', password });
    const servers = createServerRegistry({ filePath: path.join(tmp, 'servers.json') });
    const local = await servers.createLocalServer({ hostname: 'panel.overview.test', displayName: 'Yerel sunucu' });
    const apps = createApplicationRegistry({ filePath: path.join(tmp, 'applications.json'), serverExists: async (id) => Boolean(await servers.getServer(id)) });
    await apps.init();
    const websites = createWebsiteRegistry({ filePath: path.join(tmp, 'websites.json'), serverExists: async (id) => Boolean(await servers.getServer(id)), getApplication: (id) => apps.getApplication(id) });
    await websites.init();
    const domainFile = path.join(tmp, 'domains.json');
    const domains = createDomainRegistry({ filePath: domainFile, serverExists: async (id) => Boolean(await servers.getServer(id)), getWebsite: (id) => websites.getWebsite(id) });
    await domains.init();
    const app = await apps.createApplication({ serverId: local.id, name: 'overview-app', repositoryUrl: 'https://github.com/yunpanel/overview' });
    const site = await websites.createWebsite({ serverId: local.id, name: 'overview.example.test', applicationId: app.id });
    const record = await domains.createDomain({ serverId: local.id, primaryDomain: 'overview.example.test', targetType: 'static', target: { root: `/var/www/yunpanel/apps/${app.id}/current` }, websiteId: site.id });
    assert.equal(JSON.parse(readFileSync(domainFile, 'utf8')).domains.some((item) => item.id === record.id), true);
    const staticRoot = path.join(tmp, 'static-apps');
    const release = path.join(staticRoot, app.id, 'releases', 'r1');
    mkdirSync(release, { recursive: true });
    symlinkSync(release, path.join(staticRoot, app.id, 'current'));
    writeFileSync(path.join(release, 'index.html'), Buffer.alloc(256 * 1024, 0x41));

    const handler = createAuthenticatedApi({
      store: auth, publicOrigin, development: true, ownerMfaRequired: false, proxyToken, trustedProxyIps: '127.0.0.1',
      createHandler: () => createApp({
        registry: servers, localServerId: local.id, applicationRegistry: apps, websiteRegistry: websites, domainRegistry: domains,
        userAdminStore: auth.users, authStore: auth,
        siteConsumptionPathContractOptions: { staticPublishRoot: staticRoot }, siteConsumptionAllowCurrentUserWithoutSetpriv: true,
      }),
    });
    api = await listen(http.createServer(handler));
    web = await listen(createPanelServer({
      allowedClientIps: '127.0.0.1', apiHost: '127.0.0.1', apiPort: api.port, publicOrigin, proxyToken, trustedProxyIps: '127.0.0.1',
      webRoot: path.resolve(new URL('../dist', import.meta.url).pathname),
    }), webPort);

    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const consumptionCalls = [];
    page.on('request', (request) => { if (new URL(request.url()).pathname.endsWith('/consumption')) consumptionCalls.push(new URL(request.url()).pathname); });
    await page.goto(`${publicOrigin}/websites`, { waitUntil: 'networkidle' });
    await page.locator('input[name="username"]').fill('owneradmin');
    await page.locator('input[name="password"]').fill(password);
    await page.getByRole('button', { name: 'Giriş yap', exact: true }).click();
    await page.getByRole('heading', { name: 'overview.example.test' }).first().waitFor({ timeout: 15_000 });

    const base = `${publicOrigin}/websites/${record.id}`;
    await page.goto(`${base}/overview`, { waitUntil: 'networkidle' });
    const nav = page.getByRole('navigation', { name: 'Site araçları', exact: true });
    const primary = nav.locator('.ws-site-nav-tab');
    const primaryLabels = (await primary.allInnerTexts()).map((text) => text.trim());
    assert.ok(primaryLabels.length <= 7, `primary tabs: ${primaryLabels}`);
    assert.deepEqual(primaryLabels, ['Genel bakış', 'Dosyalar', 'Veritabanları', 'Alan adları ve SSL', 'E-posta', 'Yedekleme']);
    assert.equal(await nav.getByRole('link', { name: 'Genel bakış', exact: true }).getAttribute('aria-current'), 'page');
    const navBox = await nav.boundingBox();
    assert.ok(navBox.height < 60, `site navigation must be one row, height ${navBox.height}`);

    // Summary first, then at most six quick links; the duplicate tool grid is gone.
    const summary = page.locator('[data-site-status-summary="true"]');
    await summary.waitFor();
    const resourcesLink = page.locator('[data-site-summary="resources"]').getByRole('link', { name: 'Kaynak kullanımını gör', exact: true });
    await resourcesLink.waitFor();
    assert.equal(await resourcesLink.getAttribute('href'), `/websites/${record.id}/resources`);
    assert.deepEqual(consumptionCalls, [], 'overview must not start a disk measurement');
    const quick = page.locator('.ws-site-quick-links a');
    assert.ok(await quick.count() <= 6);
    assert.ok((await summary.boundingBox()).y < (await quick.first().boundingBox()).y);
    assert.ok((await quick.first().boundingBox()).y < (await page.getByRole('heading', { name: 'Yayın bilgileri', exact: true }).boundingBox()).y);
    assert.equal(await page.locator('.yp-plesk-tool-group').count(), 0);
    assert.equal(await page.locator('.ws-site-meta .ws-site-ssl-badge').innerText(), 'SSL kapalı');

    await resourcesLink.click();
    await page.waitForURL(`${base}/resources`);
    await page.locator('tr[data-consumption-metric="diskSpaceMb"]').waitFor({ timeout: 10_000 });
    assert.equal(consumptionCalls.length >= 1, true, 'the resources tab measures on demand');
    await page.goto(`${base}/overview`, { waitUntil: 'networkidle' });

    // Keyboard: ArrowDown opens and focuses the first item, arrows move, Escape closes and returns focus.
    const more = nav.getByRole('button', { name: /^Diğer araçlar/ });
    assert.equal(await more.getAttribute('aria-expanded'), 'false');
    await more.focus();
    await page.keyboard.press('ArrowDown');
    const menu = page.getByRole('menu', { name: 'Diğer araçlar' });
    await menu.waitFor();
    assert.equal(await more.getAttribute('aria-expanded'), 'true');
    const items = menu.getByRole('menuitem');
    const menuLabels = (await items.allInnerTexts()).map((text) => text.trim());
    assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), menuLabels[0]);
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), menuLabels[1]);
    await page.keyboard.press('End');
    assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), menuLabels.at(-1));
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-haspopup')), 'menu');
    // Outside click closes.
    await more.click();
    await menu.waitFor();
    await page.getByRole('heading', { name: 'overview.example.test' }).first().click();
    await menu.waitFor({ state: 'detached' });
    // Tab and Shift+Tab on the open menu button close the menu and let focus move on.
    for (const key of ['Tab', 'Shift+Tab']) {
      await more.click();
      await menu.waitFor();
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-haspopup')), 'menu');
      await page.keyboard.press(key);
      await menu.waitFor({ state: 'detached' });
      assert.equal(await more.getAttribute('aria-expanded'), 'false', `${key} must close the menu`);
      assert.notEqual(await page.evaluate(() => document.activeElement?.getAttribute('aria-haspopup')), 'menu', `${key} must move focus off the menu button`);
    }

    // Every allowed tool is reachable from the tab row, the combined tab or the menu, with unchanged URLs.
    const reached = new Set(['overview']);
    for (const label of menuLabels) {
      await page.goto(`${base}/overview`, { waitUntil: 'networkidle' });
      await nav.getByRole('button', { name: /^Diğer araçlar/ }).click();
      await page.getByRole('menuitem', { name: label, exact: true }).click();
      await page.waitForURL((url) => url.pathname !== `/websites/${record.id}/overview`);
      const key = new URL(page.url()).pathname.split('/').at(-1);
      reached.add(key);
      await nav.locator('.ws-site-nav-more[data-active="true"]').waitFor({ timeout: 5_000 });
      assert.equal(await nav.locator('.ws-site-nav-more-current').innerText(), label, `${label} must show as the current tool`);
    }
    for (const [label, key] of [['Dosyalar', 'files'], ['Veritabanları', 'databases'], ['Alan adları ve SSL', 'domains'], ['E-posta', 'mail'], ['Yedekleme', 'backup']]) {
      await nav.getByRole('link', { name: label, exact: true }).click();
      await page.waitForURL(`${base}/${key}`);
      await nav.locator('.ws-site-nav-tab[aria-current="page"]', { hasText: label }).waitFor({ timeout: 5_000 });
      reached.add(key);
    }
    await page.goto(`${base}/domains`, { waitUntil: 'networkidle' });
    const sub = page.getByRole('navigation', { name: 'Alan adları ve SSL', exact: true });
    await sub.getByRole('link', { name: 'SSL/TLS sertifikaları', exact: true }).click();
    await page.waitForURL(`${base}/ssl`);
    reached.add('ssl');
    await nav.locator('.ws-site-nav-tab[aria-current="page"]', { hasText: 'Alan adları ve SSL' }).waitFor({ timeout: 5_000 });
    await sub.locator('a[aria-current="page"]', { hasText: 'SSL/TLS sertifikaları' }).waitFor({ timeout: 5_000 });
    const expected = ['overview', 'files', 'databases', 'domains', 'ssl', 'mail', 'backup', 'hosting', 'node', 'deploy', 'dns', 'logs', 'analytics', 'resources', 'access', 'terminal', 'cron', 'settings'];
    for (const key of expected) assert.ok(reached.has(key), `${key} must be reachable; reached ${[...reached]}`);

    // A dirty hosting draft still asks before a menu link leaves the page.
    await page.goto(`${base}/hosting`, { waitUntil: 'networkidle' });
    const upload = page.getByLabel('En büyük yükleme boyutu (MB)', { exact: true });
    await upload.fill('2');
    await nav.getByRole('button', { name: /^Diğer araçlar/ }).click();
    await page.getByRole('menuitem', { name: 'DNS', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Kaydedilmemiş değişiklikler var' });
    await dialog.waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.equal(new URL(page.url()).pathname, `/websites/${record.id}/hosting`);
    assert.equal(await upload.inputValue(), '2');
    await nav.getByRole('button', { name: /^Diğer araçlar/ }).click();
    await page.getByRole('menuitem', { name: 'DNS', exact: true }).click();
    await dialog.getByRole('button', { name: 'Değişiklikleri bırak', exact: true }).click();
    await page.waitForURL(`${base}/dns`);

    // 390px: one row, no page overflow, menu still usable.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${base}/hosting`, { waitUntil: 'networkidle' });
    const narrowNav = await nav.boundingBox();
    assert.ok(narrowNav.height < 60, `narrow site navigation must stay one row, height ${narrowNav.height}`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await nav.getByRole('button', { name: /^Diğer araçlar/ }).click();
    const narrowMenu = await page.getByRole('menu', { name: 'Diğer araçlar' }).boundingBox();
    assert.ok(narrowMenu.x >= 0 && narrowMenu.x + narrowMenu.width <= 390, `menu must fit the screen: ${JSON.stringify(narrowMenu)}`);
    await page.getByRole('menuitem', { name: 'DNS', exact: true }).click();
    await page.waitForURL(`${base}/dns`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    assert.deepEqual(pageErrors, []);
    await context.close();
  } finally {
    await browser?.close();
    await web?.close();
    await api?.close();
    auth?.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});
