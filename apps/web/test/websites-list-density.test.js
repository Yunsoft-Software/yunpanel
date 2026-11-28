import { register } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';

register('./jsx-loader.js', import.meta.url);

const { domainTreeRows } = await import('../src/domain-tree.js');
const { createWebsiteTaskResolver } = await import('../src/workspace/website-task-model.js');
const { default: WebsiteTaskCard, sslBadge } = await import('../src/workspace/WebsiteTaskCard.jsx');

const SERVER_ID = 'srv-local';
const DAY = 24 * 60 * 60 * 1000;
const validIn = (days) => new Date(Date.now() + days * DAY - 60 * 60 * 1000).toISOString();
const expiryTitle = (iso) => `Sertifika bitiş tarihi: ${new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' }).format(Date.parse(iso))}`;

const certificates = [
  { id: 'c-long', state: 'active', validTo: validIn(42) },
  { id: 'c-warn', state: 'active', validTo: validIn(20) },
  { id: 'c-danger', state: 'active', validTo: validIn(5) },
];
const domains = [
  { id: 'd-root', serverId: SERVER_ID, websiteId: 'w-root', primaryDomain: 'ornek.test', parentDomainId: null, aliases: [], state: 'active', targetType: 'proxy', certificateId: 'c-long', httpsMode: 'managed' },
  { id: 'd-blog', serverId: SERVER_ID, websiteId: 'w-blog', primaryDomain: 'blog.ornek.test', parentDomainId: 'd-root', aliases: [], state: 'active', targetType: 'proxy', certificateId: 'c-warn', httpsMode: 'managed' },
  { id: 'd-shop', serverId: SERVER_ID, websiteId: 'w-shop', primaryDomain: 'magaza.test', parentDomainId: null, aliases: [], state: 'active', targetType: 'proxy', certificateId: 'c-danger', httpsMode: 'managed' },
  { id: 'd-off', serverId: SERVER_ID, websiteId: 'w-off', primaryDomain: 'duz.test', parentDomainId: null, aliases: [], state: 'active', targetType: 'static', httpsMode: 'off' },
  { id: 'd-susp', serverId: SERVER_ID, websiteId: 'w-susp', primaryDomain: 'askida.test', parentDomainId: null, aliases: [], state: 'suspended', targetType: 'proxy', httpsMode: 'off' },
  { id: 'd-draft', serverId: SERVER_ID, websiteId: 'w-draft', primaryDomain: 'taslak.test', parentDomainId: null, aliases: [], state: 'draft', targetType: 'proxy', httpsMode: 'off' },
];
const websites = domains.map((domain) => ({ id: domain.websiteId, serverId: SERVER_ID, runtimeType: 'php', applicationId: `a-${domain.id}` }));
const applications = domains.map((domain) => ({ id: `a-${domain.id}`, serverId: SERVER_ID, type: 'php', name: `${domain.primaryDomain} uygulaması` }));
const resolveTasks = createWebsiteTaskResolver({
  domains: { status: 'ready', items: domains },
  websites: { status: 'ready', items: websites },
  applications: { status: 'ready', items: applications },
  canManage: true,
  isOwner: true,
});
const rows = domainTreeRows(domains, { flattenSubdomains: true });

function renderCard(domainId) {
  const row = rows.find((item) => item.domain.id === domainId);
  return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(WebsiteTaskCard, {
    row, tasks: resolveTasks(domainId), certificates: { status: 'ready', items: certificates }, filtering: false, onToggle: () => {},
  })));
}
function parts(html) {
  const status = html.slice(html.indexOf('class="ws-website-task-status"'), html.indexOf('</header>'));
  const drawerStart = html.indexOf('class="yp-plesk-drawer"');
  return { status, beforeDrawer: html.slice(0, drawerStart), drawerTag: html.slice(html.lastIndexOf('<div', drawerStart), html.indexOf('>', drawerStart) + 1), drawer: html.slice(drawerStart) };
}
/** Row actions in the collapsed header; the sub-domain hierarchy expander is navigation, not a row action. */
function collapsedActions(status) {
  const controls = status.match(/<(a|button)\b[^>]*>/g) ?? [];
  return controls.filter((tag) => !tag.includes('ws-website-subdomains-toggle'));
}

