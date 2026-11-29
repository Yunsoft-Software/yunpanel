import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatFirewallError,
  formatFirewallErrorMessage,
  formatPortReachability,
  formatServiceProfileLabel,
  formatProviderFirewallNotice,
  isFirewallStatusVerified,
  isSpecialPortLocked,
  checkPortProfileAllowed,
  formatBouncerProtection,
  formatProtectionInstallError,
  BOUNCER_OFF_BAN_WARNING,
  DOCKER_PROTECTION_NOTE,
  MAIL_PORTS,
  DNS_PORTS,
} from '../src/workspace/firewall-model.js';

test('formatPortReachability correctly categorizes all states', () => {
  // 1. Listening, allowed, non-loopback -> Dışarıdan Erişilebilir
  const reachable = formatPortReachability({
    isListening: true,
    isFirewallAllowed: true,
    isLoopback: false,
  });
  assert.equal(reachable.label, 'Dışarıdan Erişilebilir');
  assert.equal(reachable.badgeState, 'ready');

  // 2. Listening, loopback -> Yalnız Yerel
  const loopback = formatPortReachability({
    isListening: true,
    isFirewallAllowed: false,
    isLoopback: true,
  });
  assert.equal(loopback.label, 'Yalnız Yerel');
  assert.equal(loopback.badgeState, 'stale');

  // 3. Listening, not allowed, non-loopback -> Firewall Engelli
  const blocked = formatPortReachability({
    isListening: true,
    isFirewallAllowed: false,
    isLoopback: false,
  });
  assert.equal(blocked.label, 'Firewall Engelli');
  assert.equal(blocked.badgeState, 'error');

  // 4. Not listening, allowed -> Firewall İzinli
  const allowedOnly = formatPortReachability({
    isListening: false,
    isFirewallAllowed: true,
  });
  assert.equal(allowedOnly.label, 'Firewall İzinli');
  assert.equal(allowedOnly.badgeState, 'stale');

  // 5. Inactive
  const inactive = formatPortReachability({
    isListening: false,
    isFirewallAllowed: false,
  });
  assert.equal(inactive.label, 'Pasif');
});

test('formatServiceProfileLabel maps profiles accurately without English parenthetical jargon', () => {
  assert.equal(formatServiceProfileLabel('system'), 'Sistem / SSH');
  assert.equal(formatServiceProfileLabel('web'), 'Web (HTTP/HTTPS)');
  assert.equal(formatServiceProfileLabel('mail'), 'E-posta');
  assert.equal(formatServiceProfileLabel('dns'), 'DNS (53)');
  assert.equal(formatServiceProfileLabel('custom'), 'Özel Kural');
});

test('isFirewallStatusVerified only accepts verified active/degraded/inactive states', () => {
  assert.equal(isFirewallStatusVerified({ status: 'active' }), true);
  assert.equal(isFirewallStatusVerified({ status: 'degraded' }), true);
  assert.equal(isFirewallStatusVerified({ status: 'inactive' }), true);

  assert.equal(isFirewallStatusVerified({ status: 'error' }), false);
  assert.equal(isFirewallStatusVerified({ status: 'unknown' }), false);
  assert.equal(isFirewallStatusVerified({ status: 'unavailable' }), false);
  assert.equal(isFirewallStatusVerified({}), false);
  assert.equal(isFirewallStatusVerified(null), false);
  assert.equal(isFirewallStatusVerified(undefined), false);
  assert.equal(isFirewallStatusVerified([]), false);
});

test('formatFirewallError redacts host paths and stderr while mapping operational codes', () => {
  assert.equal(formatFirewallErrorMessage, formatFirewallError);
  assert.equal(
    formatFirewallError({ code: 'decisions_list_failed', message: 'Failed to list decisions: spawn /usr/bin/cscli ENOENT' }),
    'CrowdSec engelleme listesi alınamadı.',
  );
  assert.equal(
    formatFirewallError({ code: 'ruleset_snapshot_failed', message: 'Failed to snapshot: spawn /tmp/secret/nft ENOENT' }),
    'Güvenlik duvarı anlık görüntüsü alınamadı.',
  );
  assert.equal(
    formatFirewallError({ code: 'candidate_syntax_error', message: 'nft syntax validation failed: /etc/nftables.conf:1:1' }),
    'Güvenlik duvarı kural doğrulaması başarısız oldu.',
  );
  assert.equal(
    formatFirewallError({ status: 502, message: 'Request failed with HTTP 502' }),
    'Güvenlik duvarı servisine şu anda ulaşılamıyor.',
  );
  const redacted = formatFirewallError(
    { message: 'Command failed: /var/folders/xx/private-missing-nft ENOENT' },
    'Güvenlik duvarı işlemi başarısız oldu.',
  );
  assert.equal(redacted, 'Güvenlik duvarı işlemi başarısız oldu.');
  assert.equal(redacted.includes('/var/'), false);
  assert.equal(redacted.includes('ENOENT'), false);
});

