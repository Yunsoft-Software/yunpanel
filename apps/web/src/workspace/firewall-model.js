export const MAIL_PORTS = Object.freeze([25, 143, 465, 587, 993]);
export const DNS_PORTS = Object.freeze([53]);
export const WEB_PORTS = Object.freeze([80, 443]);
export const SYSTEM_PORTS = Object.freeze([22]);

export function createResourceState(state = 'loading', data = null, error = null) {
  return { state, data, error };
}

const VERIFIED_FIREWALL_STATUSES = Object.freeze(['active', 'degraded', 'inactive']);

export function isFirewallStatusVerified(statusData) {
  return Boolean(
    statusData
    && typeof statusData === 'object'
    && !Array.isArray(statusData)
    && typeof statusData.status === 'string'
    && VERIFIED_FIREWALL_STATUSES.includes(statusData.status),
  );
}

const FIREWALL_ERROR_MESSAGES = Object.freeze({
  decisions_list_failed: 'CrowdSec engelleme listesi alınamadı.',
  decisions_parse_error: 'CrowdSec engelleme yanıtı doğrulanamadı.',
  add_decision_failed: 'CrowdSec IP engelleme kuralı eklenemedi.',
  delete_decision_failed: 'CrowdSec IP engelleme kuralı kaldırılamadı.',
  ruleset_snapshot_failed: 'Güvenlik duvarı anlık görüntüsü alınamadı.',
  candidate_syntax_error: 'Güvenlik duvarı kural doğrulaması başarısız oldu.',
  apply_failed: 'Güvenlik duvarı kuralları uygulanamadı.',
  rollback_failed: 'Güvenlik duvarı geri alma işlemi tamamlanamadı.',
  service_operation_failed: 'Güvenlik duvarı servis işlemi tamamlanamadı.',
  service_verification_failed: 'Güvenlik duvarı servis doğrulaması başarısız oldu.',
  nft_binary_missing: 'Güvenlik duvarı servisi (nftables) sunucuda bulunamadı.',
  nft_inspect_failed: 'Güvenlik duvarı kuralları okunamadı.',
  nft_apply_failed: 'Güvenlik duvarı kuralları uygulanamadı.',
  unauthorized: 'Oturumunuzun doğrulanması gerekiyor.',
  forbidden: 'Bu güvenlik duvarı işlemi için yetkiniz bulunmuyor.',
  unauthorized_test_target: 'Port erişilebilirlik testi bu hedef için izinli değil.',
  http_401: 'Oturumunuzun doğrulanması gerekiyor.',
  http_403: 'Bu güvenlik duvarı işlemi için yetkiniz bulunmuyor.',
  http_404: 'Güvenlik duvarı servisi bu uç noktada bulunamadı.',
  http_502: 'Güvenlik duvarı servisine şu anda ulaşılamıyor.',
  http_503: 'Güvenlik duvarı servisine şu anda ulaşılamıyor.',
  http_504: 'Güvenlik duvarı servisi zamanında yanıt vermedi.',
});

const UNSAFE_ERROR_TEXT_PATTERN = /(?:\/(?:etc|usr|var|tmp|bin|sbin|run|home|root|private|Users|opt)\/|\bENOENT\b|\bEACCES\b|\bEPERM\b|Command failed:|spawn\s|^Request failed with HTTP \d+$|Failed to (?:fetch|list decisions))/i;

export function formatFirewallError(error, fallback = 'Güvenlik duvarı verileri alınamadı.') {
  if (!error) return fallback;
  const code = typeof error === 'object' ? error.code : null;
  if (typeof code === 'string' && Object.hasOwn(FIREWALL_ERROR_MESSAGES, code)) {
    return FIREWALL_ERROR_MESSAGES[code];
  }
  const status = typeof error === 'object' ? error.status : null;
  if (Number.isInteger(status) && Object.hasOwn(FIREWALL_ERROR_MESSAGES, `http_${status}`)) {
    return FIREWALL_ERROR_MESSAGES[`http_${status}`];
  }
  const rawMessage = typeof error === 'string' ? error : error?.message;
  if (typeof rawMessage === 'string' && rawMessage.trim().length > 0) {
    const trimmed = rawMessage.trim();
    if (UNSAFE_ERROR_TEXT_PATTERN.test(trimmed)) {
      return fallback;
    }
    return trimmed;
  }
  return fallback;
}

export const formatFirewallErrorMessage = formatFirewallError;

