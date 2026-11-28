// T980: Barındırma ayarları layout.
// Static markup checks the sections, the cache presets' grouping and the labels
// of NginxSettingsFields. The Chromium test runs the built panel against the real
// management API (real auth store, real server/application/website/domain
// registries, real panel gateway; no stubbed HTTP) and checks left alignment,
// the sticky save bar, 390 px width and that the real update-preview request
// carries exactly what the unchanged hosting model produces for the same edits.
import { register } from 'node:module';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

register('./jsx-loader.js', import.meta.url);

const { default: NginxSettingsFields, STATIC_CACHE_PRESETS, applyNginxHeaderPreset } = await import('../src/workspace/NginxSettingsFields.jsx');
const { createHostingForm } = await import('../src/workspace/domain-hosting-form.js');
const { hostingSettingsChanges } = await import('../src/workspace/domain-hosting-model.js');

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcRoot = path.join(webRoot, 'src');
const WEB_DIST_ROOT = path.join(webRoot, 'dist');
const panelSource = await readFile(path.join(srcRoot, 'workspace/DomainHostingPanel.jsx'), 'utf8');
const fieldsSource = await readFile(path.join(srcRoot, 'workspace/NginxSettingsFields.jsx'), 'utf8');
const css = await readFile(path.join(srcRoot, 'workspace/ui/hosting-settings.css'), 'utf8');

const SECTION_TITLES = ['Yönlendirme', 'Web sunucusu', 'Önbellek ve sıkıştırma', 'Hata sayfaları ve yönlendirmeler', 'Güvenlik ve başlıklar', 'Alt yol proxy kuralları'];
const between = (html, start, end) => html.slice(html.indexOf(start), end ? html.indexOf(end, html.indexOf(start)) : undefined);
const renderFields = (props) => renderToStaticMarkup(createElement(NginxSettingsFields, { disabled: false, onChange() {}, ...props }));

test('web server settings are split into titled sections in a fixed order', () => {
  const html = renderFields({ targetType: 'php', domainNames: ['example.com', 'www.example.com'], settings: { headers: [] } });
  const headings = [...html.matchAll(/<h3[^>]*class="ws-hosting-group-title"[^>]*>([^<]+)<\/h3>/g)].map((match) => match[1]);
  assert.deepEqual(headings, SECTION_TITLES.slice(0, 5));
  // The proxy rules builder is the sixth section and uses the same heading.
  assert.match(panelSource, /<fieldset className="ws-hosting-group ws-hosting-proxy" aria-label="Alt yol proxy kuralları">\s*<h3 className="ws-hosting-group-title">Alt yol proxy kuralları<\/h3>/);
  // The nested `.ws-form` padding that shifted fields to a second left edge is gone.
  assert.equal(html.includes('class="ws-form"'), false);
  assert.match(panelSource, /<form className="ws-form ws-hosting-form"/);
  assert.match(css, /html \.workspace-shell \.ws-form\.ws-hosting-form \{[^}]*padding: 0 !important/);
  // Proxy sites keep their own fields under the same sections.
  const proxy = renderFields({ targetType: 'proxy', domainNames: ['api.example.com'], settings: { websocket: false, headers: [] } });
  assert.ok(proxy.includes('>Web sunucusu<') && proxy.includes('>Önbellek ve sıkıştırma<') && proxy.includes('>Güvenlik ve başlıklar<'));
  assert.ok(proxy.includes('WebSocket bağlantılarına izin ver'));
  assert.equal(proxy.includes('hızlı seçimleri'), false, 'cache presets belong only to sites that have the cache field');
});

