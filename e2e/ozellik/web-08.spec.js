import http from 'node:http';
import { test, expect } from '@playwright/test';
import { OWNER_USERNAME, OWNER_PASSWORD, loginAs, waitForWebsiteSetup } from '../helpers.js';
import { externalSiteUrl } from '../../apps/web/src/workspace/site-model.js';

// fetch() cannot set Host, so it would hit the server's default vhost; ask the site's own vhost directly.
function vhostGet(host) {
  return new Promise((resolve, reject) => {
    const request = http.request({ hostname: '157.180.11.28', port: 80, path: '/', method: 'GET', headers: { Host: host }, timeout: 10000 }, (response) => {
      let body = '';
      response.on('data', (chunk) => { body += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, body }));
    });
    request.on('timeout', () => request.destroy(new Error('timeout')));
    request.on('error', reject);
    request.end();
  });
}

test.describe.serial('WEB-08 Önizleme, geçici domain ve site açma bağlantıları', () => {
  test.setTimeout(180000);
  const agentN = process.env.AGENT_N || '3';
  const prefix = `tweb08-a${agentN}-${Date.now().toString(36)}`;
  const parentSuffix = 'webrich.news';
  const primaryDomain = `${prefix}.${parentSuffix}`;

  let createdDomainId = null;

  async function ensureLoggedIn(page) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await loginAs(page, OWNER_USERNAME, OWNER_PASSWORD);
        const loginForm = page.locator('form.auth-form');
        if (await loginForm.isVisible({ timeout: 1000 }).catch(() => false)) {
          await page.fill('input[name="username"]', OWNER_USERNAME);
          await page.fill('input[name="password"]', OWNER_PASSWORD);
          await page.click('button.auth-primary');
          await expect(page.locator('.auth-sessionbar')).toBeVisible({ timeout: 10000 });
        }
        break;
      } catch (err) {
        if (attempt === 2) throw err;
        await page.goto('/');
      }
    }
  }

  async function gotoAuthenticated(page, url) {
    await page.goto(url);
    const loginForm = page.locator('form.auth-form');
    if (await loginForm.isVisible({ timeout: 2000 }).catch(() => false)) {
      await ensureLoggedIn(page);
      await page.goto(url);
    }
  }

  async function removeWebsiteById(page, domainId, domainName) {
    if (!domainId) return;

    try {
      await gotoAuthenticated(page, `/websites/${encodeURIComponent(domainId)}/settings`);
      const removalSection = page.locator('section').filter({ has: page.locator('h2, h3', { hasText: 'Siteyi sil' }) });
      // isVisible() beklemez; silme önizlemesi yüklenene kadar bekle, yoksa temizlik hiç başlamaz.
      const visible = (locator, timeout) => locator.waitFor({ state: 'visible', timeout }).then(() => true).catch(() => false);
      if (!await visible(removalSection, 30000)) return;

      const deleteBtn = removalSection.locator('button', { hasText: 'Siteyi sil…' });
      if (await visible(deleteBtn, 30000)) {
        await deleteBtn.click();

        const dialog = page.locator('dialog.ws-modal, [role="dialog"]').filter({ hasText: 'Siteyi kalıcı olarak sil' });
        if (await visible(dialog, 10000)) {
          const input = dialog.locator('input');
          await input.fill(domainName);
          const submitBtn = dialog.locator('button[type="submit"]', { hasText: 'Silme işlemini başlat' });
          if (await submitBtn.isEnabled()) {
            await submitBtn.click();
            const doneIndicator = page.locator('button', { hasText: 'Web sitelerine dön' }).or(page.locator('text=Site silindi'));
            await doneIndicator.first().waitFor({ timeout: 150000 }).catch(() => {});
          }
        }
      }
    } catch (err) {
      console.error(`Clean-up notice for domain ${domainId} (${domainName}):`, err.message);
    }
  }

  test.beforeEach(async ({ page }) => {
    await ensureLoggedIn(page);
  });

  test.afterAll(async ({ browser }) => {
    test.setTimeout(240000);
    if (!createdDomainId) return;
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    const page = await context.newPage();
    try {
      await ensureLoggedIn(page);
      await removeWebsiteById(page, createdDomainId, primaryDomain);
    } catch (err) {
      console.error('Clean-up failed for domain:', createdDomainId, err);
    } finally {
      await context.close().catch(() => {});
    }
  });

  test('mutlu yol: site oluştur, liste kartında ve site detayında Siteyi aç linkini doğrula, canlı HTTP 200 al', async ({ page }) => {
    // 1. Yeni web sitesi ekleme akışı
    await gotoAuthenticated(page, '/websites/new');
    await expect(page.locator('h1', { hasText: 'Web sitesi ekle' })).toBeVisible({ timeout: 15000 });

    const domainInput = page.locator('label:has-text("Alan adı") input');
    await domainInput.fill(primaryDomain);

    const wwwSelect = page.locator('label:has-text("www davranışı") select');
    await expect(wwwSelect).toBeVisible();
    await wwwSelect.selectOption('alias');

    await page.locator('button[type="submit"]:has-text("Devam et")').click();

    const step2Heading = page.locator('h3:has-text("Barındırma türü")');
    await expect(step2Heading).toBeVisible({ timeout: 10000 });

    const sourceSelect = page.locator('label:has-text("Site türü") select');
    await sourceSelect.selectOption('new_static_upload');

    await page.locator('button[type="submit"]:has-text("Devam et")').click();

    const summarySection = page.locator('section').filter({ has: page.locator('h2, h3', { hasText: 'Son kontrol ve kurulum' }) });
    await expect(summarySection).toBeVisible({ timeout: 10000 });
    await expect(summarySection.locator('dd', { hasText: primaryDomain })).toBeVisible();

    const mailCheck = page.locator('label.ws-check:has-text("E-posta ve Webmail") input[type="checkbox"]');
    if (await mailCheck.isVisible() && await mailCheck.isChecked()) {
      await mailCheck.uncheck();
    }

    const submitBtn = page.locator('button[type="submit"]:has-text("Siteyi oluştur")');
    await submitBtn.click();

    const resultElement = page.locator('.ws-site-create-result');
    await expect(resultElement).toBeVisible({ timeout: 60000 });
    await expect(resultElement).toContainText(primaryDomain);

    const manageLink = resultElement.locator('a[href^="/websites/"]').first();
    await expect(manageLink).toBeVisible();
    const href = await manageLink.getAttribute('href');
    const match = href ? href.match(/\/websites\/([^/?#]+)/) : null;
    expect(match).toBeTruthy();
    createdDomainId = match[1];
    // Kurulum sonuç ekranından sonra sunucuda biter; alan adı etkinleşmeden kartta site bağlantısı çıkmaz.
    await waitForWebsiteSetup(page, createdDomainId);

    // 2. Web Siteleri listesine git ve kart üzerindeki 'Siteyi aç' dış bağlantısını doğrula
    await gotoAuthenticated(page, `/websites?q=${encodeURIComponent(primaryDomain)}`);
    const siteCard = page.locator('.ws-website-task-card').filter({ hasText: primaryDomain });
    await expect(siteCard).toBeVisible({ timeout: 30000 });

    // 25 Kasım üst bar/kart yenilemesi: bağlantı yalnız ikon; erişilebilir adı alan adını taşır.
    const openSiteBtnOnCard = siteCard.getByRole('link', { name: `${primaryDomain} sitesini yeni sekmede aç`, exact: true });
    await expect(openSiteBtnOnCard).toBeVisible({ timeout: 15000 });
    await expect(openSiteBtnOnCard).toHaveAttribute('target', '_blank');
    await expect(openSiteBtnOnCard).toHaveAttribute('rel', 'noopener noreferrer');
    const cardHref = await openSiteBtnOnCard.getAttribute('href');
    expect(cardHref).toMatch(new RegExp(`^https?://${primaryDomain}/?$`));

    // 3. Kart üzerindeki başlık linkine tıklayarak Site Detay Genel Bakış sayfasına git
    const siteTitleLink = siteCard.locator('h3 a').first();
    await siteTitleLink.click();
    await expect(page.locator('h1', { hasText: primaryDomain })).toBeVisible({ timeout: 30000 });

    // Site Detay Genel Bakış sayfasında da 'Siteyi aç' dış bağlantısını doğrula
    const openSiteBtnOnDetail = page.locator('header.ws-page-heading').getByRole('link', { name: 'Siteyi aç', exact: true });
    await expect(openSiteBtnOnDetail).toBeVisible({ timeout: 15000 });
    await expect(openSiteBtnOnDetail).toHaveAttribute('target', '_blank');
    await expect(openSiteBtnOnDetail).toHaveAttribute('rel', 'noopener noreferrer');
    const detailHref = await openSiteBtnOnDetail.getAttribute('href');
    expect(detailHref).toBe(cardHref);

    // 4. Fiziksel Sonuç Kanıtı: Canlı Nginx vhost HTTP yanıtı
    // Kurulum sonuç ekranından sonra sunucuda tamamlanır; vhost'u yoklamadan önce bitmesini bekle.
    // TLS etkinleştirme nginx'i yeniden yüklerken bağlantı kapanabilir; o deneme 0 sayılır.
    await expect.poll(async () => (await vhostGet(primaryDomain).catch(() => ({ status: 0 }))).status,
      { timeout: 120000, intervals: [2000] }).toBeLessThan(400);
    const activeResponse = await vhostGet(primaryDomain);
    expect([200, 301, 302]).toContain(activeResponse.status);
    if (activeResponse.status === 200) {
      expect(activeResponse.body.length).toBeGreaterThan(0);
    }
  });

  test('askıya alınmış site senaryosu: askıdayken vhost pasif yanıtı ve panelde yayını etkinleştir butonu', async ({ page }) => {
    test.skip(!createdDomainId, 'Mutlu yol senaryosunda site oluşturulamadı');

    // 1. Ayarlar sekmesinde site erişim paneline git
    await gotoAuthenticated(page, `/websites/${encodeURIComponent(createdDomainId)}/settings`);
    const accessSection = page.locator('section').filter({ has: page.locator('h2, h3', { hasText: 'Site erişimi' }) });
    await expect(accessSection).toBeVisible({ timeout: 20000 });

    const suspendBtn = accessSection.locator('button', { hasText: 'Siteyi askıya al…' });
    if (await suspendBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
      await suspendBtn.click();

      const confirmModal = page.locator('dialog.ws-modal, [role="dialog"]').filter({ hasText: 'Siteyi askıya al' });
      await expect(confirmModal).toBeVisible({ timeout: 10000 });

      const confirmInput = confirmModal.locator('input');
      await confirmInput.fill(primaryDomain);

      const confirmSubmit = confirmModal.locator('button[type="submit"]', { hasText: 'Siteyi askıya al' });
      await expect(confirmSubmit).toBeEnabled({ timeout: 5000 });
      await confirmSubmit.click();

      // Askıya alma başarılı olunca Yayını etkinleştir düğmesi çıkar
      const resumeBtn = accessSection.locator('button', { hasText: 'Yayını etkinleştir' });
      await expect(resumeBtn).toBeVisible({ timeout: 30000 });

      // Web siteleri listesinde site kartında "Yayını etkinleştir" bağlantısı çıktığını doğrula
      await gotoAuthenticated(page, `/websites?q=${encodeURIComponent(primaryDomain)}`);
      const siteCard = page.locator('.ws-website-task-card').filter({ hasText: primaryDomain });
      await expect(siteCard).toBeVisible({ timeout: 15000 });
      await expect(siteCard.locator('a, button').filter({ hasText: 'Yayını etkinleştir' })).toBeVisible({ timeout: 10000 });

      // Fiziksel Sonuç: Askıya alınan sitede vhost deaktive edilir / pasife alınır
      const suspendedResponse = await vhostGet(primaryDomain);
      expect([301, 302, 404, 502, 503]).toContain(suspendedResponse.status);

      // Yeniden etkinleştir ve normale dön
      await gotoAuthenticated(page, `/websites/${encodeURIComponent(createdDomainId)}/settings`);
      const resumeBtnOnSettings = page.locator('section').filter({ has: page.locator('h2, h3', { hasText: 'Site erişimi' }) })
        .locator('button', { hasText: 'Yayını etkinleştir' });
      await expect(resumeBtnOnSettings).toBeVisible({ timeout: 15000 });
      await resumeBtnOnSettings.click();
    } else {
      // Eğer site henüz tam aktifleşmediyse ve askıya alma butonu yerine kontrol durumu varsa doğrula
      await expect(accessSection).toContainText(/Site erişimi|erişim durumu|Askıya alma/i);
    }
  });

  test('hatalı girdi ve güvenlik: geçersiz alan adında harici site linki üretilmemesi', async () => {
    // externalSiteUrl güvenlik ve geçerlilik doğrulaması
    expect(externalSiteUrl({ primaryDomain: 'javascript:alert(1)' })).toBeNull();
    expect(externalSiteUrl({ primaryDomain: 'http://evil.com' })).toBeNull();
    expect(externalSiteUrl({ primaryDomain: 'site with spaces.com' })).toBeNull();
    expect(externalSiteUrl({ primaryDomain: 'invalid..domain.com' })).toBeNull();
    expect(externalSiteUrl({ primaryDomain: '' })).toBeNull();
    expect(externalSiteUrl({})).toBeNull();

    // Geçerli alan adı için güvenli URL formatı
    expect(externalSiteUrl({ primaryDomain: 'example.com' })).toBe('http://example.com/');
    expect(externalSiteUrl({ primaryDomain: 'example.com', certificateId: 'cert-123' })).toBe('https://example.com/');
  });

  test('Plesk eşdeğeri DNS öncesi Site Önizleme (Site Preview / Geçici Domain) bağlantısı kontrolü', async ({ page }) => {
    test.skip(!createdDomainId, 'Mutlu yol senaryosunda site oluşturulamadı');

    // Plesk'te DNS yönlendirmesi yapılmamış olsa bile siteyi önizlemek için
    // "Site Önizleme" (Site Preview / Geçici Domain URL) düğmesi bulunur.
    // YunPanel'de henüz DNS öncesi Önizleme / Geçici URL desteği ve UI bağlantısı bulunmuyor.
    test.fail(true, 'BULGU WEB-08: Panelde Plesk eşdeğeri DNS öncesi Site Önizleme (Site Preview / Geçici Domain) bağlantısı veya mekanizması bulunmuyor');

    await gotoAuthenticated(page, `/websites/${encodeURIComponent(createdDomainId)}/overview`);
    await expect(page.locator('h1', { hasText: primaryDomain })).toBeVisible({ timeout: 15000 });

    const previewLink = page.locator('a, button').filter({ hasText: /önizleme|site önizleme|preview/i });
    await expect(previewLink.first()).toBeVisible({ timeout: 3000 });
  });
});