export function normalizeServiceProfilesPayload(payload) {
  const candidate = payload?.serviceProfiles ?? payload;
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return null;
  }
  if (
    typeof candidate.localMail !== 'boolean'
    || typeof candidate.authoritativeDns !== 'boolean'
  ) {
    return null;
  }
  return {
    system: candidate.system !== false,
    web: candidate.web !== false,
    localMail: candidate.localMail,
    authoritativeDns: candidate.authoritativeDns,
  };
}

export function normalizeBansPayload(payload) {
  if (!Array.isArray(payload)) return null;
  return payload;
}

export function formatFirewallOverallStatus(statusData) {
  if (!statusData || typeof statusData !== 'object') {
    return { label: 'Durum alınamadı', badgeState: 'error' };
  }
  switch (statusData.status) {
    case 'active':
      return { label: 'Aktif (nftables)', badgeState: 'active' };
    case 'degraded':
      return { label: 'Kısmi aktif', badgeState: 'warning' };
    case 'inactive':
      return { label: 'Pasif', badgeState: 'stale' };
    case 'error':
      return { label: 'Hata', badgeState: 'error' };
    default:
      return { label: 'Bilinmiyor', badgeState: 'unknown' };
  }
}

export function formatDockerCoexistenceStatus(statusData) {
  const docker = statusData?.docker;
  if (!docker || typeof docker !== 'object') {
    return {
      label: 'Bilinmiyor',
      badgeState: 'unknown',
      detail: 'Docker ağ kuralları doğrulanamadı',
    };
  }
  if (docker.tablesProtected === true) {
    return {
      label: 'Korunuyor',
      badgeState: 'active',
      detail: 'Docker bridge ve NAT zincirleri korunur',
    };
  }
  if (docker.dockerDetected === false) {
    return {
      label: 'Docker algılanmadı',
      badgeState: 'unknown',
      detail: 'Sunucuda etkin Docker ağı bulunamadı',
    };
  }
  return {
    label: 'Kontrol gerekli',
    badgeState: 'warning',
    detail: 'Docker köprü ve NAT zincirleri doğrulanamadı',
  };
}

export function formatPortReachability(port) {
  if (!port) {
    return {
      label: 'Bilinmiyor',
      badgeState: 'unknown',
      description: 'Port durumu belirlenemedi',
    };
  }

  if (port.isListening) {
    if (port.isLoopback) {
      return {
        label: 'Yalnız Yerel',
        badgeState: 'stale',
        description: 'Yalnız yerel/loopback dinliyor (dış erişime kapalı)',
      };
    }
    if (!port.isFirewallAllowed) {
      return {
        label: 'Firewall Engelli',
        badgeState: 'error',
        description: 'Dinliyor ancak firewall tarafından engellenmiş',
      };
    }
    return {
      label: 'Dışarıdan Erişilebilir',
      badgeState: 'ready',
      description: 'Dinliyor ve firewall izinli (dışarıdan erişilebilir)',
    };
  }

  if (port.isFirewallAllowed) {
    return {
      label: 'Firewall İzinli',
      badgeState: 'stale',
      description: 'Firewall izinli ancak dinleyen servis yok',
    };
  }

  return {
    label: 'Pasif',
    badgeState: 'unknown',
    description: 'Dinlemiyor ve firewall izni yok',
  };
}

export function formatServiceProfileLabel(profile) {
  switch (profile) {
    case 'system':
      return 'Sistem / SSH';
    case 'web':
      return 'Web (HTTP/HTTPS)';
    case 'mail':
      return 'E-posta';
    case 'dns':
      return 'DNS (53)';
    case 'custom':
    default:
      return 'Özel Kural';
  }
}

export function formatProviderFirewallNotice(providerFirewall) {
  return {
    status: providerFirewall?.status ?? 'unknown',
    isUnknown: (providerFirewall?.status ?? 'unknown') === 'unknown',
    advisory: providerFirewall?.advisory ?? providerFirewall?.note ?? 'Cloud/sağlayıcı güvenlik duvarı durumu bilinmiyor (AWS Güvenlik Grubu, Hetzner Cloud Firewall, GCP Firewall vb. dış ağ kuralları ayrıca kontrol edilmelidir)',
  };
}

export function isSpecialPortLocked(portNum, profile) {
  return portNum === 22 || profile === 'system';
}

export function checkPortProfileAllowed(portNum, serviceProfiles = {}) {
  const p = Number(portNum);
  if (MAIL_PORTS.includes(p) && !serviceProfiles.localMail) {
    return {
      allowed: false,
      reason: 'Yerel e-posta profili kapalı olduğu için e-posta portları açılamaz.',
    };
  }
  if (DNS_PORTS.includes(p) && !serviceProfiles.authoritativeDns) {
    return {
      allowed: false,
      reason: 'Yetkili DNS profili kapalı olduğu için DNS portu açılamaz.',
    };
  }
  return { allowed: true };
}