test('cache presets are small options inside the "Statik dosya önbelleği" field group', () => {
  for (const targetType of ['php', 'static']) {
    const html = renderFields({ targetType, settings: { staticAssetCacheSeconds: 86400, spaFallback: false, headers: [] } });
    const field = between(html, 'data-hosting-field="static-cache"', '<label class="ws-check">');
    assert.ok(field.includes('Statik dosya önbelleği (saniye)<input'), `${targetType}: label and input in the field group`);
    assert.ok(field.includes('aria-label="Statik önbellek hızlı seçimleri"'), `${targetType}: presets in the same group`);
    for (const [label] of STATIC_CACHE_PRESETS) assert.ok(field.includes(`>${label}</button>`), `${targetType}: preset ${label}`);
    assert.equal((field.match(/ws-hosting-preset"/g) ?? []).length, STATIC_CACHE_PRESETS.length);
    assert.match(field, /aria-pressed="true"[^>]*>1 gün</, 'current value is marked');
    assert.equal((html.match(/Statik önbellek hızlı seçimleri/g) ?? []).length, 1);
    assert.ok(html.indexOf('hızlı seçimleri') < html.indexOf('Sıkıştırma (gzip)'), 'presets no longer float below the gzip checkbox');
  }
  assert.deepEqual(STATIC_CACHE_PRESETS.map(([, seconds]) => seconds), [3600, 86400, 2592000, 31536000]);
});

test('button texts are sentence case', () => {
  const html = renderFields({ targetType: 'php', settings: { headers: [] } });
  for (const label of ['CORS başlıkları ekle', 'Güvenlik başlıkları (HSTS/XSS) ekle', 'Immutable önbellek başlığı ekle', 'Yanıt başlığı ekle']) {
    assert.ok(html.includes(label), label);
  }
  for (const label of ['Docker projeleri', 'SSL/TLS sertifikaları', 'Yayında (güncel)']) assert.ok(panelSource.includes(label), label);
  for (const old of ['CORS Başlıkları Ekle', 'Güvenlik Başlıkları (HSTS/XSS) Ekle', 'Immutable Cache Başlığı Ekle', '1 Saat (3600s)', 'Yayında (Güncel)', 'Docker Projeleri', 'SSL/TLS Sertifikaları']) {
    assert.equal(panelSource.includes(old) || fieldsSource.includes(old), false, `source still has ${old}`);
  }
});

test('save bar keeps the existing dirty logic and becomes sticky only while dirty', () => {
  assert.match(panelSource, /ws-hosting-savebar\$\{dirty \? ' is-dirty' : ''\}/);
  assert.match(css, /\.ws-hosting-savebar\.is-dirty \{[^}]*position: sticky;[^}]*bottom: 0;/);
  assert.match(css, /\.ws-section\.ws-hosting-settings \{[^}]*overflow: clip;/);
  // Keyboard focus near the bottom scrolls clear of the sticky bar.
  assert.match(css, /html:has\(\.ws-hosting-savebar\.is-dirty\) \{[^}]*scroll-padding-bottom: \d+px;/);
  assert.match(panelSource, /import '\.\/ui\/hosting-settings\.css';/);
  for (const expected of ['const dirty = hostingFormDirty(form);', 'useUnsavedChanges(dirty);',
    'disabled={busy || Boolean(blocked) || (!dirty && !pendingPublication)}', 'disabled={busy || !canManage || !dirty} onClick={reset}']) {
    assert.ok(panelSource.includes(expected), expected);
  }
});

// ---------------------------------------------------------------------------
// Real Chromium + real panel gateway + real management API and registries.
// ---------------------------------------------------------------------------
async function pickFreePort() {
  const probe = net.createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}
function closeHttpServer(server) {
  return new Promise((resolve) => {
    if (!server?.listening) return resolve();
    server.close(resolve);
    server.closeAllConnections?.();
  });
}

test('Chromium (real API, zero mocks): one left edge, sticky save bar while dirty, 390px, and the real update-preview body', async (t) => {
  await stat(path.join(WEB_DIST_ROOT, 'index.html'));
  const { chromium } = await import('@playwright/test');
  const { createAuthenticatedApi } = await import('../../api/src/auth/auth-http.js');
  const { createAuthStore } = await import('../../api/src/auth/auth-store.js');
  const { createApp } = await import('../../api/src/http/app.js');
  const { createServerRegistry } = await import('../../api/src/runtime/server-registry.js');
  const { createApplicationRegistry } = await import('../../api/src/applications/application-registry.js');
  const { createWebsiteRegistry } = await import('../../api/src/websites/website-registry.js');
  const { createDomainRegistry } = await import('../../api/src/domains/domain-registry.js');
  const { createPanelServer } = await import('../server.js');

  const dir = await mkdtemp(path.join(os.tmpdir(), 'yunpanel-hosting-layout-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const store = createAuthStore({ filePath: path.join(dir, 'auth.sqlite'), masterKey: randomBytes(32).toString('hex') });
  t.after(() => store.close());
  const password = randomBytes(24).toString('base64url');
  await store.completeSetup({ setupToken: store.issueSetupToken().token, username: 'owner', password });

  const serverRegistry = createServerRegistry({ filePath: path.join(dir, 'servers.json') });
  const local = await serverRegistry.createLocalServer({ hostname: 'hosting-layout.example.test', displayName: 'Local Host' });
  const serverExists = async (id) => Boolean(await serverRegistry.getServer(id));
  const applicationRegistry = createApplicationRegistry({ filePath: path.join(dir, 'applications.json'), serverExists });
  await applicationRegistry.init();
  const websiteRegistry = createWebsiteRegistry({ filePath: path.join(dir, 'websites.json'), serverExists,
    getApplication: (id) => applicationRegistry.getApplication(id) });
  await websiteRegistry.init();
  const domainRegistry = createDomainRegistry({ filePath: path.join(dir, 'domains.json'), serverExists,
    getWebsite: (id) => websiteRegistry.getWebsite(id) });
  await domainRegistry.init();

  const application = await applicationRegistry.createApplication({ serverId: local.id, name: 'layout-app', repositoryUrl: 'https://github.com/yunpanel/layout' });
  const website = await websiteRegistry.createWebsite({ serverId: local.id, name: 'layout.example.test', applicationId: application.id });
  const created = await domainRegistry.createDomain({ serverId: local.id, primaryDomain: 'layout.example.test', targetType: 'static',
    target: { root: `/var/www/yunpanel/apps/${application.id}/current` }, websiteId: website.id });

  const proxyToken = randomBytes(32).toString('base64url');
  const apiPort = await pickFreePort();
  const webPort = await pickFreePort();
  const origin = `http://127.0.0.1:${webPort}`;
  // No localJobExecutor: stage/activate jobs are only queued, nothing touches this host.
  const apiServer = http.createServer(createAuthenticatedApi({
    store, publicOrigin: origin, development: true, ownerMfaRequired: false, proxyToken, trustedProxyIps: '127.0.0.1',
    createHandler: () => createApp({ registry: serverRegistry, localServerId: local.id, applicationRegistry, websiteRegistry,
      domainRegistry, userAdminStore: store.users, authStore: store }),
  }));
  apiServer.listen(apiPort, '127.0.0.1');
  await once(apiServer, 'listening');
  t.after(() => closeHttpServer(apiServer));
  const panelServer = createPanelServer({ allowedClientIps: '127.0.0.1', apiHost: '127.0.0.1', apiPort, proxyToken,
    publicOrigin: origin, trustedProxyIps: '127.0.0.1', webRoot: WEB_DIST_ROOT });
  panelServer.listen(webPort, '127.0.0.1');
  await once(panelServer, 'listening');
  t.after(() => closeHttpServer(panelServer));

  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));

  await page.goto(`${origin}/websites`);
  await page.locator('input[name="username"]').fill('owner');
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button', { name: 'Giriş yap', exact: true }).click();
  await page.getByRole('heading', { name: 'layout.example.test' }).first().waitFor({ timeout: 15_000 });
  await page.goto(`${origin}/websites/${encodeURIComponent(created.id)}/hosting`);
  const main = page.locator('main');
  await main.getByRole('heading', { name: 'Barındırma ayarları', exact: true }).waitFor({ timeout: 15_000 });
  const form = main.locator('form.ws-hosting-form');
  await form.waitFor();

  assert.deepEqual(await main.locator('h3.ws-hosting-group-title').allTextContents(), SECTION_TITLES);
  // Publication badge sits in the panel heading; the empty proxy list is one line.
  const heading = main.locator('section.ws-hosting-settings > header.ws-section-heading');
  assert.equal(await heading.locator('.ws-badge').count(), 1);
  assert.equal(await main.locator('.ws-hosting-proxy .ws-empty').count(), 0);
  assert.ok((await main.locator('.ws-hosting-empty').boundingBox()).height < 48, 'empty proxy state is a single line');
  assert.equal(await form.getByRole('link', { name: 'SSL/TLS sertifikaları' }).count(), 1);

  // Section titles, checkboxes, fields, presets, proxy hint and save bar share one left edge.
  const left = async (locator) => Math.round((await locator.first().boundingBox()).x);
  const edges = {
    title: await left(main.locator('h3.ws-hosting-group-title')),
    httpsCheckbox: await left(main.getByRole('checkbox', { name: 'HTTP → HTTPS yönlendirmesi' })),
    gzipCheckbox: await left(main.getByRole('checkbox', { name: 'Sıkıştırma (gzip)' })),
    documentRoot: await left(main.locator('input[placeholder="Site kökü"]')),
    cacheField: await left(main.getByLabel('Statik dosya önbelleği (saniye)', { exact: true })),
    cachePresets: await left(main.getByRole('group', { name: 'Statik önbellek hızlı seçimleri' })),
    proxyHint: await left(main.locator('.ws-hosting-empty')),
    saveBar: await left(main.locator('.ws-hosting-savebar > p')),
  };
  for (const [name, x] of Object.entries(edges)) assert.ok(Math.abs(x - edges.title) <= 1, `${name} at x=${x}, sections at x=${edges.title}`);
  const cacheBox = await main.getByLabel('Statik dosya önbelleği (saniye)', { exact: true }).boundingBox();
  const presetBox = await main.getByRole('group', { name: 'Statik önbellek hızlı seçimleri' }).boundingBox();
  assert.ok(presetBox.y - (cacheBox.y + cacheBox.height) < 24, 'presets attached to the cache field');

  // Clean: the bar is a plain footer.
  const bar = main.locator('.ws-hosting-savebar');
  const save = main.getByRole('button', { name: 'Kaydet ve uygula', exact: true });
  assert.equal(await bar.getAttribute('data-hosting-savebar'), 'clean');
  assert.equal(await bar.evaluate((node) => getComputedStyle(node).position), 'static');

  // Cancel discards a draft and returns the bar to clean.
  const upload = main.getByLabel('En büyük yükleme boyutu (MB)', { exact: true });
  await upload.fill('12');
  assert.equal(await bar.getAttribute('data-hosting-savebar'), 'dirty');
  await main.getByRole('button', { name: 'Değişiklikleri iptal et', exact: true }).click();
  assert.equal(await bar.getAttribute('data-hosting-savebar'), 'clean');
  assert.equal(await upload.inputValue(), '');

  // Edit through the real controls, including a cache preset and a header preset.
  await upload.fill('64');
  await main.getByRole('button', { name: '1 gün', exact: true }).click();
  assert.equal(await main.getByLabel('Statik dosya önbelleği (saniye)', { exact: true }).inputValue(), '86400');
  await main.getByRole('button', { name: 'CORS başlıkları ekle', exact: true }).click();
  await main.getByRole('checkbox', { name: 'Sıkıştırma (gzip)' }).check();

  // Dirty: the bar sticks to the bottom of the viewport wherever the user is.
  assert.equal(await bar.getAttribute('data-hosting-savebar'), 'dirty');
  assert.equal(await bar.evaluate((node) => getComputedStyle(node).position), 'sticky');
  assert.ok(await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom) > 0), 'scroll padding keeps focus above the bar');
  for (const where of ['0', 'document.body.scrollHeight / 2']) {
    await page.evaluate(`window.scrollTo(0, ${where})`);
    const box = await save.boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= 900, `save button visible (scroll ${where}, y=${box.y})`);
  }

  // 390 px: no horizontal overflow and the dirty bar is still reachable.
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'no horizontal overflow at 390px');
  await page.evaluate(() => window.scrollTo(0, 0));
  const narrowBox = await save.boundingBox();
  assert.ok(narrowBox.y >= 0 && narrowBox.y + narrowBox.height <= 844, 'save reachable on a narrow screen');
  await page.setViewportSize({ width: 1440, height: 900 });

  // Save: the real verification GET, then the real update-preview whose body must equal
  // what the unchanged model builds for the same edits from the same record.
  const updatePath = `/api/panel/domains/${encodeURIComponent(created.id)}`;
  const currentResponse = page.waitForResponse((res) => new URL(res.url()).pathname === updatePath && res.request().method() === 'GET');
  const previewRequest = page.waitForRequest((req) => new URL(req.url()).pathname === `${updatePath}/update-preview`);
  const previewResponse = page.waitForResponse((res) => new URL(res.url()).pathname === `${updatePath}/update-preview`);
  const patchResponse = page.waitForResponse((res) => new URL(res.url()).pathname === updatePath && res.request().method() === 'PATCH');
  await save.click();
  const record = (await (await currentResponse).json()).data;
  const base = createHostingForm(record).values;
  const expected = hostingSettingsChanges(record, { ...base, nginxSettings: { ...base.nginxSettings,
    clientMaxBodySizeMb: 64, staticAssetCacheSeconds: 86400, gzip: true, headers: applyNginxHeaderPreset([], 'cors') } });
  assert.deepEqual((await previewRequest).postDataJSON(), JSON.parse(JSON.stringify({ changes: expected })));
  assert.equal((await previewResponse).status(), 200, 'real API accepted the preview');
  assert.equal((await patchResponse).status(), 200, 'real API saved the previewed change');

  // The real registry now holds exactly the edited settings.
  const saved = await domainRegistry.getDomain(created.id);
  assert.equal(saved.nginxSettings.clientMaxBodySizeMb, 64);
  assert.equal(saved.nginxSettings.staticAssetCacheSeconds, 86400);
  assert.equal(saved.nginxSettings.gzip, true);
  assert.deepEqual(saved.nginxSettings.headers, applyNginxHeaderPreset([], 'cors'));
  assert.deepEqual(pageErrors, []);
});
