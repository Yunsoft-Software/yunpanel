import test from 'node:test';
import assert from 'node:assert/strict';
import { safeLocalOperationError } from '../src/runtime/local-execution-error.js';
import { createLocalJobExecutor, localExecutorInternals } from '../src/runtime/local-job-executor.js';

test('known diagnostics preserve the code, never the original message or attached output', () => {
  const result = safeLocalOperationError({ code: 'certbot_failed', message: 'API_KEY=PRIVATE', stdout: 'PRIVATE', stderr: 'PRIVATE', command: 'PRIVATE' });
  assert.equal(result.code, 'certbot_failed');
  assert.deepEqual(Object.keys(result).sort(), ['code', 'message']);
  assert.ok(!JSON.stringify(result).includes('PRIVATE'));
});

test('mail deletion and scoped revocation diagnostics retain authored reasons without native error details', () => {
  for (const code of ['mail_data_delete_backup_stale', 'mail_data_delete_target_stale', 'mail_data_delete_failed', 'mail_data_delete_recovery_required', 'mailbox_access_check_failed', 'mailbox_access_unverified', 'mailbox_access_sessions_remaining']) {
    const result = safeLocalOperationError({ code, message: 'PRIVATE_PASSWORD', stderr: '/private/path', stdout: 'PRIVATE_HASH' });
    assert.equal(result.code, code); assert.equal(/PRIVATE|private\/path/.test(JSON.stringify(result)), false);
  }
});

test('Node, environment and managed-service diagnostics use authored messages only', () => {
  for (const code of [
    'node_deployment_command_failed',
    'node_restart_restore_failed',
    'node_rollback_health_failed',
    'secret_decryption_failed',
    'invalid_environment_bundle',
    'managed_service_install_failed',
    'managed_service_conflict',
    'staged_config_inspection_failed',
    'active_config_inspection_failed',
    'nginx_activation_prepare_failed',
    'invalid_acme_challenge',
    'invalid_dns_provider_credential',
    'dns_provider_credential_unavailable',
    'dns_provider_credential_not_found',
    'dns_provider_credential_invalid',
    'dns_provider_unauthorized',
    'dns_provider_rate_limited',
    'dns_provider_unavailable',
    'dns_provider_request_failed',
    'dns_provider_response_invalid',
    'dns_provider_zone_not_found',
    'dns_provider_zone_ambiguous',
    'dns_provider_snapshot_stale',
    'dns_provider_record_ambiguous',
    'dns_provider_record_mismatch',
    'dns_provider_mutation_unconfirmed',
    'certificate_private_key_mismatch',
    'certificate_material_unavailable',
    'certificate_metadata_mismatch',
    'mail_rollback_recovery_current',
    'wordpress_actor_forbidden',
    'wordpress_clone_partial',
    'wordpress_clone_copy_unverified',
    'wordpress_clone_source_changed',
    'wordpress_download_failed',
    'wordpress_configuration_failed',
    'wordpress_database_check_failed',
    'wordpress_install_failed',
    'wordpress_core_verification_failed',
    'wordpress_password_verification_failed',
  ]) {
    const result = safeLocalOperationError({
      code,
      message: 'API_TOKEN=PRIVATE /etc/private/key',
      stdout: 'PRIVATE',
      stderr: 'PRIVATE',
    });
    assert.equal(result.code, code);
    assert.deepEqual(Object.keys(result).sort(), ['code', 'message']);
    assert.ok(!JSON.stringify(result).includes('PRIVATE'));
    assert.ok(!JSON.stringify(result).includes('/etc/private'));
  }
});

test('unknown codes and native error shapes cannot disclose arbitrary strings', () => {
  for (const code of ['private_token_value', 'token=PRIVATE', 'constructor', '__proto__', 'toString', 1, null, undefined]) {
    const result = safeLocalOperationError({ code, message: 'PRIVATE' });
    assert.equal(result.code, 'local_operation_failed');
    assert.ok(!JSON.stringify(result).includes('PRIVATE'));
  }
});

test('operating-system failures have safe actionable descriptions without paths', () => {
  for (const code of ['EACCES', 'EPERM', 'ENOSPC', 'EROFS', 'ENOENT']) {
    const result = safeLocalOperationError({ code, path: '/private/key', message: 'secret' });
    assert.equal(result.code, code);
    assert.ok(!JSON.stringify(result).includes('/private'));
  }
});

test('error objects with throwing getters or arbitrary thrown values are safe', () => {
  const error = Object.defineProperties({}, {
    code: { get() { throw new Error('PRIVATE'); } },
    message: { get() { throw new Error('must never read'); } },
  });
  for (const value of [error, null, undefined, 'PRIVATE', 1, Symbol('PRIVATE')]) {
    assert.equal(safeLocalOperationError(value).code, 'local_operation_failed');
  }
});

