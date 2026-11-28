// T980: Barındırma ayarları layout. Static markup checks the section order, the
// cache presets' grouping and the save bar; a real Chromium run checks left
// alignment, the sticky save bar and that the outbound save payload is exactly
// what the unchanged hosting model produces for the same edits.
import { register } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

register('./jsx-loader.js', import.meta.url);

const { MemoryRouter } = await import('react-router');
const { PanelSessionProvider } = await import('../src/panel-session.jsx');
const { WorkspaceContext } = await import('../src/workspace/WorkspaceContext.jsx');
const { default: DomainHostingPanel } = await import('../src/workspace/DomainHostingPanel.jsx');
const { default: NginxSettingsFields, STATIC_CACHE_PRESETS, applyNginxHeaderPreset } = await import('../src/workspace/NginxSettingsFields.jsx');
const { createHostingForm } = await import('../src/workspace/domain-hosting-form.js');
const { hostingSettingsChanges } = await import('../src/workspace/domain-hosting-model.js');

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcRoot = path.join(webRoot, 'src');
const panelSource = readFileSync(path.join(srcRoot, 'workspace/DomainHostingPanel.jsx'), 'utf8');
const fieldsSource = readFileSync(path.join(srcRoot, 'workspace/NginxSettingsFields.jsx'), 'utf8');
const css = readFileSync(path.join(srcRoot, 'workspace/ui/hosting-settings.css'), 'utf8');

const SECTION_TITLES = ['Yönlendirme', 'Web sunucusu', 'Önbellek ve sıkıştırma', 'Hata sayfaları ve yönlendirmeler', 'Güvenlik ve başlıklar', 'Alt yol proxy kuralları'];

const domainRecord = (overrides = {}) => ({
  id: 'domain-a', websiteId: 'website-a', serverId: 'local-a', parentDomainId: null,
  primaryDomain: 'example.com', aliases: ['www.example.com'], desiredRevision: 3, appliedRevision: 3,
  targetType: 'php', target: { root: '/srv/website-a/public' },
  nginxSettings: { clientMaxBodySizeMb: null, staticAssetCacheSeconds: 604800, headers: [] },
  httpsMode: 'managed', httpsRedirect: false, canonicalRedirect: false, certificateId: 'cert-a', state: 'active', ...overrides,
});
const workspace = (domain) => ({
  domains: { status: 'ready', data: [domain], refresh() {} }, jobs: { status: 'ready', data: [], refresh() {} },
  canManage: true, isOwner: true, resourceBusy: () => false, refreshAll() {}, updateJob() {},
});
const session = { user: { id: 'u1', role: 'owner', username: 'owner' } };

function renderPanel(domain) {
  return renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: ['/websites/domain-a/hosting'] },
    createElement(PanelSessionProvider, { session },
      createElement(WorkspaceContext.Provider, { value: workspace(domain) },
        createElement(DomainHostingPanel, { domain })))));
}
const between = (html, start, end) => html.slice(html.indexOf(start), end ? html.indexOf(end, html.indexOf(start)) : undefined);

test('hosting form is split into titled sections in a fixed order', () => {
  const html = renderPanel(domainRecord());
  const headings = [...html.matchAll(/<h3[^>]*class="ws-hosting-group-title"[^>]*>([^<]+)<\/h3>/g)].map((match) => match[1]);
  assert.deepEqual(headings, SECTION_TITLES);
  // The nested `.ws-form` padding that shifted fields to a second left edge is gone.
  const form = between(html, '<form class="ws-form ws-hosting-form"', '</form>');
  assert.ok(form.length > 0, 'hosting form renders');
  assert.equal((form.match(/class="ws-form"/g) ?? []).length, 0, 'no nested .ws-form inside the hosting form');
  assert.match(css, /html \.workspace-shell \.ws-form\.ws-hosting-form \{[^}]*padding: 0 !important/);
  // Proxy and Python sites keep their own fields under the same sections.
  const proxy = renderToStaticMarkup(createElement(NginxSettingsFields, { targetType: 'proxy', disabled: false, onChange() {},
    domainNames: ['api.example.com'], settings: { websocket: false, headers: [] } }));
  assert.ok(proxy.includes('>Web sunucusu<') && proxy.includes('>Önbellek ve sıkıştırma<') && proxy.includes('>Güvenlik ve başlıklar<'));
  assert.ok(proxy.includes('WebSocket bağlantılarına izin ver'));
  assert.equal(proxy.includes('hızlı seçimleri'), false, 'cache presets belong only to sites that have the cache field');
});

