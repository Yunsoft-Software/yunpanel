import { register } from 'node:module';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';

register('./jsx-loader.js', import.meta.url);

const {
  default: NginxSettingsFields,
  NGINX_HEADER_PRESETS,
  STATIC_CACHE_PRESETS,
  applyNginxHeaderPreset,
} = await import('../src/workspace/NginxSettingsFields.jsx');

const {
  JAMSTACK_FRAMEWORK_PRESETS,
  buildNginxSubPathLocationBlock,
  NginxSubPathProxyBuilder,
} = await import('../src/workspace/DomainHostingPanel.jsx');

const readSrc = (relPath) => readFile(new URL(`../src/${relPath}`, import.meta.url), 'utf8');

test('applyNginxHeaderPreset merges CORS, Security, and Immutable Cache headers with deduplication and 12-header boundary', () => {
  // 1. CORS preset
  const corsHeaders = applyNginxHeaderPreset([], 'cors');
  assert.equal(corsHeaders.length, 3);
  assert.deepEqual(
    corsHeaders.map((h) => [h.name, h.value, h.always]),
    [
      ['Access-Control-Allow-Origin', '*', true],
      ['Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS', true],
      ['Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With', true],
    ],
  );

  // 2. Deduplication (case-insensitive in-place update)
  const dedupedCors = applyNginxHeaderPreset(
    [{ name: 'access-control-allow-origin', value: 'https://app.example.com', always: false }],
    'cors',
  );
  assert.equal(dedupedCors.length, 3);
  assert.equal(dedupedCors[0].value, '*');

  // 3. Security preset merged on top of CORS
  const withSecurity = applyNginxHeaderPreset(corsHeaders, 'security');
  assert.equal(withSecurity.length, 7);
  assert.ok(withSecurity.some((h) => h.name === 'X-Frame-Options' && h.value === 'SAMEORIGIN'));
  assert.ok(withSecurity.some((h) => h.name === 'X-Content-Type-Options' && h.value === 'nosniff'));
  assert.ok(withSecurity.some((h) => h.name === 'Referrer-Policy' && h.value === 'strict-origin-when-cross-origin'));
  assert.ok(withSecurity.some((h) => h.name === 'Permissions-Policy' && h.value === 'camera=(), microphone=(), geolocation=()'));

  // 4. Immutable cache preset
  const withImmutable = applyNginxHeaderPreset(withSecurity, 'immutable_cache');
  assert.equal(withImmutable.length, 8);
  assert.ok(
    withImmutable.some(
      (h) => h.name === 'Cache-Control' && h.value === 'public, max-age=31536000, immutable',
    ),
  );

  // 5. No-cache preset respects existing Cache-Control header deduplication
  const noCacheFresh = applyNginxHeaderPreset([], 'no_cache');
  assert.equal(noCacheFresh.length, 1);
  assert.equal(noCacheFresh[0].name, 'Cache-Control');
  assert.equal(noCacheFresh[0].value, 'no-store, no-cache, must-revalidate');

  // 6. 12-header boundary enforcement
  const tenExisting = Array.from({ length: 10 }, (_, idx) => ({
    name: `X-Custom-${idx + 1}`,
    value: `val-${idx + 1}`,
    always: true,
  }));
  const bounded = applyNginxHeaderPreset(tenExisting, 'security');
  assert.equal(bounded.length, 12, 'Must never exceed 12 response headers');
  assert.equal(bounded[10].name, 'X-Frame-Options');
  assert.equal(bounded[11].name, 'X-Content-Type-Options');
  assert.ok(NGINX_HEADER_PRESETS.cors.length === 3);
  assert.ok(STATIC_CACHE_PRESETS.length === 4);
});

test('NginxSettingsFields renders all existing controls alongside JAMstack header and static cache preset buttons', () => {
  const staticMarkup = renderToStaticMarkup(
    createElement(NginxSettingsFields, {
      targetType: 'static',
      domainNames: ['example.com', 'www.example.com'],
      disabled: false,
      onChange() {},
      settings: {
        documentRoot: 'dist',
        preferredDomain: 'example.com',
        clientMaxBodySizeMb: 64,
        staticAssetCacheSeconds: 86400,
        indexFiles: ['index.html'],
        spaFallback: true,
        errorPages: { 404: '/404.html' },
        headers: [{ name: 'X-Custom', value: '1', always: true }],
      },
    }),
  );

  // Existing controls preserved
  for (const label of [
    'Web sunucusu ayarları',
    'Belge kökü',
    'Tercih edilen alan adı',
    'En büyük yükleme boyutu (MB)',
    'Statik dosya önbelleği (saniye)',
    'Başlangıç dosyaları',
    'Bulunamayan sayfalarda index.html kullan',
    'Özel hata sayfaları',
    'Özel yanıt başlıkları',
    'Yanıt başlığı ekle',
  ]) {
    assert.ok(staticMarkup.includes(label), `Expected NginxSettingsFields static markup to include "${label}"`);
  }

  // New static cache quick-fill buttons
  for (const label of [
    '1 saat',
    '1 gün',
    '30 gün',
    '1 yıl',
  ]) {
    assert.ok(staticMarkup.includes(label), `Expected static cache preset button "${label}"`);
  }

  // New JAMstack & security header preset buttons
  for (const label of [
    'CORS başlıkları ekle',
    'Güvenlik başlıkları (HSTS/XSS) ekle',
    'Immutable önbellek başlığı ekle',
  ]) {
    assert.ok(staticMarkup.includes(label), `Expected header preset button "${label}"`);
  }

  // Proxy target renders proxy timeout and websocket controls
  const proxyMarkup = renderToStaticMarkup(
    createElement(NginxSettingsFields, {
      targetType: 'proxy',
      domainNames: ['api.example.com'],
      disabled: false,
      onChange() {},
      settings: {
        clientMaxBodySizeMb: 32,
        proxyTimeoutSeconds: 120,
        websocket: true,
        headers: [],
      },
    }),
  );
  assert.ok(proxyMarkup.includes('Uygulama yanıt süresi (saniye)'));
  assert.ok(proxyMarkup.includes('WebSocket bağlantılarına izin ver'));
  assert.ok(proxyMarkup.includes('CORS başlıkları ekle'));
});