test('the executor persists and reconciles only the sanitized diagnostic', async () => {
  const id = '12345678-1234-4234-8234-123456789012'; const serverId = 'local';
  const job = { id, serverId, operation: 'ssl.issue', status: 'running' };
  let persisted; let reconciled;
  const executor = createLocalJobExecutor({ serverId,
    jobRegistry: {
      claimNext: async () => ({ job, envelope: { id, operation: job.operation, payload: {} } }),
      complete: async input => { persisted = input; return { ...job, status: input.status, error: input.error }; },
    },
    executeOperation: async () => { throw Object.assign(new Error('PRIVATE_CERTBOT_OUTPUT'), { code: 'certbot_failed', stderr: 'PRIVATE_TOKEN' }); },
    reconcileCompletedJob: async terminal => { reconciled = terminal; },
  });
  const result = await executor.runOnce();
  assert.equal(result.job.status, 'failed');
  assert.equal(persisted.error.code, 'certbot_failed');
  assert.ok(!JSON.stringify([persisted, reconciled, result]).includes('PRIVATE'));
});

test('returned objects cannot mutate the shared diagnostic catalog', () => {
  const result = safeLocalOperationError({ code: 'ENOSPC' }); result.message = 'injected';
  assert.notEqual(safeLocalOperationError({ code: 'ENOSPC' }).message, 'injected');
  assert.equal(localExecutorInternals.safeExecutionError, safeLocalOperationError);
});

test('website hosting backup and restore diagnostics preserve safe typed codes without leaking details', () => {
  for (const code of [
    'website_hosting_backup_scope_invalid',
    'website_hosting_backup_config_scope_invalid',
    'website_hosting_backup_config_unsafe',
    'website_hosting_backup_active_config_changed',
    'website_hosting_backup_file_unsafe',
    'website_hosting_restore_selection_incomplete',
    'website_hosting_restore_operation_invalid',
    'website_hosting_restore_snapshot_invalid',
    'website_hosting_restore_runtime_changed',
    'website_hosting_restore_config_invalid',
    'website_hosting_restore_unverified',
  ]) {
    const result = safeLocalOperationError({ code, message: 'SECRET=/etc/nginx/private.conf', stderr: 'PRIVATE' });
    assert.equal(result.code, code);
    assert.deepEqual(Object.keys(result).sort(), ['code', 'message']);
    assert.equal(/SECRET|PRIVATE|\/etc\/nginx/.test(JSON.stringify(result)), false);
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

test('every CrowdSec install code keeps its code and an authored Turkish message without host output', () => {
  assert.equal(Object.keys(CROWDSEC_INSTALL_MESSAGES).length, 25);
  for (const [code, message] of Object.entries(CROWDSEC_INSTALL_MESSAGES)) {
    const result = safeLocalOperationError({
      code,
      message: 'api_key: PRIVATE_KEY /etc/crowdsec/bouncers/private.yaml',
      stdout: 'PRIVATE_STDOUT',
      stderr: 'level=fatal PRIVATE_STDERR',
    });
    assert.deepEqual(result, { code, message }, code);
    assert.equal(/PRIVATE|\/etc\/crowdsec|api_key|level=/.test(JSON.stringify(result)), false, code);
  }
});

test('an unlisted CrowdSec code stays on the generic diagnostic', () => {
  const result = safeLocalOperationError({ code: 'crowdsec_future_failure', message: 'PRIVATE' });
  assert.equal(result.code, 'local_operation_failed');
  assert.equal(result.message, 'Local host operation failed. Inspect protected host diagnostics before retrying.');
});

test('a CrowdSec install failure reaches the durable job result with its own code', async () => {
  const id = '12345678-1234-4234-8234-123456789013'; const serverId = 'local';
  const job = { id, serverId, operation: 'system.service.install', status: 'running' };
  let persisted;
  const executor = createLocalJobExecutor({ serverId,
    jobRegistry: {
      claimNext: async () => ({ job, envelope: { id, operation: job.operation, payload: { serviceId: 'crowdsec' } } }),
      complete: async input => { persisted = input; return { ...job, status: input.status, error: input.error }; },
    },
    executeOperation: async () => {
      throw Object.assign(new Error('fail2ban etkin; PRIVATE'), { name: 'ManagedServiceError', code: 'crowdsec_fail2ban_conflict' });
    },
    reconcileCompletedJob: async () => {},
  });
  const result = await executor.runOnce();
  assert.equal(result.job.status, 'failed');
  assert.deepEqual(persisted.error, { code: 'crowdsec_fail2ban_conflict', message: CROWDSEC_INSTALL_MESSAGES.crowdsec_fail2ban_conflict });
  assert.ok(!JSON.stringify([persisted, result]).includes('PRIVATE'));
});