test('cache presets are small options inside the "Statik dosya önbelleği" field group', () => {
  for (const targetType of ['php', 'static']) {
    const html = renderToStaticMarkup(createElement(NginxSettingsFields, { targetType, disabled: false, onChange() {},
      settings: { staticAssetCacheSeconds: 86400, spaFallback: false, headers: [] } }));
    const field = between(html, 'data-hosting-field="static-cache"', '<label class="ws-check">');
    assert.ok(field.includes('Statik dosya önbelleği (saniye)<input'), `${targetType}: label and input in the field group`);
    assert.ok(field.includes('aria-label="Statik önbellek hızlı seçimleri"'), `${targetType}: presets in the same group`);
    for (const [label] of STATIC_CACHE_PRESETS) assert.ok(field.includes(`>${label}</button>`), `${targetType}: preset ${label}`);
    assert.equal((field.match(/ws-hosting-preset"/g) ?? []).length, STATIC_CACHE_PRESETS.length);
    assert.match(field, /aria-pressed="true"[^>]*>1 gün</, 'current value is marked');
    // Exactly one preset group, and it is not floating below the gzip checkbox.
    assert.equal((html.match(/Statik önbellek hızlı seçimleri/g) ?? []).length, 1);
    assert.ok(html.indexOf('hızlı seçimleri') < html.indexOf('Sıkıştırma (gzip)'));
  }
  assert.deepEqual(STATIC_CACHE_PRESETS.map(([, seconds]) => seconds), [3600, 86400, 2592000, 31536000]);
});

test('button texts are sentence case', () => {
  const html = renderPanel(domainRecord());
  for (const label of ['CORS başlıkları ekle', 'Güvenlik başlıkları (HSTS/XSS) ekle', 'Immutable önbellek başlığı ekle', 'Yanıt başlığı ekle', 'Docker projeleri', 'SSL/TLS sertifikaları']) {
    assert.ok(html.includes(label), label);
  }
  for (const old of ['CORS Başlıkları Ekle', 'Güvenlik Başlıkları (HSTS/XSS) Ekle', 'Immutable Cache Başlığı Ekle', '1 Saat (3600s)', 'Yayında (Güncel)', 'Docker Projeleri', 'SSL/TLS Sertifikaları']) {
    assert.equal(html.includes(old), false, old);
    assert.equal(panelSource.includes(old) || fieldsSource.includes(old), false, `source still has ${old}`);
  }
});

test('empty proxy rules are one muted line and the publish badge sits in the heading', () => {
  const html = renderPanel(domainRecord());
  const proxy = between(html, 'aria-label="Alt yol proxy kuralları"', '</fieldset>');
  assert.match(proxy, /<p class="ws-field-hint ws-hosting-empty">Tanımlı alt yol proxy kuralı yok\.<\/p>/);
  assert.equal(html.includes('ws-empty-icon'), false, 'no large empty-state block in the form');
  const heading = between(html, '<header class="ws-section-heading">', '</header>');
  assert.ok(heading.includes('Yayında (güncel)'), 'publish badge next to the panel heading');
  assert.ok(heading.includes('Güncel kaydı yükle'));
  const pending = renderPanel(domainRecord({ appliedRevision: 2 }));
  assert.ok(between(pending, '<header class="ws-section-heading">', '</header>').includes('Yayına uygulanmayı bekliyor'));
  // The SSL link stays reachable, inside the routing section.
  const routing = between(html, '>Yönlendirme</h3>', '>Web sunucusu</h3>');
  assert.ok(routing.includes('href="/websites/domain-a/ssl"'));
});

test('save and cancel live in one save bar that becomes sticky while the draft is dirty', () => {
  const html = renderPanel(domainRecord());
  const form = between(html, '<form class="ws-form ws-hosting-form"', '</form>');
  const bar = between(form, 'class="ws-hosting-savebar');
  assert.ok(bar.includes('data-hosting-savebar="clean"'), 'clean draft renders the bar without the sticky state');
  assert.equal((form.match(/>Kaydet ve uygula</g) ?? []).length, 1);
  assert.ok(bar.includes('type="submit"') && bar.includes('Kaydet ve uygula') && bar.includes('Değişiklikleri iptal et'));
  assert.equal((html.match(/Kaydet ve uygula<\/button>/g) ?? []).length, 1, 'only one save button in the panel');
  // Sticky only in the dirty state; the section must not clip it.
  assert.match(panelSource, /ws-hosting-savebar\$\{dirty \? ' is-dirty' : ''\}/);
  assert.match(css, /\.ws-hosting-savebar\.is-dirty \{[^}]*position: sticky;[^}]*bottom: 0;/);
  assert.match(css, /\.ws-section\.ws-hosting-settings \{[^}]*overflow: clip;/);
  assert.match(panelSource, /import '\.\/ui\/hosting-settings\.css';/);
  // Existing dirty-state logic and unsaved-changes guard are unchanged.
  for (const expected of ['const dirty = hostingFormDirty(form);', 'useUnsavedChanges(dirty);',
    "disabled={busy || Boolean(blocked) || (!dirty && !pendingPublication)}", 'disabled={busy || !canManage || !dirty} onClick={reset}']) {
    assert.ok(panelSource.includes(expected), expected);
  }
});

// ---------------------------------------------------------------------------
// Real Chromium run of the actual component tree (bundled by Vite).
// ---------------------------------------------------------------------------
const CONTENT_TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' };

async function buildHarness(dir) {
  const { build } = await import('vite');
  const { default: react } = await import('@vitejs/plugin-react');
  const src = (file) => JSON.stringify(path.join(srcRoot, file));
  writeFileSync(path.join(dir, 'index.html'), '<!doctype html><html lang="tr"><head><meta charset="utf-8"></head><body><div id="root"></div><script type="module" src="./entry.jsx"></script></body></html>');
  writeFileSync(path.join(dir, 'entry.jsx'), `
import { createRoot } from 'react-dom/client';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { PanelSessionProvider } from ${src('panel-session.jsx')};
import { WorkspaceContext } from ${src('workspace/WorkspaceContext.jsx')};
import { UnsavedChangesProvider } from ${src('workspace/UnsavedChanges.jsx')};
import DomainHostingPanel from ${src('workspace/DomainHostingPanel.jsx')};
import ${src('workspace/design-system/theme.css')};
const params = new URLSearchParams(location.search);
document.documentElement.dataset.wsTheme = params.get('theme') ?? 'dark';
const domain = JSON.parse(params.get('domain'));
const workspace = { domains: { status: 'ready', data: [domain], refresh() {} }, jobs: { status: 'ready', data: [], refresh() {} },
  canManage: true, isOwner: true, resourceBusy: () => false, refreshAll() {}, updateJob() {} };
function Page() {
  return <PanelSessionProvider session={${JSON.stringify(session)}}><WorkspaceContext.Provider value={workspace}><UnsavedChangesProvider>
    <div className="workspace-shell"><div className="ws-main" style={{ marginLeft: 0 }}><main className="ws-content">
      <DomainHostingPanel domain={domain} />
    </main></div></div>
  </UnsavedChangesProvider></WorkspaceContext.Provider></PanelSessionProvider>;
}
createRoot(document.getElementById('root')).render(<RouterProvider router={createMemoryRouter([{ path: '*', element: <Page /> }], { initialEntries: ['/websites/domain-a/hosting'] })} />);
`);
  await build({ root: dir, base: './', configFile: false, logLevel: 'error', plugins: [react()],
    define: { __YUNPANEL_FRONTEND_BUILD_INFO__: '{}' }, build: { outDir: path.join(dir, 'dist'), emptyOutDir: true, minify: false } });
  return path.join(dir, 'dist');
}

test('Chromium: one left edge, sticky save bar while dirty, and an unchanged save payload', async () => {
  const { chromium } = await import('@playwright/test');
  mkdirSync(path.join(webRoot, '.tmp'), { recursive: true });
  const dir = mkdtempSync(path.join(webRoot, '.tmp', 'hosting-layout-'));
  let browser = null;
  try {
    const dist = await buildHarness(dir);
    const domain = domainRecord();
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    const requests = [];
    await page.route('http://hosting.test/**', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname.startsWith('/api/')) {
        requests.push({ method: request.method(), path: url.pathname, body: request.postData() });
        if (url.pathname === '/api/panel/domains/domain-a' && request.method() === 'GET') {
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: domain }) });
        }
        if (url.pathname.endsWith('/update-preview')) {
          return route.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ error: { code: 'test_stop', message: 'Test önizlemeyi durdurdu.' } }) });
        }
        return route.fulfill({ status: 200, contentType: 'application/json', body: '{"data":[]}' });
      }
      const file = path.join(dist, url.pathname === '/' ? 'index.html' : url.pathname);
      if (!existsSync(file)) return route.fulfill({ status: 404, body: '' });
      return route.fulfill({ status: 200, contentType: CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream', body: readFileSync(file) });
    });
    await page.goto(`http://hosting.test/?domain=${encodeURIComponent(JSON.stringify(domain))}`);
    const main = page.locator('main');
    await main.getByRole('heading', { name: 'Barındırma ayarları', exact: true }).waitFor();

    assert.deepEqual(await main.locator('h3.ws-hosting-group-title').allTextContents(), SECTION_TITLES);

    // Section titles, checkboxes, fields and the proxy hint share one left edge.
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

    // Presets sit right under the cache input; the empty proxy state is one line.
    const cacheBox = await main.getByLabel('Statik dosya önbelleği (saniye)', { exact: true }).boundingBox();
    const presetBox = await main.getByRole('group', { name: 'Statik önbellek hızlı seçimleri' }).boundingBox();
    assert.ok(presetBox.y - (cacheBox.y + cacheBox.height) < 24, 'presets attached to the cache field');
    assert.ok((await main.locator('.ws-hosting-empty').boundingBox()).height < 48, 'empty proxy state is a single line');

    // Clean: the bar is a plain footer below the fold.
    const bar = main.locator('.ws-hosting-savebar');
    assert.equal(await bar.evaluate((node) => getComputedStyle(node).position), 'static');
    const save = main.getByRole('button', { name: 'Kaydet ve uygula', exact: true });
    assert.equal(await save.isDisabled(), true);

    // Edit through the real controls, including a cache preset and a header preset.
    await main.getByLabel('En büyük yükleme boyutu (MB)', { exact: true }).fill('64');
    await main.getByRole('button', { name: '1 gün', exact: true }).click();
    assert.equal(await main.getByLabel('Statik dosya önbelleği (saniye)', { exact: true }).inputValue(), '86400');
    await main.getByRole('button', { name: 'CORS başlıkları ekle', exact: true }).click();
    await main.getByRole('checkbox', { name: 'Sıkıştırma (gzip)' }).check();

    // Dirty: the bar sticks to the bottom of the viewport wherever the user is.
    assert.equal(await bar.getAttribute('data-hosting-savebar'), 'dirty');
    assert.equal(await bar.evaluate((node) => getComputedStyle(node).position), 'sticky');
    await page.evaluate(() => window.scrollTo(0, 0));
    const saveBox = await save.boundingBox();
    assert.ok(saveBox.y >= 0 && saveBox.y + saveBox.height <= 900, `save button visible at the top of the page (y=${saveBox.y})`);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight / 2));
    const midBox = await save.boundingBox();
    assert.ok(midBox.y >= 0 && midBox.y + midBox.height <= 900, 'save button visible mid-page');

    // Save: the outbound preview body equals what the unchanged model builds for the same edits.
    const base = createHostingForm(domain).values;
    const expected = hostingSettingsChanges(domain, { ...base, nginxSettings: { ...base.nginxSettings,
      clientMaxBodySizeMb: 64, staticAssetCacheSeconds: 86400, gzip: true, headers: applyNginxHeaderPreset([], 'cors') } });
    const before = requests.length;
    await save.click();
    // The preview is refused by the test route; the form reports it and sends nothing else.
    await main.locator('.ws-notice-error[role="alert"]').waitFor();
    const sent = requests.slice(before);
    assert.deepEqual(sent.map(({ method, path: url }) => `${method} ${url}`), ['GET /api/panel/domains/domain-a', 'POST /api/panel/domains/domain-a/update-preview']);
    assert.deepEqual(JSON.parse(sent[1].body), JSON.parse(JSON.stringify({ changes: expected })));

    // Cancel still discards the draft and the bar returns to its clean state.
    await main.getByRole('button', { name: 'Değişiklikleri iptal et', exact: true }).click();
    assert.equal(await bar.getAttribute('data-hosting-savebar'), 'clean');
    assert.equal(await main.getByLabel('En büyük yükleme boyutu (MB)', { exact: true }).inputValue(), '');

    // Narrow screen: no horizontal overflow, bar still reachable when dirty.
    await page.setViewportSize({ width: 390, height: 844 });
    await main.getByLabel('En büyük yükleme boyutu (MB)', { exact: true }).fill('32');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'no horizontal overflow at 390px');
    await page.evaluate(() => window.scrollTo(0, 0));
    const narrowBox = await save.boundingBox();
    assert.ok(narrowBox.y + narrowBox.height <= 844, 'save reachable on a narrow screen');
    assert.deepEqual(pageErrors, []);
  } finally {
    await browser?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