const ATTACK_PROTECTION_STATES = Object.freeze(['on', 'off', 'not_installed']);

export const DOCKER_PROTECTION_NOTE = 'Docker ile yayınlanan portlar bu engelleyicinin kapsamında değil.';
export const BOUNCER_OFF_BAN_WARNING = 'Engelleyici kapalıyken eklenen yasak uygulanmaz.';

// "Saldırı engelleme" card: the real CrowdSec Bouncer protection state from
// `status.crowdsec.protection`. The enable button is offered only to the Owner
// and only while protection is off or not installed.
export function formatBouncerProtection(statusData, { isOwner = false, statusVerified = true } = {}) {
  const protection = statusData?.crowdsec?.protection;
  const state = protection && typeof protection === 'object' && ATTACK_PROTECTION_STATES.includes(protection.state)
    ? protection.state
    : 'unknown';
  if (statusVerified !== true || state === 'unknown') {
    return {
      state: 'unknown',
      label: 'Bilinmiyor',
      badgeState: 'error',
      detail: 'Saldırı engelleme durumu doğrulanamadı.',
      note: null,
      canEnable: false,
      banWarning: false,
    };
  }
  const owner = isOwner === true;
  if (state === 'on') {
    return {
      state,
      label: 'Açık',
      badgeState: 'active',
      detail: 'Saldırılar tespit ediliyor ve engelleniyor.',
      note: protection.coversForwardedTraffic === true ? null : DOCKER_PROTECTION_NOTE,
      canEnable: false,
      banWarning: false,
    };
  }
  if (state === 'off') {
    return {
      state,
      label: 'Kapalı',
      badgeState: 'warning',
      detail: protection.detecting === false
        ? 'Saldırılar tespit edilmiyor ve engellenmiyor.'
        : 'Saldırılar tespit ediliyor ama engellenmiyor.',
      note: null,
      canEnable: owner,
      banWarning: true,
    };
  }
  return {
    state,
    label: 'Kurulu değil',
    badgeState: 'stale',
    detail: 'Saldırılar tespit edilmiyor ve engellenmiyor.',
    note: null,
    canEnable: owner,
    banWarning: true,
  };
}

const CROWDSEC_SERVICE_CHECK = 'CrowdSec hizmetinin çalıştığını kontrol edip tekrar deneyin.';
const CROWDSEC_FILE_CHECK = 'Sunucudaki boş disk alanını ve dosya izinlerini kontrol edip tekrar deneyin.';

// Same texts as the API's authored CrowdSec diagnostics (local-execution-error.js).
const PROTECTION_INSTALL_ERROR_MESSAGES = Object.freeze({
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
  managed_service_operation_in_progress: 'Sunucuda başka bir hizmet işlemi sürüyor. Bittikten sonra tekrar deneyin.',
  managed_service_apt_update_failed: 'Paket listeleri güncellenemediği için saldırı koruması açılamadı.',
  managed_service_install_failed: 'Saldırı koruması paketleri kurulamadı.',
  managed_service_enable_failed: 'Saldırı koruması kuruldu ama başlatılamadı.',
  managed_service_install_incomplete: 'Saldırı koruması kurulumu doğrulanamadı.',
  managed_service_not_active: 'Saldırı koruması kuruldu ama çalışmıyor.',
  managed_service_conflict: 'Saldırı koruması başka bir kurulu hizmetle çakışıyor.',
  managed_service_confirmation_required: 'Saldırı koruması kurulumu onaylanmadı.',
  forbidden: 'Saldırı korumasını açmak için yetkiniz bulunmuyor.',
  http_403: 'Saldırı korumasını açmak için yetkiniz bulunmuyor.',
  unauthorized: 'Oturumunuzun doğrulanması gerekiyor.',
  http_401: 'Oturumunuzun doğrulanması gerekiyor.',
});

// Job and HTTP failures carry English host messages; the page shows only these
// Turkish texts.
export function formatProtectionInstallError(error) {
  const code = error && typeof error === 'object' ? error.code : null;
  if (typeof code === 'string' && Object.hasOwn(PROTECTION_INSTALL_ERROR_MESSAGES, code)) {
    return PROTECTION_INSTALL_ERROR_MESSAGES[code];
  }
  return 'Saldırı koruması açılamadı. İşlem kaydını kontrol edin.';
}