test('formatProviderFirewallNotice handles unknown status and custom notes', () => {
  const notice = formatProviderFirewallNotice({
    status: 'unknown',
    advisory: 'Cloud/sağlayıcı güvenlik duvarı durumu bilinmiyor',
  });
  assert.equal(notice.status, 'unknown');
  assert.equal(notice.isUnknown, true);
  assert.ok(notice.advisory.includes('Cloud/sağlayıcı güvenlik duvarı durumu bilinmiyor'));
});

test('isSpecialPortLocked protects SSH port 22', () => {
  assert.equal(isSpecialPortLocked(22, 'system'), true);
  assert.equal(isSpecialPortLocked(22, 'custom'), true);
  assert.equal(isSpecialPortLocked(8080, 'custom'), false);
  assert.equal(isSpecialPortLocked(3306, 'custom'), false);
});

test('checkPortProfileAllowed validates localMail and authoritativeDns restrictions', () => {
  // Mail ports restricted when localMail is false
  for (const port of MAIL_PORTS) {
    const res = checkPortProfileAllowed(port, { localMail: false });
    assert.equal(res.allowed, false);
    assert.ok(res.reason.includes('Yerel e-posta'));
    assert.equal(res.reason.includes('Local-mail'), false);
  }

  // Mail ports allowed when localMail is true
  const resMailAllowed = checkPortProfileAllowed(25, { localMail: true });
  assert.equal(resMailAllowed.allowed, true);

  // DNS port 53 restricted when authoritativeDns is false
  const resDnsBlocked = checkPortProfileAllowed(53, { authoritativeDns: false });
  assert.equal(resDnsBlocked.allowed, false);
  assert.ok(resDnsBlocked.reason.includes('Yetkili DNS'));
  assert.equal(resDnsBlocked.reason.includes('Authoritative-DNS'), false);

  // DNS port 53 allowed when authoritativeDns is true
  const resDnsAllowed = checkPortProfileAllowed(53, { authoritativeDns: true });
  assert.equal(resDnsAllowed.allowed, true);

  // Custom port allowed regardless
  const resCustom = checkPortProfileAllowed(8080, { localMail: false, authoritativeDns: false });
  assert.equal(resCustom.allowed, true);
});

function protectionStatus(protection) {
  return { status: 'active', crowdsec: { bouncerActive: protection?.bouncerActive === true, protection } };
}

test('formatBouncerProtection reports on, off and not installed with the enable button only for the Owner', () => {
  const on = protectionStatus({ state: 'on', detecting: true, bouncerActive: true, bouncerPulling: true, coversForwardedTraffic: false });
  const off = protectionStatus({ state: 'off', detecting: true, bouncerActive: false, bouncerPulling: false, coversForwardedTraffic: false });
  const notInstalled = protectionStatus({ state: 'not_installed', detecting: false, coversForwardedTraffic: false });

  for (const isOwner of [true, false]) {
    const view = formatBouncerProtection(on, { isOwner });
    assert.equal(view.state, 'on');
    assert.equal(view.label, 'Açık');
    assert.equal(view.badgeState, 'active');
    assert.equal(view.canEnable, false, 'enable button is hidden while protection is on');
    assert.equal(view.banWarning, false);
    assert.equal(view.note, DOCKER_PROTECTION_NOTE);
  }
  assert.equal(formatBouncerProtection(protectionStatus({ state: 'on', coversForwardedTraffic: true }), { isOwner: true }).note, null);

  const offOwner = formatBouncerProtection(off, { isOwner: true });
  assert.equal(offOwner.state, 'off');
  assert.equal(offOwner.label, 'Kapalı');
  assert.equal(offOwner.detail, 'Saldırılar tespit ediliyor ama engellenmiyor.');
  assert.equal(offOwner.canEnable, true);
  assert.equal(offOwner.banWarning, true);
  assert.equal(offOwner.note, null);
  assert.equal(formatBouncerProtection(off, { isOwner: false }).canEnable, false);
  assert.equal(formatBouncerProtection(off).canEnable, false, 'role defaults to non-owner');
  assert.equal(formatBouncerProtection(protectionStatus({ state: 'off', detecting: false }), { isOwner: true }).detail,
    'Saldırılar tespit edilmiyor ve engellenmiyor.');

  const notInstalledOwner = formatBouncerProtection(notInstalled, { isOwner: true });
  assert.equal(notInstalledOwner.state, 'not_installed');
  assert.equal(notInstalledOwner.label, 'Kurulu değil');
  assert.equal(notInstalledOwner.canEnable, true);
  assert.equal(notInstalledOwner.banWarning, true);
  assert.equal(formatBouncerProtection(notInstalled, { isOwner: false }).canEnable, false);

  assert.equal(BOUNCER_OFF_BAN_WARNING, 'Engelleyici kapalıyken eklenen yasak uygulanmaz.');
});