test('DomainHostingPanel sub-path reverse proxy builder generates valid Nginx location block and links to /docker', () => {
  const blockWithWs = buildNginxSubPathLocationBlock({
    path: '/api',
    innerPort: '3000',
    outerPort: '127.0.0.1:13000',
    websocket: true,
  });
  assert.match(blockWithWs, /location = \/api \{/);
  assert.match(blockWithWs, /location \^~ \/api\/ \{/);
  assert.match(blockWithWs, /proxy_pass http:\/\/127\.0\.0\.1:13000;/);
  assert.match(blockWithWs, /proxy_http_version 1\.1;/);
  assert.match(blockWithWs, /proxy_set_header Upgrade \$http_upgrade;/);
  assert.match(blockWithWs, /proxy_set_header Connection "upgrade";/);

  const blockWithoutWs = buildNginxSubPathLocationBlock({
    path: 'graphql',
    innerPort: '4000',
    outerPort: '14000',
    websocket: false,
  });
  assert.match(blockWithoutWs, /location = \/graphql \{/);
  assert.match(blockWithoutWs, /location \^~ \/graphql\/ \{/);
  assert.match(blockWithoutWs, /proxy_pass http:\/\/127\.0\.0\.1:14000;/);
  assert.doesNotMatch(blockWithoutWs, /Upgrade \$http_upgrade/);

  assert.ok(JAMSTACK_FRAMEWORK_PRESETS.length >= 7);
  for (const fw of ['Next.js', 'Astro', 'Vite', 'Nuxt', 'Remix', 'Node.js', 'Python']) {
    assert.ok(
      JAMSTACK_FRAMEWORK_PRESETS.some((item) => item.label === fw),
      `Framework preset "${fw}" must be defined`,
    );
  }

  const builderHtml = renderToStaticMarkup(
    createElement(
      MemoryRouter,
      null,
      createElement(NginxSubPathProxyBuilder, {
        domain: {
          id: 'dom-1',
          serverId: 'srv-1',
          primaryDomain: 'jamstack.example.com',
          target: { upstreamPort: 13000 },
        },
        isOwner: true,
        onChange: () => {},
        projects: [{
          id: '11111111-1111-4111-8111-111111111111',
          serverId: 'srv-1',
          projectName: 'api_stack',
          services: [{
            name: 'api',
            publishedPorts: [{ hostIp: '127.0.0.1', publishedPort: 13000, targetPort: 3000, protocol: 'tcp' }],
          }],
        }],
      }),
    ),
  );

  assert.ok(builderHtml.includes('Alt yol proxy kuralları'));
  assert.ok(builderHtml.includes('URL yolu'));
  assert.ok(builderHtml.includes('Docker projesi'));
  assert.ok(builderHtml.includes('Servis ve port'));
  assert.ok(builderHtml.includes('WebSocket bağlantıları'));
  assert.ok(builderHtml.includes('Docker projeleri'));
  assert.ok(builderHtml.includes('href="/docker"'));
  assert.ok(builderHtml.includes('127.0.0.1:13000'));
});

test('SiteDetailPage keeps Barındırma ayarları (hosting) and Alan adları ve yönlendirme (domains) one click away with tab names', async () => {
  const siteDetailSource = await readSrc('workspace/SiteDetailPage.jsx');
  const { SITE_TABS, siteQuickLinks } = await import('../src/workspace/site-model.js');
  const { siteNavigationModel } = await import('../src/workspace/ui/ux-model.js');
  const labels = Object.fromEntries(SITE_TABS);
  assert.equal(labels.hosting, 'Barındırma ayarları');
  assert.equal(labels.domains, 'Alan adları ve yönlendirme');
  // Hosting: Diğer araçlar menu and an overview quick link; domains: the primary "Alan adları ve SSL" tab.
  const model = siteNavigationModel(SITE_TABS, 'overview');
  assert.deepEqual(model.moreItems.filter((item) => item.key === 'hosting').map((item) => item.label), ['Barındırma ayarları']);
  assert.deepEqual(model.primary.find((entry) => entry.id === 'domains').items.map((item) => [item.key, item.label]),
    [['domains', 'Alan adları ve yönlendirme'], ['ssl', 'SSL/TLS sertifikaları']]);
  assert.ok(siteQuickLinks(SITE_TABS).some(([key, label]) => key === 'hosting' && label === 'Barındırma ayarları'));
  assert.match(siteDetailSource, /const quickLinks = siteQuickLinks\(tabs\);/);
  assert.doesNotMatch(siteDetailSource, /Web Sunucusu & Nginx|Alan Adları & Yönlendirme/);
});
