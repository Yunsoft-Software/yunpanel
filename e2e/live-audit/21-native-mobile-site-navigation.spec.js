import fs from 'node:fs';
import path from 'node:path';
import { test, expect, ORIGIN, manifest, ready, main } from './support.js';

test.beforeEach(async ({ context }) => {
  const dist = path.resolve('apps/web/dist');
  await context.route(url => url.origin === ORIGIN && !url.pathname.startsWith('/api/') && !url.pathname.startsWith('/tools/'), async route => {
    const url = new URL(route.request().url()), file = route.request().isNavigationRequest() ? path.join(dist, 'index.html') : path.join(dist, url.pathname);
    if (!file.startsWith(dist + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return route.continue();
    const contentType = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' }[path.extname(file)] ?? 'application/octet-stream';
    return route.fulfill({ body: fs.readFileSync(file), contentType, headers: { 'Cache-Control': 'no-store' } });
  });
});
function owned() {
  const m = manifest();
  if (process.env.YUNPANEL_AUDIT_LANE !== 'read') {
    if (!/^[a-f0-9]{64}$/.test(process.env.YUNPANEL_AUDIT_ACCEPTANCE_SHA ?? '') || !m.fixture?.createdDomainIds?.includes(m.fixture?.domainId)) throw new Error('Exact owned native source fixture required');
    return m.fixture;
  }
  const domainId = m.fixture?.domainId || m.existingPhpDomainId;
  if (!domainId) throw new Error('A configured Domain is required to audit site navigation');
  return { domainId, hostname: m.existingPhpDomain };
}
const siteNav = page => page.getByRole('navigation', { name: 'Site araçları', exact: true });
async function openTool(page, name) {
  const more = siteNav(page).getByRole('button', { name: /^Diğer araçlar/ });
  if (await more.getAttribute('aria-expanded') !== 'true') await more.click();
  await page.getByRole('menu', { name: 'Diğer araçlar', exact: true }).getByRole('menuitem', { name, exact: true }).click();
}
test('@native-ui mobile keyboard navigation preserves the return filter and asks before discarding an actual hosting draft', async ({ page }) => {
  const target = owned(), returnTo = '/websites?q=tenant'; await page.setViewportSize({ width: 390, height: 1000 });
  await ready(page, '/websites/' + target.domainId + '/hosting?returnTo=' + encodeURIComponent(returnTo));
  const body = page.getByLabel('En büyük yükleme boyutu (MB)', { exact: true }); await body.fill('2');
  await openTool(page, 'WordPress');
  const dialog = page.getByRole('dialog', { name: 'Kaydedilmemiş değişiklikler var' }); await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape'); await expect(dialog).toBeHidden();
  expect(new URL(page.url()).pathname).toBe('/websites/' + target.domainId + '/hosting'); await expect(body).toHaveValue('2');
  await openTool(page, 'WordPress');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Değişiklikleri bırak', exact: true }).click();
  await expect(page).toHaveURL(new RegExp('/websites/' + target.domainId + '/wordpress\\?'));
  expect(new URL(page.url()).searchParams.get('returnTo')).toBe(returnTo);
  // Keyboard: open the menu with ArrowDown, move with arrows, follow with Enter; Escape closes and returns focus.
  const more = siteNav(page).getByRole('button', { name: /^Diğer araçlar/ });
  await more.focus(); await page.keyboard.press('ArrowDown');
  const menu = page.getByRole('menu', { name: 'Diğer araçlar', exact: true }); await expect(menu).toBeVisible();
  await page.keyboard.press('Escape'); await expect(menu).toBeHidden(); await expect(more).toBeFocused();
  await more.focus(); await page.keyboard.press('ArrowDown');
  const php = menu.getByRole('menuitem', { name: 'PHP ayarları', exact: true });
  for (let step = 0; step < 20 && !(await php.evaluate(node => node === document.activeElement)); step++) await page.keyboard.press('ArrowDown');
  await expect(php).toBeFocused(); await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp('/websites/' + target.domainId + '/php\\?'));
  expect(new URL(page.url()).searchParams.get('returnTo')).toBe(returnTo);
  expect(page.auditTraffic.filter(item => item.method === 'PATCH' || item.path.endsWith('/stage') || item.path.endsWith('/activate'))).toEqual([]);
  expect(page.auditErrors).toEqual([]);
});
for (const width of [320, 390, 834, 1440]) {
  test('@native-ui site navigation keeps the actual form reachable and one canonical tool at width ' + width, async ({ page }) => {
    const target = owned(); await page.setViewportSize({ width, height: 1000 });
    await ready(page, '/websites/' + target.domainId + '/hosting');
    const nav = siteNav(page);
    await expect(nav.locator('.ws-site-nav-tab')).not.toHaveCount(0);
    expect(await nav.locator('.ws-site-nav-tab').count()).toBeLessThanOrEqual(7);
    expect((await nav.boundingBox()).height, 'Site navigation stays on one row').toBeLessThan(60);
    await expect(nav.locator('.ws-site-nav-more[data-active="true"]')).toHaveCount(1);
    await expect(nav.locator('[aria-current="page"]')).toHaveCount(0);
    const box = await main(page).getByRole('heading', { name: 'Barındırma ayarları', exact: true }).boundingBox();
    expect(box.y, 'The tool menu must not push the form below the first screen').toBeLessThan(850);
    await openTool(page, 'WordPress');
    await expect(page).toHaveURL(new RegExp('/websites/' + target.domainId + '/wordpress$'));
    await page.reload();
    if (width > 768) await expect(nav.locator('.ws-site-nav-more-current')).toHaveText('WordPress'); else await expect(nav.locator('.ws-site-nav-more-current')).toBeHidden();
    await openTool(page, 'Barındırma ayarları');
    await expect(page).toHaveURL(new RegExp('/websites/' + target.domainId + '/hosting$'));
    await expect(page.getByLabel('En büyük yükleme boyutu (MB)', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    expect(page.auditTraffic.filter(item => item.method === 'PATCH' || item.path.endsWith('/stage') || item.path.endsWith('/activate'))).toEqual([]);
    expect(page.auditErrors).toEqual([]);
  });
}