test('formatBouncerProtection stays unknown and hides the button when the state cannot be verified', () => {
  const off = protectionStatus({ state: 'off', detecting: true });
  for (const [statusData, options] of [
    [off, { isOwner: true, statusVerified: false }],
    [protectionStatus({ state: 'unknown' }), { isOwner: true }],
    [protectionStatus({ state: 'enabled' }), { isOwner: true }],
    [{ status: 'active', crowdsec: { bouncerActive: true } }, { isOwner: true }],
    [null, { isOwner: true }],
  ]) {
    const view = formatBouncerProtection(statusData, options);
    assert.equal(view.state, 'unknown');
    assert.equal(view.label, 'Bilinmiyor');
    assert.equal(view.canEnable, false);
    assert.equal(view.banWarning, false);
    assert.equal(view.note, null);
  }
});

test('formatProtectionInstallError shows Turkish text and never the raw host message', () => {
  assert.equal(formatProtectionInstallError({ code: 'managed_service_install_failed', message: 'The host service package could not be installed.' }),
    'Saldırı koruması paketleri kurulamadı.');
  assert.equal(formatProtectionInstallError({ code: 'crowdsec_bouncer_key_invalid', message: 'key=SECRET' }),
    'Ağ engelleyicisi CrowdSec\'e kaydedilemedi. CrowdSec hizmetinin çalıştığını kontrol edip tekrar deneyin.');
  for (const error of [
    { code: 'local_operation_failed', message: 'Local host operation failed. /usr/bin/cscli' },
    { code: 'crowdsec_future_failure', message: 'api_key: SECRET' },
    { code: 'job_failed', message: 'SECRET' },
    new Error('spawn /usr/bin/apt-get ENOENT'),
    null,
  ]) {
    assert.equal(formatProtectionInstallError(error), 'Saldırı koruması açılamadı. İşlem kaydını kontrol edin.');
  }
});