test('collapsed rows show at most 3 actions: primary or open-site, Yönet and the tools toggle', () => {
  for (const id of ['d-root', 'd-blog', 'd-shop', 'd-off', 'd-susp', 'd-draft']) {
    const html = renderCard(id);
    const { status, beforeDrawer } = parts(html);
    const actions = collapsedActions(status);
    assert.ok(actions.length <= 3, `${id}: ${actions.length} collapsed actions`);
    assert.ok(actions.some((tag) => tag.includes('site genel bakışını aç')), `${id}: Yönet stays in the row`);
    assert.ok(actions.some((tag) => tag.includes('ws-website-task-toggle') && tag.includes('aria-expanded="false"')), `${id}: tools toggle is in the header`);
    for (const label of ['Dosya yöneticisi', 'Veritabanları', 'SSL/TLS sertifikaları', 'DNS', 'WordPress', 'altında alan adı ekle']) {
      assert.doesNotMatch(beforeDrawer, new RegExp(label), `${id}: ${label} must not be outside the tools drawer`);
    }
  }
  assert.ok(collapsedActions(parts(renderCard('d-root')).status).some((tag) => tag.includes('sitesini yeni sekmede aç')));
  assert.ok(collapsedActions(parts(renderCard('d-susp')).status).some((tag) => tag.includes('quickResume=1')));
  assert.ok(collapsedActions(parts(renderCard('d-draft')).status).some((tag) => tag.includes('Kuruluma devam et')));
});

test('sub-domain hierarchy expander stays beside the row actions', () => {
  const { status } = parts(renderCard('d-root'));
  assert.match(status, /class="ws-subdomain-count-pill"[^>]*>1 alt alan</);
  assert.match(status, /class="[^"]*ws-website-subdomains-toggle[^"]*"[^>]*aria-expanded="true"[^>]*aria-label="ornek\.test · 1 alt alan adını daralt"/);
});

test('shortcuts remain reachable in the toggle-controlled drawer with the same destinations and disabled reasons', () => {
  const html = renderCard('d-root');
  const { status, drawerTag, drawer } = parts(html);
  const controls = status.match(/aria-controls="([^"]+)"/)[1];
  assert.match(drawerTag, new RegExp(`id="${controls}"`));
  assert.match(drawerTag, /hidden=""/);
  assert.match(drawer, /<nav class="ws-website-task-quick" aria-label="ornek\.test hızlı araçlar">/);
  for (const [key, label] of [['files', 'Dosya yöneticisi'], ['databases', 'Veritabanları'], ['ssl', 'SSL/TLS sertifikaları'], ['dns', 'DNS'], ['wordpress', 'WordPress']]) {
    assert.match(drawer, new RegExp(`aria-label="ornek\\.test · ${label.replace('/', '\\/')}" href="/websites/d-root/${key}"`));
  }
  assert.match(drawer, /aria-label="ornek\.test altında alan adı ekle" title="Alt alan adı ekle" href="\/websites\/new\?parent=d-root"/);
  // Draft rows keep the disabled file manager with its reason, only moved into the drawer.
  const draft = parts(renderCard('d-draft')).drawer;
  assert.match(draft, /<button[^>]*disabled=""[^>]*aria-label="taslak\.test · Dosya yöneticisi"[^>]*aria-describedby="[^"]+-files"/);
  assert.match(draft, /İlk yayın tamamlandıktan sonra açılır\./);
});

test('SSL badge says "SSL · N gün", carries the expiry date and changes tone at 30 and 7 days', () => {
  const cases = [['d-root', 'c-long', 42, 'ws-badge-good'], ['d-blog', 'c-warn', 20, 'ws-badge-warn'], ['d-shop', 'c-danger', 5, 'ws-badge-bad']];
  for (const [id, certId, days, tone] of cases) {
    const { status } = parts(renderCard(id));
    const title = expiryTitle(certificates.find((cert) => cert.id === certId).validTo);
    assert.match(status, new RegExp(`<span class="ws-website-task-ssl" title="${title}"><span class="ws-badge ${tone}"><span aria-hidden="true"></span>SSL · ${days} gün</span><span class="ws-sr-only">${title}</span></span>`));
  }
  assert.match(parts(renderCard('d-off')).status, /<span class="ws-website-task-ssl"><span class="ws-badge ws-badge-neutral"><span aria-hidden="true"><\/span>SSL kapalı<\/span>/);
  assert.equal(sslBadge({ state: 'active', days: 31, certificate: { validTo: validIn(31) } }).state, 'active');
  assert.equal(sslBadge({ state: 'warning', days: 30, certificate: { validTo: validIn(30) } }).state, 'warning');
  assert.equal(sslBadge({ state: 'warning', days: 29, certificate: { validTo: validIn(29) } }).state, 'warning');
  assert.equal(sslBadge({ state: 'warning', days: 7, certificate: { validTo: validIn(7) } }).state, 'warning');
  assert.equal(sslBadge({ state: 'warning', days: 6, certificate: { validTo: validIn(6) } }).state, 'error');
  assert.deepEqual(sslBadge({ state: 'unknown', label: 'SSL bilgisi alınamadı' }), { state: 'unknown', label: 'SSL bilgisi alınamadı', title: undefined });
});

test('row buttons use sentence case', () => {
  const html = rows.map((row) => renderCard(row.domain.id)).join('');
  assert.match(html, />Yayını etkinleştir</);
  assert.doesNotMatch(html, /Yayını Etkinleştir|Dosya Yöneticisi|SSL\/TLS Sertifikaları/);
});
