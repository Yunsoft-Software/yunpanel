import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { navigationGroups, navigationItemActive, TOOLS_SETTINGS_GROUPS, commandEntries, groupSiteTabs, normalizePreferences, readPreferences, writePreferences, websiteCount, siteNavigationModel, SITE_PRIMARY_TABS } from '../src/workspace/ui/ux-model.js';
import { SITE_TABS, siteHref, selectedApplication } from '../src/workspace/site-model.js';
const menu = (manage, owner, reseller = false) => navigationGroups(manage, owner, reseller).flatMap((group) => group.items).map(([to]) => to);
const source = (path) => readFile(new URL(`../src/workspace/${path}`, import.meta.url), 'utf8');

test('Owner menu puts site tasks first in Plesk order, not runtime inventory', () => {
  assert.deepEqual(menu(true, true), ['/websites', '/mail', '/files', '/databases', '/statistics', '/customers', '/resellers', '/tools-settings']);
  assert.equal(navigationGroups(true, true)[0].items[0][1], 'Web Siteleri');
});
test('site manager gets the four scoped task entries without Owner tools', () => {
  assert.deepEqual(menu(true, false), ['/websites', '/mail', '/files', '/databases', '/statistics']);
});
test('reseller gets Müşterilerim and Sitelerim without changing the ordinary site-manager menu', () => {
  assert.deepEqual(menu(true, false, true), ['/customers', '/websites', '/mail', '/files', '/databases', '/statistics']);
  assert.equal(navigationGroups(true, false, true)[0].items[0][1], 'Müşterilerim');
  assert.equal(navigationGroups(true, false, true)[0].items[1][1], 'Sitelerim');
});
test('read-only states do not receive management or file handoff links', () => {
  assert.deepEqual(menu(false, false), ['/websites']);
  assert.deepEqual(menu(false, true), ['/websites', '/dashboard']);
});
test('mutating a returned menu does not change subsequent navigation', () => {
  navigationGroups(true, true)[0].items[0][1] = 'changed';
  assert.equal(navigationGroups(true, true)[0].items[0][1], 'Web Siteleri');
});
test('old Owner tools remain discoverable without promoting placeholders', () => {
  const links = TOOLS_SETTINGS_GROUPS.flatMap((group) => group.items).map(([to]) => to);
  for (const link of ['/servers', '/dashboard', '/docker', '/applications', '/domains', '/jobs', '/audit', '/settings/users']) assert.ok(links.includes(link), link);
  for (const link of ['/backups', '/statistics', '/subscriptions', '/service-plans']) assert.ok(!links.includes(link), link);
  assert.ok(Object.isFrozen(TOOLS_SETTINGS_GROUPS[0].items[0]));
});
test('nested legacy tool paths highlight Tools & Settings; Users and Docker Marketplace are distinct', () => {
  for (const path of ['/servers', '/settings', '/applications/new', '/jobs', '/audit']) assert.equal(navigationItemActive('/tools-settings', path), true);
  assert.equal(navigationItemActive('/tools-settings', '/docker'), false);
  assert.equal(navigationItemActive('/tools-settings', '/docker/one'), false);
  assert.equal(navigationItemActive('/docker', '/docker'), true);
  assert.equal(navigationItemActive('/docker', '/docker/one'), true);
  assert.equal(navigationItemActive('/tools-settings', '/settings/users'), false);
  assert.equal(navigationItemActive('/settings/users', '/settings/users'), true);
  assert.equal(navigationItemActive('/tools-settings', '/settings/users/detail'), false);
  assert.equal(navigationItemActive('/websites', '/websites/domain/files'), true);
  for (const path of ['/websites-other', null, '/webs']) assert.equal(navigationItemActive('/websites', path), false);
});
test('command search is Owner-aware and defaults to the restricted context', () => {
  for (const isOwner of [false, undefined]) {
    const entries = commandEntries({ canManage: true, isOwner });
    assert.ok(entries.some((entry) => entry.to === '/mail'));
    assert.ok(!entries.some((entry) => ['/servers', '/settings/users', '/tools-settings', '/docker'].includes(entry.to)));
  }
  assert.ok(commandEntries({ canManage: true, isOwner: true, query: 'Docker' }).some((entry) => entry.to === '/docker'));
  assert.ok(!commandEntries({ canManage: false, isOwner: true, query: 'Docker' }).some((entry) => entry.to === '/docker'));
  assert.ok(commandEntries({ canManage: true, isReseller: true, query: 'müşteri' }).some((entry) => entry.to === '/customers'));
  assert.ok(commandEntries({ canManage: true, isReseller: true, query: 'sitelerim' }).some((entry) => entry.to === '/websites'));
  assert.ok(!commandEntries({ canManage: true, isReseller: false, query: 'müşteri' }).some((entry) => entry.to === '/customers'));
});
test('Owner directory and sidebar search results are deduplicated by destination', () => {
  const entries = commandEntries({ canManage: true, isOwner: true });
  assert.equal(entries.filter((entry) => entry.to === '/settings/users').length, 1);
  assert.ok(commandEntries({ canManage: true, isOwner: true, query: 'müşteriler' }).some((entry) => entry.to === '/settings/users'));
});
test('domain navigation uses encoded Domain ID and preserves bounded search', () => {
  const entries = commandEntries({ domains: { status: 'ready', items: [{ id: 'id /?#', primaryDomain: 'example.test' }] }, query: 'example' });
  assert.equal(entries.find((entry) => entry.id.startsWith('domain:')).to, '/websites/id%20%2F%3F%23/overview');
  assert.equal(commandEntries({ query: 'a'.repeat(400) }).at(-1).to, `/websites?q=${'a'.repeat(253)}`);
  assert.equal(commandEntries({ domains: { status: 'forbidden', items: [{ id: 'secret', primaryDomain: 'secret.test' }] } }).some((entry) => entry.id === 'domain:secret'), false);
});
test('command search connects daily Turkish site tasks to direct site-scoped tools and blocks read-only', () => {
  const domains = { status: 'ready', items: [{ id: 'dom-1', primaryDomain: 'pilot.example.test' }] };
  for (const [term, expectedTab] of [
    ['yedek', 'backup'],
    ['dosya', 'files'],
    ['ssl', 'ssl'],
    ['posta', 'mail'],
    ['terminal', 'terminal'],
    ['veritabanı', 'databases'],
    ['dns', 'dns'],
    ['günlük', 'logs'],
    ['cron', 'cron'],
    ['kaynak', 'resources'],
    ['disk', 'resources'],
  ]) {
    const entries = commandEntries({ canManage: true, isCustomer: true, domains, query: term });
    const siteTaskIndex = entries.findIndex((entry) => entry.to === `/websites/dom-1/${expectedTab}`);
    const fallbackIndex = entries.findIndex((entry) => entry.id === 'search-all');
    assert.ok(siteTaskIndex >= 0, `Expected site task /websites/dom-1/${expectedTab} for query "${term}"`);
    assert.ok(siteTaskIndex < fallbackIndex, `Site task for "${term}" must appear before generic fallback`);

    // Read-only must NEVER get management site task routes
    const roEntries = commandEntries({ canManage: false, isOwner: false, domains, query: term });
    assert.equal(roEntries.some((entry) => entry.to === `/websites/dom-1/${expectedTab}`), false);
    assert.equal(roEntries.some((entry) => ['/backup', '/ssl', '/files', '/mail', '/databases', '/cron'].includes(entry.to)), false);
  }
});
test('command search never lets hostname or substring collisions hijack domain matches while scoping compound task queries', () => {
  const domains = {
    status: 'ready',
    items: [
      { id: 'dom-alpha', primaryDomain: 'alpha.example.test' },
      { id: 'dom-blog', primaryDomain: 'blog.example.com' },
      { id: 'dom-mail', primaryDomain: 'mail.example.com' },
      { id: 'dom-adblock', primaryDomain: 'adblock.test' },
    ],
  };

  for (const [query, expectedDomainId] of [
    ['blog.example.com', 'dom-blog'],
    ['blog', 'dom-blog'],
    ['mail.example.com', 'dom-mail'],
    ['adblock.test', 'dom-adblock'],
  ]) {
    const entries = commandEntries({ canManage: true, isOwner: true, domains, query });
    assert.equal(entries[0]?.id, `domain:${expectedDomainId}`, `Expected "${query}" to rank domain:${expectedDomainId} first, got ${JSON.stringify(entries.map((e) => e.id))}`);
    assert.equal(entries.some((entry) => entry.id.startsWith('domain-task:')), false, `Hostname/domain search "${query}" must not inject unrelated site tasks`);
  }

  // Compound domain + task queries scope strictly to the matching domain
  const blogBackup = commandEntries({ canManage: true, isOwner: true, domains, query: 'blog.example.com yedek' });
  const blogBackupTasks = blogBackup.filter((entry) => entry.id.startsWith('domain-task:'));
  assert.deepEqual(blogBackupTasks.map((entry) => entry.to), ['/websites/dom-blog/backup']);

  const alphaSsl = commandEntries({ canManage: true, isCustomer: true, domains, query: 'alpha ssl' });
  const alphaSslTasks = alphaSsl.filter((entry) => entry.id.startsWith('domain-task:'));
  assert.deepEqual(alphaSslTasks.map((entry) => entry.to), ['/websites/dom-alpha/ssl']);
});
test('site tools follow three task families and expose DNS, Git, logs and site resources', () => {
  const groups = groupSiteTabs(SITE_TABS);
  assert.deepEqual(groups.map((group) => group.id), ['dashboard', 'hosting', 'mail']);
  assert.deepEqual(groups[0].tabs.map(([key]) => key), ['overview', 'files', 'databases', 'resources', 'ssl', 'node', 'php', 'wordpress', 'deploy', 'logs', 'analytics', 'backup']);
  assert.deepEqual(groups[1].tabs.map(([key]) => key), ['hosting', 'dns', 'settings', 'domains', 'access', 'terminal', 'cron']);
  assert.deepEqual(groups[2].tabs.map(([key]) => key), ['mail']);
});
test('unsupported runtime tools are not invented; unknown implemented tabs remain reachable', () => {
  const filtered = SITE_TABS.filter(([key]) => !['node', 'deploy', 'terminal', 'mail'].includes(key));
  const groups = groupSiteTabs(filtered);
  assert.equal(groups.some((group) => group.id === 'mail'), false);
  assert.equal(groups.flatMap((group) => group.tabs).some(([key]) => key === 'node'), false);
  assert.equal(groupSiteTabs([...filtered, ['custom', 'Installed tool']]).at(-1).tabs[0][0], 'custom');
});
test('every supported old site URL remains stable and hosting has its own URL', () => {
  for (const key of ['overview', 'resources', 'node', 'deploy', 'domains', 'dns', 'ssl', 'files', 'databases', 'mail', 'logs', 'terminal', 'settings', 'hosting']) {
    assert.equal(siteHref('domain-a', key), `/websites/domain-a/${key}`);
  }
  assert.equal(siteHref('domain/a', 'bogus'), '/websites/domain%2Fa/overview');
});
test('legacy application matching retains same-server and explicit target safety', () => {
  const domain = { targetType: 'proxy', serverId: 'local', target: { upstreamPort: 3000 } };
  const apps = [{ id: 'one', serverId: 'local', type: 'node', runtime: { port: 3000 } }, { id: 'two', serverId: 'remote', type: 'node', runtime: { port: 3000 } }];
  assert.equal(selectedApplication(domain, apps, null).id, 'one');
  assert.equal(selectedApplication(domain, apps, 'two'), null);
});
test('appearance preferences and unknown site counts keep their contract', () => {
  assert.deepEqual(normalizePreferences({ theme: 'dark', density: 'compact' }), { theme: 'dark', density: 'compact' });
  assert.deepEqual(readPreferences({ getItem() { throw Error('blocked'); } }), { theme: 'dark', density: 'comfortable' });
  assert.equal(writePreferences({ setItem() { throw Error('blocked'); } }, {}), false);
  assert.equal(websiteCount({ status: 'loading', items: [] }), null);
  assert.equal(websiteCount({ status: 'ready', items: [{ id: 'one' }, { id: 'one' }] }), 1);
});
test('source: home is websites, legacy URLs and Owner guards stay mounted', async () => {
  const app = await source('WorkspaceApp.jsx');
  assert.match(app, /index: true, element: <Navigate to="\/websites" replace/);
  assert.match(app, /path: 'tools-settings', element: owner\(<ToolsSettingsPage \/>\)/);
  for (const path of ['dashboard', 'applications', 'domains', 'servers', 'settings', 'settings/users', 'backups', 'customers', 'mail/:mailDomainId', 'websites/:websiteId/:tab?']) assert.ok(app.includes(`path: '${path}'`), path);
  assert.match(app, /path: 'customers', element: <CustomersRoute \/>/);
  assert.match(app, /function ResellerRoute/);
  for (const tool of ['mail', 'databases']) assert.ok(app.includes(`manage(<GlobalSiteTool tool="${tool}"`));
  assert.match(app, /return isOwner \? ownerView : <SiteToolEntryPage tool=\{tool\}/);
});
test('source: global chooser does not render server mail/database consoles', async () => {
  const page = await source('SiteToolEntryPage.jsx');
  assert.match(page, /<Navigate to=\{entry.target.href\} replace/);
  assert.match(page, /params.has\('site'\)/);
  assert.doesNotMatch(page, /MailDomainsPage|DatabasesPage|panelRequest|fetch\(|localStorage/);
});
test('source: command palette uses actual Owner context and sidebar omits appearance disclosure in favor of topbar theme toggle', async () => {
  const layout = await source('WorkspaceLayout.jsx');
  assert.match(layout, /<CommandPalette[^>]+isOwner=\{isOwner\}[^>]+isReseller=\{isReseller\}/);
  assert.doesNotMatch(layout, /<details className="ws-appearance">|<Preferences \/>/);
  assert.match(layout, /className="ws-theme-toggle ws-icon-btn"/);
  assert.match(layout, /inert=\{narrow && !menuOpen\}/);
  const palette = await source('ui/CommandPalette.jsx');
  assert.match(palette, /commandEntries\(\{ query, canManage, isOwner, isReseller(?:, isCustomer)?, domains \}\)/);
});
test('site navigation keeps at most seven primary tabs and puts every other allowed tool in one menu', () => {
  const model = siteNavigationModel(SITE_TABS, 'overview');
  assert.ok(model.primary.length <= 7);
  assert.deepEqual(model.primary.map((entry) => entry.label), ['Genel bakış', 'Dosyalar', 'Veritabanları', 'Alan adları ve SSL', 'E-posta', 'Yedekleme']);
  assert.deepEqual(model.primary.find((entry) => entry.id === 'domains').items.map((item) => item.key), ['domains', 'ssl']);
  assert.deepEqual(model.moreItems.map((item) => item.key).sort(), ['access', 'analytics', 'cron', 'deploy', 'dns', 'hosting', 'logs', 'node', 'php', 'resources', 'settings', 'terminal', 'wordpress'].sort());
  // Every allowed tab is reachable exactly once, through a tab, a combined tab or the menu.
  const reachable = [...model.primary.flatMap((entry) => entry.items.map((item) => item.key)), ...model.moreItems.map((item) => item.key)];
  assert.deepEqual([...reachable].sort(), SITE_TABS.map(([key]) => key).sort());
  assert.equal(new Set(reachable).size, reachable.length);
  assert.equal(Object.isFrozen(SITE_PRIMARY_TABS[0]), true);
});
test('active tool inside the menu marks the menu; combined domains and SSL tab exposes both tools', () => {
  const hosting = siteNavigationModel(SITE_TABS, 'hosting');
  assert.equal(hosting.moreActive.key, 'hosting');
  assert.equal(hosting.moreActive.label, 'Barındırma ayarları');
  assert.equal(hosting.primary.some((entry) => entry.active), false);
  assert.equal(hosting.subTabs, null);
  const ssl = siteNavigationModel(SITE_TABS, 'ssl');
  assert.equal(ssl.moreActive, null);
  assert.equal(ssl.primary.find((entry) => entry.active).id, 'domains');
  assert.deepEqual(ssl.subTabs.items.map((item) => [item.key, item.label, item.active]), [['domains', 'Alan adları ve yönlendirme', false], ['ssl', 'SSL/TLS sertifikaları', true]]);
});
test('site navigation never invents tools the runtime or role does not allow', () => {
  const readOnly = SITE_TABS.filter(([key]) => ['overview', 'resources', 'hosting', 'domains', 'dns', 'ssl', 'logs', 'settings'].includes(key));
  const model = siteNavigationModel(readOnly, 'overview');
  assert.deepEqual(model.primary.map((entry) => entry.id), ['overview', 'domains']);
  assert.deepEqual(model.moreItems.map((item) => item.key), ['hosting', 'dns', 'logs', 'resources', 'settings']);
  const sslOnly = siteNavigationModel([['overview', 'Genel bakış'], ['ssl', 'SSL/TLS sertifikaları']], 'ssl');
  assert.deepEqual(sslOnly.primary.map((entry) => [entry.label, entry.key]), [['Genel bakış', 'overview'], ['SSL/TLS sertifikaları', 'ssl']]);
  assert.equal(sslOnly.subTabs, null);
  assert.equal(sslOnly.moreItems.length, 0);
  const custom = siteNavigationModel([...readOnly, ['custom', 'Kurulu araç']], 'custom');
  assert.deepEqual(custom.more.at(-1), { id: 'extensions', label: 'Ek araçlar', items: [{ key: 'custom', label: 'Kurulu araç', active: true }] });
});
test('site tab names are sentence case and match the overview and menu', () => {
  const labels = Object.fromEntries(SITE_TABS);
  assert.equal(labels.overview, 'Genel bakış');
  assert.equal(labels.hosting, 'Barındırma ayarları');
  assert.equal(labels.domains, 'Alan adları ve yönlendirme');
  assert.equal(labels.php, 'PHP ayarları');
  assert.equal(labels.ssl, 'SSL/TLS sertifikaları');
  assert.equal(labels.access, 'Erişim hesapları');
  assert.equal(labels.cron, 'Zamanlanmış görevler');
  assert.equal(labels.backup, 'Yedekleme ve geri yükleme');
  assert.equal(labels.resources, 'Site kaynakları');
  assert.equal(labels.settings, 'Site ayarları');
  assert.equal(labels.mail, 'E-posta');
});
test('source: site navigation is one tab row plus an accessible menu without native dialogs', async () => {
  const nav = await source('ui/SiteNavigation.jsx');
  assert.match(nav, /<nav className="ws-plesk-site-navigation" aria-label="Site araçları">/);
  assert.match(nav, /siteNavigationModel\(tabs, activeTab\)/);
  assert.match(nav, /aria-haspopup="menu" aria-expanded=\{open\}/);
  assert.match(nav, /role="menu"/);
  assert.match(nav, /role="menuitem"/);
  for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End', 'Escape', 'Tab']) assert.ok(nav.includes(`'${key}'`) || nav.includes(`${key}:`), key);
  assert.match(nav, /addEventListener\('pointerdown', outside\)/);
  assert.match(nav, /siteHref\(domainId, (?:entry|tab)\.key\)/);
  assert.doesNotMatch(nav, /\b(?:alert|confirm|prompt)\(|<select/);
  const css = await source('ui/plesk-navigation.css');
  assert.match(css, /nav\.ws-plesk-site-navigation \{[\s\S]*?flex-wrap: nowrap !important;[\s\S]*?overflow: visible !important;/);
  assert.match(css, /@media \(max-width: 768px\) \{[\s\S]*?\.ws-site-nav-tabs \{[\s\S]*?flex-wrap: nowrap;[\s\S]*?overflow-x: auto;/);
  assert.doesNotMatch(css, /#[a-f0-9]{3,8}\b|font-family:|--ws-[\w-]+\s*:/i);
});
test('source: status summary and quick links precede recovery; file engine and scope are preserved', async () => {
  const page = await source('SiteDetailPage.jsx');
  const overview = page.slice(page.indexOf("{tab === 'overview' && <>"));
  assert.ok(overview.indexOf('<SiteStatusSummary') < overview.indexOf('title="Hızlı erişim"'));
  assert.ok(overview.indexOf('title="Hızlı erişim"') < overview.indexOf('<Section title="Yayın bilgileri"'));
  assert.ok(overview.indexOf('<Section title="Yayın bilgileri"') < overview.indexOf('<ProvisioningRecoveryPanel '));
  assert.doesNotMatch(page, /"Site araçları"|yp-plesk-tool-groups|Web Sunucusu & Nginx|Alan Adları & Yönlendirme/);
  assert.ok(page.includes("tab === 'hosting'"));
  assert.match(page, /<SiteFilesPanel domainId=\{domain.id\}/);
  assert.match(page, /target=\{\{ scope: 'site', websiteId: domain.websiteId \}\}/);
  assert.match(page, /\['resources', 'databases', 'mail'\]\.includes\(tab\)/);
  const settings = page.slice(page.indexOf("{tab === 'settings'"));
  assert.ok(settings.indexOf('<summary>Teknik kayıt kimlikleri</summary>') < settings.indexOf("['Alan adı kimliği'"));
});