const CROWDSEC_SERVICE_CHECK = 'CrowdSec hizmetinin çalıştığını kontrol edip tekrar deneyin.';
const CROWDSEC_FILE_CHECK = 'Sunucudaki boş disk alanını ve dosya izinlerini kontrol edip tekrar deneyin.';
const CROWDSEC_INSTALL_MESSAGES = Object.freeze({
  crowdsec_fail2ban_conflict: 'Sunucuda fail2ban açık; iki engelleme sistemi aynı anda çalışamaz. Önce fail2ban\'ı kapatın.',
  crowdsec_fail2ban_state_unknown: 'fail2ban açık mı kapalı mı doğrulanamadığı için saldırı koruması kurulmadı. fail2ban hizmetinin durumunu kontrol edip tekrar deneyin.',
  crowdsec_bouncer_not_pulling: `Ağ engelleyicisi CrowdSec kararlarını çekmiyor; saldırılar tespit ediliyor ama engellenmiyor. ${CROWDSEC_SERVICE_CHECK}`,
  crowdsec_bouncer_rules_missing: 'Ağ engelleyicisi kararları çekiyor ama güvenlik duvarı kuralları kurulamadı; saldırılar engellenmiyor. Engelleyici hizmet kaydını kontrol edip tekrar deneyin.',
  crowdsec_protection_result_unverified: `Ağ engelleyicisinin CrowdSec kararlarını çektiği doğrulanamadı; saldırılar engellenmiyor olabilir. ${CROWDSEC_SERVICE_CHECK}`,
  crowdsec_scenario_reload_failed: 'YunPanel saldırı senaryosu CrowdSec\'e yüklenemedi; önceki senaryo geri getirildi. CrowdSec hizmet kaydını kontrol edip tekrar deneyin.',
  crowdsec_scenario_restore_failed: 'YunPanel saldırı senaryosu yüklenemedi ve önceki hali geri getirilemedi. CrowdSec yeniden başlatılmadan önce senaryo dosyası sunucuda kontrol edilmeli.',
  crowdsec_scenario_write_failed: `YunPanel saldırı senaryosu CrowdSec'e yazılamadı. ${CROWDSEC_FILE_CHECK}`,
  crowdsec_scenario_unreadable: `CrowdSec'teki mevcut YunPanel senaryosu okunamadı. ${CROWDSEC_FILE_CHECK}`,
  crowdsec_scenario_source_missing: 'YunPanel saldırı senaryosu panel paketinde bulunamadı. YunPanel paketini yeniden kurup tekrar deneyin.',
  crowdsec_scenario_source_unreadable: 'YunPanel saldırı senaryosu panel paketinde bulunamadı. YunPanel paketini yeniden kurup tekrar deneyin.',
  crowdsec_config_missing: 'CrowdSec yapılandırması bulunamadı. CrowdSec paketini yeniden kurup tekrar deneyin.',
  crowdsec_bouncer_config_unreadable: `CrowdSec veya ağ engelleyicisi yapılandırması okunamadı. ${CROWDSEC_FILE_CHECK}`,
  crowdsec_api_address_invalid: 'CrowdSec yapılandırmasındaki yerel API adresi okunamadı. CrowdSec yapılandırmasını kontrol edip tekrar deneyin.',
  crowdsec_bouncer_config_write_failed: `Ağ engelleyicisi yapılandırması yazılamadı. ${CROWDSEC_FILE_CHECK}`,
  crowdsec_bouncer_backup_cleanup_failed: `Eski ağ engelleyicisi yapılandırma yedekleri temizlenemedi. ${CROWDSEC_FILE_CHECK}`,
  crowdsec_bouncer_register_failed: `Ağ engelleyicisi CrowdSec'e kaydedilemedi. ${CROWDSEC_SERVICE_CHECK}`,
  crowdsec_bouncer_key_invalid: `Ağ engelleyicisi CrowdSec'e kaydedilemedi. ${CROWDSEC_SERVICE_CHECK}`,
  crowdsec_bouncer_delete_failed: `Geçersiz eski ağ engelleyicisi kaydı CrowdSec'ten kaldırılamadı. ${CROWDSEC_SERVICE_CHECK}`,
  crowdsec_bouncer_list_failed: `CrowdSec'e kayıtlı engelleyiciler okunamadı. ${CROWDSEC_SERVICE_CHECK}`,
  crowdsec_bouncer_list_invalid: `CrowdSec'e kayıtlı engelleyiciler okunamadı. ${CROWDSEC_SERVICE_CHECK}`,
  crowdsec_bouncer_enable_failed: 'Ağ engelleyicisi hizmeti başlatılamadı. Hizmet kaydını kontrol edip tekrar deneyin.',
  crowdsec_bouncer_restart_failed: 'Ağ engelleyicisi hizmeti başlatılamadı. Hizmet kaydını kontrol edip tekrar deneyin.',
  crowdsec_protection_unavailable: 'Bu panel sürümü CrowdSec ağ engelleyicisini hazırlayamıyor. YunPanel\'i güncelleyip tekrar deneyin.',
  crowdsec_protection_failed: 'CrowdSec ağ engelleyicisi hazırlanamadı. İşlem kaydını kontrol edip tekrar deneyin.',
});

test('formatProtectionInstallError gives each CrowdSec install code its own Turkish message, never the raw text', () => {
  assert.equal(Object.keys(CROWDSEC_INSTALL_MESSAGES).length, 25);
  for (const [code, message] of Object.entries(CROWDSEC_INSTALL_MESSAGES)) {
    const shown = formatProtectionInstallError({ code, message: 'api_key: SECRET /etc/crowdsec/bouncers/private.yaml' });
    assert.equal(shown, message, code);
    assert.equal(/SECRET|\/etc\/crowdsec|api_key/.test(shown), false, code);
  }
});
