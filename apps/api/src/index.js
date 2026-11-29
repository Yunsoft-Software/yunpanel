import { localExecutorFaultLine } from './jobs/local-claim-failure-diagnostic.js';
import { createApiKeyActorAuthorizer } from './auth/api-key-actor.js';
import { createApiKeyStore } from './auth/api-key-store.js';
import { createAutomationHandler } from './http/automation-http.js';
import { createTenantSiteStore } from './hosting/tenant-site-store.js';
import { createLocalPassengerReleaseOperation } from './applications/local-passenger-release-operation.js';
import http from 'node:http';
import {createLocalPassengerRestartOperation} from './applications/local-passenger-restart-operation.js';
import os from 'node:os';
import path from 'node:path';
import {
  YUNPANEL_TRAFFIC_CONF_PATH,
  YUNPANEL_TRAFFIC_LOG_PATH,
} from '@yunpanel/config-templates';
import {
  createJournalLogReader,
  createCrowdsecProtectionManager,
  createDatabaseManager,
  createManagedServiceManager,
  createPhpMyAdminConfigurationService,
  createMailAntivirusHealthInspector,
  createMailDiagnosticsInspector,
  createMailProtocolHealthInspector,
  createMailReadinessInspector,
  createNginxLogReader,
  createNginxManager,
  createMailSmarthostManager,
  createProtectedPathAuthManager,
  createWebsiteCronManager,
  createWebsiteTrafficEnforcer,
  createWebsiteTrafficLedger,
  createPhpCliToolManager,
  createPhpFpmSiteManager,
  createCacheIsolationManager,
  discoverAppliedTrafficVhosts,
  inspectAllowlistedServices,
  inspectDocker,
  inspectNativeDiskQuotaSupport,
  inspectNginx,
} from '@yunpanel/host-runtime';
import { createNginxLoginProtectionManager } from '@yunpanel/host-runtime';
import { createCustomerDatabaseQuotaCoordinator } from './hosting/customer-quotas.js';
import { createWebsiteTrafficCoordinator } from './websites/website-traffic-coordinator.js';
import { createApp, API_VERSION } from './http/app.js';
import { createAiConversationService } from './ai/ai-conversation-service.js';
import { createAiPolicyStore } from './ai/ai-policy-store.js';
import { createAiProviderRegistry } from './ai/ai-provider-registry.js';
import { createAiToolRuntime } from './ai/ai-tool-runtime.js';
import { createAuditedJobRegistry } from './jobs/audited-job-registry.js';
import { createMailSmarthostRegistry } from './mail/mail-smarthost-registry.js';
import { createAuthStore } from './auth/auth-store.js';
import { createAuthenticatedApi, createLiveConnectionAuthenticator } from './auth/auth-http.js';
import { createLicenseEntitlementService } from './panel/license-entitlement-service.js';
import { createApplicationEnvironmentRegistry } from './applications/application-environment-registry.js';
import { createApplicationDeployQueue } from './applications/application-deploy-queue.js';
import { createApplicationPassengerMigrationPreviewService } from './applications/application-passenger-migration-preview.js';
import { createApplicationPassengerMigrationService } from './applications/application-passenger-migration-service.js';
import { captureTerminalGenerationBoundary, createTerminalProcessManager, recoverOwnedTerminalLease } from './terminal/terminal-process-manager.js';
import { createTerminalWebSocketServer } from './terminal/terminal-websocket.js';
import { createApplicationRegistry } from './applications/application-registry.js';
import { createApplicationRuntimeBindingRegistry } from './applications/application-runtime-binding-registry.js';
import { createBackupOperationRegistry } from './backup/backup-operation-registry.js';
import { createBackupProjectLockProvider } from './backup/backup-project-lock.js';
import { createCertificateRegistry } from './certificates/certificate-registry.js';
import { createCertificateMaterialManager } from './certificates/certificate-material-manager.js';
import { createCertificateMaterialGc, DEFAULT_CERTIFICATE_RETENTION_DAYS } from './certificates/certificate-material-gc.js';
import { acmeManager } from '@yunpanel/host-runtime';
import { startCertificateRenewalScheduler } from './certificates/certificate-renewal-scheduler.js';
import { startConfiguredLocalRuntime } from './runtime/configured-local-runtime.js';
import { createDatabaseBindingRegistry } from './databases/database-binding-registry.js';
import { createDatabaseCredentialApplyService } from './databases/database-credential-apply-service.js';
import { createDatabaseCredentialMaterializer } from './databases/database-credential-materializer.js';
import { createDatabaseCredentialRegistry } from './databases/database-credential-registry.js';
import { assertProjectUpdatePreservesProxyRoutes } from './domains/domain-proxy-routes.js';
import { createDomainRegistry } from './domains/domain-registry.js';
import { DockerComposeProjectRegistryError } from './docker/docker-compose-project-registry.js';
import { createDomainStageTargetJobRegistry } from './domains/domain-stage-target-job-registry.js';
import { createDomainSuspensionOperationRegistry } from './domains/domain-suspension-operation-registry.js';
import { createDomainSuspensionRuntime } from './domains/domain-suspension-runtime.js';
import { createDomainRemovalProductionRuntime } from './domains/domain-removal-production-runtime.js';
import { createDomainSuspensionService } from './domains/domain-suspension.js';
import { createDnsHostingRegistry } from './dns/dns-hosting-registry.js';
import { createDnsProviderCredentialRegistry } from './dns/dns-provider-credential-registry.js';
import { createDnsZoneRetirementOperationRegistry } from './dns/dns-zone-retirement-operation-registry.js';
import { createDnsZoneRetirementRuntime } from './dns/dns-zone-retirement-runtime.js';
import { createDnsZoneRetirementService } from './dns/dns-zone-retirement.js';
import { createDnsZoneOwnershipRegistry } from './dns/dns-zone-ownership-registry.js';
import { createDockerComposeApiHandler } from './docker/docker-compose-api-handler.js';
import {
  createDockerComposeProjectRegistryBootstrap,
  createDockerComposeRuntime,
} from './docker/docker-compose-runtime.js';
import { createDnsZoneMailIntentResolver } from './dns/dns-zone-mail-intent.js';
import { createDnsZoneReapplyOperationRegistry } from './dns/dns-zone-reapply-operation-registry.js';
import { createDnsZoneReapplyRuntime } from './dns/dns-zone-reapply-runtime.js';
import { createDnsZoneReapplyService } from './dns/dns-zone-reapply.js';
import { createDnsZoneTemplateRegistry } from './dns/dns-zone-template-registry.js';
import { createDockerWorkloadRegistry } from './docker/docker-workload-registry.js';
import { createDurableJobRegistry } from './jobs/durable-job-registry.js';
import { createJobRegistry } from './jobs/job-registry.js';
import { createJobLogStore } from './jobs/job-log-store.js';
import { createGithubWebhookHandler } from './applications/github-webhook-http.js';
import { createLiveSessionRegistry } from './auth/live-session-registry.js';
import { createElFinderHandoffService } from './files/elfinder-handoff-service.js';
import { startElFinderHandoffSocket } from './files/elfinder-handoff-socket.js';
import { createLocalDatabaseCredentialOperation } from './databases/local-database-credential-operation.js';
import { createLocalHostOperations, createPanelJobAuthorizer } from './runtime/local-host-operations.js';
import { createMailAliasRegistry } from './mail/mail-alias-registry.js';
import { createMailConfigurationService } from './mail/mail-configuration.js';
import { createMailDkimConfigurationService } from './mail/mail-dkim-configuration.js';
import { createMailDkimRegistry } from './mail/mail-dkim-registry.js';
import { createMailDkimRetirementRegistry } from './mail/mail-dkim-retirement-registry.js';
import { createMailDomainRegistry } from './mail/mail-domain-registry.js';
import { createMailDomainRemovalProductionRuntime } from './mail/mail-domain-removal-production-runtime.js';
import { createMailDiscoveryService } from './mail/mail-discovery-service.js';
import { startMailDiscoverySocket } from './mail/mail-discovery-socket.js';
import { createMailDiscoveryEndpointResolver } from './mail/mail-discovery-endpoint-resolver.js';
import { createMailServiceIdentityRegistry } from './mail/mail-service-identity-registry.js';
import { createMailSrsConfigurationService } from './mail/mail-srs-configuration.js';
import { createMailSrsSecretRegistry } from './mail/mail-srs-secret-registry.js';
import { createMailboxForwardingRegistry } from './mail/mailbox-forwarding-registry.js';
import { createMailboxQuotaRegistry } from './mail/mailbox-quota-registry.js';
import { createMailboxRegistry } from './mail/mailbox-registry.js';
import { createPowerDnsAuthoritativeService } from './dns/powerdns-authoritative-service.js';
import { createPhpMyAdminHandoffService } from './databases/phpmyadmin-handoff-service.js';
import { startPhpMyAdminHandoffSocket } from './databases/phpmyadmin-handoff-socket.js';
import { createPowerDnsSecretRegistry } from './dns/powerdns-secret-registry.js';
import { prepareRootAuthStateOwnership } from './auth/root-auth-state-migration.js';
import { createRoundcubeConfigurationService } from './mail/roundcube-configuration.js';
import { createRoundcubeDomainMappingRegistry } from './mail/roundcube-domain-mapping-registry.js';
import { createRoundcubeDomainMappingService } from './mail/roundcube-domain-mapping-service.js';
import { createRoundcubeWebmailEndpointResolver } from './mail/roundcube-webmail-endpoint-resolver.js';
import { createRoundcubeSecretRegistry } from './mail/roundcube-secret-registry.js';
import { createServerDnsIdentityRegistry } from './dns/server-dns-identity-registry.js';
import { createServerRegistry } from './runtime/server-registry.js';
import { createTerminalCapabilityRegistry } from './terminal/terminal-capability-registry.js';
import { createTtydSessionManager } from './terminal/ttyd-session-manager.js';
import { createWebsiteMigrationLedger } from './migration/website-migration-ledger.js';
import { createWebsiteMigrationPolicyStore } from './migration/website-migration-policy.js';
import { createWebsiteProvisioningRuntime } from './provisioning/website-provisioning-runtime.js';
import {
  createWebsiteProvisioningJobAuthorizer,
  createWebsiteProvisioningLegacyJobGuard,
} from './provisioning/website-provisioning-job-authorization.js';
import { createWebsiteRegistry } from './websites/website-registry.js';
import { createSiteFileManager } from './files/site-file-manager.js';
import { createOperationSecretStore } from './auth/operation-secret-store.js';
import { createWebsiteBackupScheduleRegistry } from './backup/website-backup-schedule-registry.js';
import { createWebsiteBackupScheduler } from './backup/website-backup-scheduler.js';
import { createWebsiteCronRegistry } from './websites/website-cron-registry.js';
import { createWebsiteCronImpactProvider } from './websites/website-cron-impact.js';
import { createWebsiteCronOperationReceiptStore } from './websites/website-cron-operation-receipt.js';
import { createLocalWebsiteCronOperation } from './websites/local-website-cron-operation.js';
import { createWebsiteCronReconciliationProvider } from './websites/website-cron-reconciliation.js';
import { createWebsiteCronApplyService } from './websites/website-cron-apply-service.js';
import { createWebsitePhpToolsService } from './php/website-php-tools-service.js';
import { createStaticSiteCopyPlanner } from './websites/static-site-copy-plan.js';
import { createStaticSiteCopyTransfer } from './websites/static-site-copy-transfer.js';
import { createWebsiteStaticCopyService } from './websites/website-static-copy-service.js';
import { createPhpSiteCopyConnection } from './php/php-site-copy-connection.js';
import { createPhpSiteCopyPlanner } from './php/php-site-copy-plan.js';
import { createPhpSiteCopyTransfer } from './php/php-site-copy-transfer.js';
import { createPhpSiteCopyService } from './php/php-site-copy-service.js';
import { createSiteDatabaseCopyManager } from '@yunpanel/host-runtime/site-database-copy-manager';
import { createLocalWebsitePhpToolOperation } from './php/local-website-php-tool-operation.js';
import { createWebsitePhpToolActionService } from './php/website-php-tool-action-service.js';
import { createSiteMutationLock } from './websites/site-mutation-lock.js';
import { createWebsiteCachePolicyRegistry } from './websites/website-cache-policy-registry.js';
import { createWebsiteCacheService } from './websites/website-cache-service.js';
import { createPanelSettingsRegistry } from './panel/panel-settings-registry.js';
import { createPanelSettingsService } from './panel/panel-settings-service.js';
import { createWebsiteSftpKeyRuntime } from './websites/website-sftp-key-runtime.js';
import { createWebsiteSuspensionOperationRegistry } from './websites/website-suspension-operation-registry.js';
import { createWebsiteSuspensionRuntime } from './websites/website-suspension-runtime.js';
import { createWebsiteRemovalOperationRegistry } from './websites/website-removal-operation-registry.js';
import { createWebsiteRemovalDatabaseCleanup } from './websites/website-removal-database-cleanup.js';
import { createWebsiteRemovalRuntime } from './websites/website-removal-runtime.js';
import { createWebsiteRemovalWorker } from './websites/website-removal-worker.js';
import { createWebsiteProvisioningWorker } from './provisioning/website-provisioning-worker.js';
import { createWebsiteRemovalCleanupAdapters } from './websites/website-removal-cleanup-adapters.js';
import { createWebsiteRemovalPreview } from './websites/website-removal-plan.js';
import { previewResourceImpact } from './websites/resource-impact.js';
import { createAllWebsiteImpactProviders } from './websites/website-delete-impact-providers.js';
import { createPleskImporter } from './migration/plesk-importer.js';
import { createResticRepositoryRegistry } from './backup/restic-repository-registry.js';
import { createRcloneRemoteRegistry } from './backup/rclone-remote-registry.js';
import { createSystemWatchdogService } from './runtime/system-watchdog-service.js';
import { createOperationalNotificationSweep } from './panel/operational-notification-sweep.js';

const host = process.env.YUNPANEL_API_HOST ?? '127.0.0.1';
const port = Number.parseInt(process.env.YUNPANEL_API_PORT ?? '3001', 10);
const serverStorePath = process.env.YUNPANEL_SERVER_STORE ?? path.resolve('.data/server-registry.json');
const controlPlaneStateRoot = path.dirname(serverStorePath);
const domainStorePath = process.env.YUNPANEL_DOMAIN_STORE ?? path.resolve('.data/domain-registry.json');
const domainSuspensionOperationStorePath = process.env.YUNPANEL_DOMAIN_SUSPENSION_OPERATION_STORE
  ?? path.join(controlPlaneStateRoot, 'domain-suspension-operations.json');
const websiteSuspensionOperationStorePath = process.env.YUNPANEL_WEBSITE_SUSPENSION_OPERATION_STORE
  ?? path.join(controlPlaneStateRoot, 'website-suspension-operations.json');
const domainRemovalOperationStorePath = process.env.YUNPANEL_DOMAIN_REMOVAL_OPERATION_STORE
  ?? path.join(controlPlaneStateRoot, 'domain-removal-operations.json');
const websiteRemovalOperationStorePath = process.env.YUNPANEL_WEBSITE_REMOVAL_OPERATION_STORE
  ?? path.join(controlPlaneStateRoot, 'website-removal-operations.json');
const jobStorePath = process.env.YUNPANEL_JOB_STORE ?? path.resolve('.data/job-registry.json');
const backupOperationStorePath = process.env.YUNPANEL_BACKUP_OPERATION_STORE
  ?? path.join(controlPlaneStateRoot, 'backup-operation-registry.json');
const jobLogStorePath = path.resolve(path.dirname(jobStorePath), 'job-logs');
const certificateStorePath = process.env.YUNPANEL_CERTIFICATE_STORE ?? path.resolve('.data/certificate-registry.json');
const customCertificateRoot = path.join(path.dirname(certificateStorePath), 'custom-certificates');
const applicationStorePath = process.env.YUNPANEL_APPLICATION_STORE ?? path.resolve('.data/application-registry.json');
const applicationRuntimeBindingStorePath = process.env.YUNPANEL_APPLICATION_RUNTIME_BINDING_STORE
  ?? path.join(controlPlaneStateRoot, 'application-runtime-binding-registry.json');
const websiteStorePath = process.env.YUNPANEL_WEBSITE_STORE ?? path.resolve('.data/website-registry.json');
const websiteProvisioningStorePath = process.env.YUNPANEL_WEBSITE_PROVISIONING_STORE
  ?? path.join(controlPlaneStateRoot, 'website-provisioning-registry.json');
const websiteIsolationMigrationStorePath = process.env.YUNPANEL_WEBSITE_ISOLATION_MIGRATION_STORE
  ?? path.join(controlPlaneStateRoot, 'website-isolation-migration-registry.json');
const websiteSftpKeyStorePath = process.env.YUNPANEL_WEBSITE_SFTP_KEY_STORE
  ?? path.join(controlPlaneStateRoot, 'website-sftp-key-registry.json');
const websiteCronStorePath = process.env.YUNPANEL_WEBSITE_CRON_STORE
  ?? path.join(controlPlaneStateRoot, 'website-cron-registry.json');
const websiteCachePolicyStorePath = process.env.YUNPANEL_WEBSITE_CACHE_POLICY_STORE
  ?? path.join(controlPlaneStateRoot, 'website-cache-policies.json');
const websiteTrafficLogPath = process.env.YUNPANEL_WEBSITE_TRAFFIC_LOG ?? YUNPANEL_TRAFFIC_LOG_PATH;
const websiteTrafficStorePath = process.env.YUNPANEL_WEBSITE_TRAFFIC_STORE
  ?? path.join(controlPlaneStateRoot, 'website-traffic-ledger.json');
const websiteTrafficConfPath = process.env.YUNPANEL_WEBSITE_TRAFFIC_CONF ?? YUNPANEL_TRAFFIC_CONF_PATH;
const nginxSitesDir = process.env.YUNPANEL_NGINX_SITES_DIR ?? '/etc/nginx/sites-enabled';
const websiteTrafficAllowedLogDir = path.dirname(websiteTrafficLogPath);
const panelSettingsStorePath = process.env.YUNPANEL_PANEL_SETTINGS_STORE
  ?? path.join(controlPlaneStateRoot, 'panel-settings.json');
const aiPolicyStorePath = process.env.YUNPANEL_AI_POLICY_STORE
  ?? path.join(controlPlaneStateRoot, 'ai-policy.json');
const aiProviderStorePath = process.env.YUNPANEL_AI_PROVIDER_STORE
  ?? path.join(controlPlaneStateRoot, 'ai-providers.json');
const aiConversationStorePath = process.env.YUNPANEL_AI_CONVERSATION_STORE
  ?? path.join(controlPlaneStateRoot, 'ai-conversations.json');
const resticRepositoryStorePath = process.env.YUNPANEL_RESTIC_REPOSITORY_STORE
  ?? path.join(controlPlaneStateRoot, 'restic-repositories.json');
const rcloneRemoteStorePath = process.env.YUNPANEL_RCLONE_REMOTE_STORE
  ?? path.join(controlPlaneStateRoot, 'rclone-remotes.json');
const databaseBindingStorePath = process.env.YUNPANEL_DATABASE_BINDING_STORE
  ?? path.resolve('.data/database-binding-registry.json');
const databaseCredentialStorePath = process.env.YUNPANEL_DATABASE_CREDENTIAL_STORE
  ?? path.resolve('.data/database-credential-registry.json');
const websiteMigrationPolicyStorePath = process.env.YUNPANEL_WEBSITE_MIGRATION_POLICY_STORE ?? path.resolve('.data/website-migration-policy.json');
const websiteMigrationLedgerStorePath = process.env.YUNPANEL_WEBSITE_MIGRATION_LEDGER_STORE ?? path.resolve('.data/website-migration-ledger.json');
const dnsHostingStorePath = process.env.YUNPANEL_DNS_HOSTING_STORE ?? path.resolve('.data/dns-hosting-registry.json');
const dnsProviderCredentialStorePath = process.env.YUNPANEL_DNS_CREDENTIAL_STORE ?? path.resolve('.data/dns-provider-credential-registry.json');
const serverDnsIdentityStorePath = process.env.YUNPANEL_SERVER_DNS_IDENTITY_STORE
  ?? path.join(controlPlaneStateRoot, 'server-dns-identity-registry.json');
const powerDnsSecretStorePath = process.env.YUNPANEL_POWERDNS_SECRET_STORE
  ?? path.join(controlPlaneStateRoot, 'powerdns-secret-registry.json');
const dnsZoneTemplateStorePath = process.env.YUNPANEL_DNS_ZONE_TEMPLATE_STORE
  ?? path.join(controlPlaneStateRoot, 'dns-zone-template-registry.json');
const dnsZoneReapplyOperationStorePath = process.env.YUNPANEL_DNS_ZONE_REAPPLY_OPERATION_STORE
  ?? path.join(controlPlaneStateRoot, 'dns-zone-reapply-operations.json');
const dnsZoneRetirementOperationStorePath = process.env.YUNPANEL_DNS_ZONE_RETIREMENT_OPERATION_STORE
  ?? path.join(controlPlaneStateRoot, 'dns-zone-retirement-operations.json');
const dnsZoneOwnershipStorePath = process.env.YUNPANEL_DNS_ZONE_OWNERSHIP_STORE
  ?? path.join(controlPlaneStateRoot, 'dns-zone-ownership.json');
const mailDomainStorePath = process.env.YUNPANEL_MAIL_DOMAIN_STORE ?? path.resolve('.data/mail-domain-registry.json');
const mailDomainRemovalOperationStorePath = process.env.YUNPANEL_MAIL_DOMAIN_REMOVAL_OPERATION_STORE
  ?? path.join(controlPlaneStateRoot, 'mail-domain-removal-operations.json');
const mailDkimRootPath = process.env.YUNPANEL_MAIL_DKIM_ROOT ?? path.resolve('.data/mail-dkim');
const mailDkimRetirementStorePath = process.env.YUNPANEL_MAIL_DKIM_RETIREMENT_STORE
  ?? path.resolve('.data/mail-dkim-retirement-registry.json');
const mailServiceIdentityStorePath = process.env.YUNPANEL_MAIL_SERVICE_IDENTITY_STORE
  ?? path.resolve('.data/mail-service-identity-registry.json');
const mailSrsSecretStorePath = process.env.YUNPANEL_MAIL_SRS_SECRET_STORE
  ?? path.resolve('.data/mail-srs-secret-registry.json');
const roundcubeSecretStorePath = process.env.YUNPANEL_ROUNDCUBE_SECRET_STORE
  ?? path.resolve('.data/roundcube-secret-registry.json');
const roundcubeDomainMappingStorePath = process.env.YUNPANEL_ROUNDCUBE_DOMAIN_MAPPING_STORE
  ?? path.join(controlPlaneStateRoot, 'roundcube-domain-mapping-registry.json');
const mailboxStorePath = process.env.YUNPANEL_MAILBOX_STORE ?? path.resolve('.data/mailbox-registry.json');
const mailboxQuotaStorePath = process.env.YUNPANEL_MAILBOX_QUOTA_STORE ?? path.resolve('.data/mailbox-quota-registry.json');
const mailboxForwardingStorePath = process.env.YUNPANEL_MAILBOX_FORWARDING_STORE ?? path.resolve('.data/mailbox-forwarding-registry.json');
const mailAliasStorePath = process.env.YUNPANEL_MAIL_ALIAS_STORE ?? path.resolve('.data/mail-alias-registry.json');
const dockerWorkloadStorePath = process.env.YUNPANEL_DOCKER_WORKLOAD_STORE ?? path.resolve('.data/docker-workload-registry.json');
const applicationEnvironmentStorePath = process.env.YUNPANEL_APPLICATION_ENVIRONMENT_STORE ?? path.resolve('.data/application-environment-registry.json');
const authStorePath = process.env.YUNPANEL_AUTH_DB ?? path.join(path.dirname(serverStorePath), 'auth', 'auth.sqlite');
const internalProxyToken = process.env.YUNPANEL_INTERNAL_PROXY_TOKEN;
const publicOrigin = process.env.YUNPANEL_PUBLIC_ORIGIN ?? (process.env.NODE_ENV === 'development' ? 'http://127.0.0.1:5173' : undefined);
const ownerMfaRequiredRaw = process.env.YUNPANEL_OWNER_MFA_REQUIRED ?? 'true';
if (!['true', 'false'].includes(ownerMfaRequiredRaw)) {
  throw new Error('YUNPANEL_OWNER_MFA_REQUIRED must be true or false');
}
const ownerMfaRequired = ownerMfaRequiredRaw === 'true';
const localServerId = process.env.YUNPANEL_LOCAL_SERVER_ID?.trim() || null;
// Keep a recoverable zone snapshot for ordinary removal without requiring a
// separate manual server configuration step. Explicit operator values win.
const dnsZoneRetentionDaysRaw = process.env.YUNPANEL_DNS_ZONE_SNAPSHOT_RETENTION_DAYS?.trim() || '30';
const dnsZoneSnapshotRetentionDays = dnsZoneRetentionDaysRaw === null
  ? null
  : Number.parseInt(dnsZoneRetentionDaysRaw, 10);
const acmeEmail = process.env.YUNPANEL_ACME_EMAIL?.trim() || null;
const certificateRenewalIntervalMs = Number.parseInt(process.env.YUNPANEL_CERTIFICATE_RENEWAL_INTERVAL_MS ?? `${6 * 60 * 60 * 1000}`, 10);
const certificateRenewBeforeMs = Number.parseInt(process.env.YUNPANEL_CERTIFICATE_RENEW_BEFORE_MS ?? `${30 * 24 * 60 * 60 * 1000}`, 10);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('YUNPANEL_API_PORT must be a valid TCP port');
if (process.env.NODE_ENV !== 'development' && !/^[A-Za-z0-9_-]{43}$/.test(internalProxyToken ?? '')) {
  throw new Error('YUNPANEL_INTERNAL_PROXY_TOKEN is required in production');
}
if (process.env.NODE_ENV !== 'development' && !localServerId) {
  throw new Error('YUNPANEL_LOCAL_SERVER_ID is required in production');
}
if (dnsZoneRetentionDaysRaw !== null
  && (!/^[1-9]\d*$/.test(dnsZoneRetentionDaysRaw)
    || !Number.isSafeInteger(dnsZoneSnapshotRetentionDays)
    || dnsZoneSnapshotRetentionDays < 1
    || dnsZoneSnapshotRetentionDays > 3650)) {
  throw new Error('YUNPANEL_DNS_ZONE_SNAPSHOT_RETENTION_DAYS must be an integer between 1 and 3650');
}

// Observe the existing service generation before registry initialization, any
// local socket/runtime, worker or HTTP listener can create an API child.
const terminalGenerationBoundary = captureTerminalGenerationBoundary();

function reportLocalExecutorFault(error) {
  console.error(localExecutorFaultLine(error));
}

function reportPhpMyAdminHandoffFault(error) {
  const code = typeof error?.code === 'string' ? error.code : 'phpmyadmin_handoff_socket_fault';
  console.error(`[yunpanel-api] phpMyAdmin handoff unavailable code=${code}`);
}

function reportElFinderHandoffFault(error) {
  const code = typeof error?.code === 'string' ? error.code : 'elfinder_handoff_socket_fault';
  console.error(`[yunpanel-api] elFinder handoff unavailable code=${code}`);
}

function reportMailDiscoveryFault(error) {
  const code = typeof error?.code === 'string' ? error.code : 'mail_discovery_socket_fault';
  console.error(`[yunpanel-api] mail discovery unavailable code=${code}`);
}

function reportAuditFault(metadata) {
  const phase = ['link', 'complete', 'cancel'].includes(metadata?.phase) ? metadata.phase : 'unknown';
  const jobId = typeof metadata?.jobId === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(metadata.jobId) ? metadata.jobId : 'none';
  console.error(`[yunpanel-api] audit write failed phase=${phase} job=${jobId}`);
}

const registry = createServerRegistry({ filePath: serverStorePath });
await registry.init();
const durableJobRegistry = createDurableJobRegistry({
  filePath: jobStorePath,
  registryFactory: createJobRegistry,
  automaticReconciliation: true,
});
await durableJobRegistry.init();
const backupOperationRegistry = createBackupOperationRegistry({ filePath: backupOperationStorePath });
await backupOperationRegistry.init();
const projectBackupLocked = createBackupProjectLockProvider({ backupOperationRegistry });
const certificateRegistry = createCertificateRegistry({ filePath: certificateStorePath, customRoot: customCertificateRoot });
await certificateRegistry.init();
const certificateMaterialManager = createCertificateMaterialManager({ customRoot: customCertificateRoot });
const applicationRegistry = createApplicationRegistry({
  filePath: applicationStorePath,
  serverExists: async (serverId) => Boolean(await registry.getServer(serverId)),
});
await applicationRegistry.init();
const runtimeBindingRegistry = createApplicationRuntimeBindingRegistry({ filePath: applicationRuntimeBindingStorePath });
await runtimeBindingRegistry.init();
const dockerWorkloadRegistry = createDockerWorkloadRegistry({
  filePath: dockerWorkloadStorePath,
  serverExists: async (serverId) => Boolean(await registry.getServer(serverId)),
});
await dockerWorkloadRegistry.init();
const dockerComposeProjectBootstrap = createDockerComposeProjectRegistryBootstrap({
  env: process.env,
  serverRegistry: registry,
  beforeUpdateProject: ({ current, next }) => assertProjectUpdatePreservesProxyRoutes({
    project: current,
    nextServices: next.services,
    domainRegistry,
    jobRegistry,
    ErrorClass: DockerComposeProjectRegistryError,
  }),
});
await dockerComposeProjectBootstrap.projectRegistry.init();
const websiteRegistry = createWebsiteRegistry({
  filePath: websiteStorePath,
  serverExists: async (serverId) => Boolean(await registry.getServer(serverId)),
  getApplication: async (applicationId) => applicationRegistry.getApplication(applicationId),
  getDockerWorkload: async (workloadId) => dockerWorkloadRegistry.getWorkload(workloadId),
  getDockerComposeProject: async (projectId) => {
    const jobs = await durableJobRegistry.listJobs({ resourceType: 'docker_project', resourceId: projectId });
    if (jobs.some(job => job.operation === 'docker.compose.remove' && ['queued', 'running'].includes(job.status))) throw new Error('Compose project retirement is active');
    return dockerComposeProjectBootstrap.projectRegistry.getProject(projectId);
  },
});
await websiteRegistry.init();
const siteFileManager = createSiteFileManager({
  websiteRegistry,
  localServerId,
});
const siteMutationLock = createSiteMutationLock({
  root: path.join(controlPlaneStateRoot, 'locks', 'site-mutations'),
});
const websiteCronRegistry = createWebsiteCronRegistry({
  filePath: websiteCronStorePath,
  getWebsite: async (websiteId) => websiteRegistry.getWebsite(websiteId),
});
await websiteCronRegistry.init();
const websiteCronManager = createWebsiteCronManager();
const websiteCronOperationReceiptStore = createWebsiteCronOperationReceiptStore();
let localWebsiteCronOperation = null;
const websiteCronReconciliationProvider = localServerId
  ? createWebsiteCronReconciliationProvider({
    websiteCronRegistry,
    websiteCronManager,
    localServerId,
  })
  : null;
const websiteCronImpactProvider = localServerId
  ? createWebsiteCronImpactProvider({
    websiteCronRegistry,
    websiteCronManager,
    localServerId,
  })
  : null;
const phpCliToolManager = createPhpCliToolManager();
const websitePhpToolsService = createWebsitePhpToolsService({
  websiteRegistry,
  applicationRegistry,
  phpCliToolManager,
  phpFpmSiteManager: createPhpFpmSiteManager(),
  withApplicationLock: siteMutationLock.withApplicationLock,
});
// Assigned once the key and tenant stores exist; an automation actor has no panel session.
let authorizeApiKeyActor = async () => null;
const authorizeWebsitePhpActor = async (actor, websiteId) => {
  if (!actor || typeof actor.sessionId !== 'string' || typeof actor.userId !== 'string'
    || !['owner', 'site_manager', 'reseller', 'customer'].includes(actor.role)) return null;
  const session = authStore.getSessionById(actor.sessionId);
  if (!session) return authorizeApiKeyActor(actor, websiteId);
  if (session.user.id !== actor.userId) return null;
  if (session.user.active === false) return null;
  const validRole = session.user.role === actor.role
    || (session.user.role === 'site_manager' && ['reseller', 'customer'].includes(actor.role));
  if (!validRole) return null;
  if (actor.role === 'owner') {
    if (ownerMfaRequired && !authStore.mfa.enabled(actor.userId)) return null;
  } else if (!Array.isArray(session.user.websiteIds) || !session.user.websiteIds.includes(websiteId)) return null;
  return Object.freeze({ sessionId: session.id, userId: session.user.id, role: actor.role });
};
const authorizeWebsiteRemovalActor = async (actor, websiteId = null) => {
  if (!actor || typeof actor.sessionId !== 'string' || typeof actor.userId !== 'string'
    || !['owner', 'site_manager', 'reseller', 'customer'].includes(actor.role)) return null;
  const session = authStore.getSessionById(actor.sessionId);
  if (!session) return authorizeApiKeyActor(actor, websiteId);
  if (session.user.id !== actor.userId) return null;
  if (session.user.active === false) return null;
  const validRole = session.user.role === actor.role
    || (session.user.role === 'site_manager' && ['reseller', 'customer'].includes(actor.role));
  if (!validRole) return null;
  if (actor.role === 'owner') {
    if (ownerMfaRequired && !authStore.mfa.enabled(actor.userId)) return null;
  } else if (!websiteId || !Array.isArray(session.user.websiteIds) || !session.user.websiteIds.includes(websiteId)) {
    return null;
  }
  return Object.freeze({ sessionId: session.id, userId: session.user.id, role: actor.role });
};
const authorizeWebsiteRemovalSystemCron = async ({
  taskId,
  websiteId,
  applicationId,
  serverId,
} = {}) => {
  let operations;
  try { operations = await websiteRemovalOperationRegistry.listForWebsite(websiteId); }
  catch { return null; }
  if (!Array.isArray(operations)) return null;
  const candidates = operations.filter((operation) => (
    operation
    && operation.websiteId === websiteId
    && operation.applicationId === applicationId
    && operation.serverId === serverId
    && operation.status !== 'removed'
    && Array.isArray(operation.plan?.additional?.crons?.ids)
    && operation.plan.additional.crons.ids.includes(taskId)
    && operation.steps?.some((step) => step.kind === 'cron_cleanup' && step.status !== 'succeeded')
  ));
  if (candidates.length !== 1 || typeof websiteRemovalOperationRegistry.getActor !== 'function') return null;
  const operation = candidates[0];
  const actor = await websiteRemovalOperationRegistry.getActor(operation.id);
  const live = actor ? await authorizeWebsiteRemovalActor(actor, websiteId) : null;
  if (!live) return null;
  return Object.freeze({
    authorized: true,
    operationId: operation.id,
    userId: live.userId,
  });
};
let websitePhpToolActionService = null;
let wordpressToolkitService = null;
const operationSecretStore = createOperationSecretStore({ root: path.join(controlPlaneStateRoot, 'operation-secrets'), masterKey: process.env.YUNPANEL_SECRET_MASTER_KEY });
let localWebsitePhpToolOperation = null;
const websiteCachePolicyRegistry = createWebsiteCachePolicyRegistry({
  filePath: websiteCachePolicyStorePath,
  masterKey: process.env.YUNPANEL_SECRET_MASTER_KEY,
});
await websiteCachePolicyRegistry.init();
const cacheIsolationManager = createCacheIsolationManager();
const websiteCacheService = createWebsiteCacheService({
  websiteRegistry,
  applicationRegistry,
  cachePolicyRegistry: websiteCachePolicyRegistry,
  cacheIsolationManager,
});
const nginxManager = createNginxManager({
  sitesDir: nginxSitesDir,
  trafficLogPath: websiteTrafficLogPath,
  enableTrafficLimitGuard: true,
});
let websiteTrafficLedger = null;
let websiteTrafficEnforcer = null;
let websiteTrafficCoordinator = null;
let localRuntimeInstance = null;
function ensureLinuxTrafficEnforcer() {
  if (process.platform !== 'linux' || !localRuntimeInstance) return null;
  if (!websiteTrafficEnforcer) {
    websiteTrafficEnforcer = createWebsiteTrafficEnforcer({
      configPath: websiteTrafficConfPath,
      trafficLogPath: websiteTrafficLogPath,
      sitesDir: nginxSitesDir,
      nginxManager,
    });
    websiteTrafficCoordinator?.setEnforcer(websiteTrafficEnforcer);
  }
  return websiteTrafficEnforcer;
}
const beforeDomainActivate = async () => {
  if (process.platform !== 'linux' || !localRuntimeInstance) return;
  ensureLinuxTrafficEnforcer();
  if (websiteTrafficLedger) {
    await websiteTrafficLedger.sync().catch(() => {});
  }
  if (websiteTrafficCoordinator) {
    await websiteTrafficCoordinator.reconcileTrafficEnforcement({ syncLedger: false });
  }
};
const onDomainActivated = async () => {
  if (process.platform !== 'linux' || !localRuntimeInstance) return;
  ensureLinuxTrafficEnforcer();
  if (websiteTrafficCoordinator) {
    await websiteTrafficCoordinator.reconcileTrafficEnforcement({ syncLedger: false });
  }
};
const websiteProvisioningRuntime = createWebsiteProvisioningRuntime({
  filePath: websiteProvisioningStorePath,
  isolationMigrationFilePath: websiteIsolationMigrationStorePath,
  nginxManager,
  beforeDomainActivate: process.platform === 'linux' && Boolean(localServerId) ? beforeDomainActivate : null,
  onDomainActivated: process.platform === 'linux' && Boolean(localServerId) ? onDomainActivated : null,
  siteMutationLock,
  authorizeActor: authorizeWebsitePhpActor,
});
const authorizeWebsiteProvisioningChildJob = createWebsiteProvisioningJobAuthorizer({
  registry: websiteProvisioningRuntime.registry,
  websiteRegistry,
  authorizeActor: authorizeWebsitePhpActor,
  localServerId,
});
const requiresWebsiteProvisioningAuthorization = createWebsiteProvisioningLegacyJobGuard({
  registry: websiteProvisioningRuntime.registry,
});
const websiteSftpKeyRuntime = await createWebsiteSftpKeyRuntime({
  filePath: websiteSftpKeyStorePath,
  websiteRegistry,
  localServerId,
});
const databaseBindingRegistry = createDatabaseBindingRegistry({
  filePath: databaseBindingStorePath,
  serverExists: async (serverId) => Boolean(await registry.getServer(serverId)),
  getWebsite: async (websiteId) => websiteRegistry.getWebsite(websiteId),
  getApplication: async (applicationId) => applicationRegistry.getApplication(applicationId),
});
await databaseBindingRegistry.init();
const databaseCredentialRegistry = createDatabaseCredentialRegistry({
  filePath: databaseCredentialStorePath,
  masterKey: process.env.YUNPANEL_SECRET_MASTER_KEY,
  getDatabaseBinding: async (bindingId) => databaseBindingRegistry.getBinding(bindingId),
});
await databaseCredentialRegistry.init();
const databaseCredentialMaterializer = createDatabaseCredentialMaterializer({
  databaseBindingRegistry,
  databaseCredentialRegistry,
});
const localDatabaseCredentialOperation = createLocalDatabaseCredentialOperation({
  materializer: databaseCredentialMaterializer,
});
const websiteMigrationPolicy = createWebsiteMigrationPolicyStore({ filePath: websiteMigrationPolicyStorePath });
await websiteMigrationPolicy.init();
const migrationLedger = createWebsiteMigrationLedger({ filePath: websiteMigrationLedgerStorePath });
await migrationLedger.init();
const domainRegistry = createDomainRegistry({
  filePath: domainStorePath,
  serverExists: async (serverId) => Boolean(await registry.getServer(serverId)),
  getWebsite: async (websiteId) => websiteRegistry.getWebsite(websiteId),
  websiteBindingRequired: () => websiteMigrationPolicy.snapshot().websiteBindingRequired,
});
await domainRegistry.init();
const certificateRetentionDaysRaw = process.env.YUNPANEL_CERTIFICATE_RETENTION_DAYS;
const certificateRetentionDays = certificateRetentionDaysRaw !== undefined && /^\d+$/.test(certificateRetentionDaysRaw)
  ? Number.parseInt(certificateRetentionDaysRaw, 10)
  : DEFAULT_CERTIFICATE_RETENTION_DAYS;
const certificateMaterialGc = createCertificateMaterialGc({
  certificateRegistry,
  domainRegistry,
  certificateMaterialManager,
  acmeManager,
  defaultRetentionDays: certificateRetentionDays,
});
const dnsHostingRegistry = createDnsHostingRegistry({
  filePath: dnsHostingStorePath,
  getWebDomain: async (domainId) => domainRegistry.getDomain(domainId),
});
await dnsHostingRegistry.init();
const dnsProviderCredentialRegistry = createDnsProviderCredentialRegistry({
  filePath: dnsProviderCredentialStorePath,
  masterKey: process.env.YUNPANEL_SECRET_MASTER_KEY,
  getDnsZone: async (dnsZoneId) => dnsHostingRegistry.getZone(dnsZoneId),
});
await dnsProviderCredentialRegistry.init();
const serverDnsIdentityRegistry = createServerDnsIdentityRegistry({
  filePath: serverDnsIdentityStorePath,
  serverExists: async (serverId) => Boolean(await registry.getServer(serverId)),
});
await serverDnsIdentityRegistry.init();
const panelSettingsRegistry = createPanelSettingsRegistry({
  filePath: panelSettingsStorePath,
});
const aiPolicyStore = createAiPolicyStore({ filePath: aiPolicyStorePath });
await aiPolicyStore.init();
const aiProviderRegistry = createAiProviderRegistry({
  filePath: aiProviderStorePath,
  masterKey: process.env.YUNPANEL_SECRET_MASTER_KEY,
});
await aiProviderRegistry.init();
const powerDnsSecretRegistry = createPowerDnsSecretRegistry({
  filePath: powerDnsSecretStorePath,
  masterKey: process.env.YUNPANEL_SECRET_MASTER_KEY,
  serverExists: async (serverId) => Boolean(await registry.getServer(serverId)),
});
await powerDnsSecretRegistry.init();
const dnsZoneTemplateRegistry = createDnsZoneTemplateRegistry({
  filePath: dnsZoneTemplateStorePath,
  serverExists: async (serverId) => Boolean(await registry.getServer(serverId)),
});
await dnsZoneTemplateRegistry.init();
const powerDnsAuthoritativeService = localServerId
  ? createPowerDnsAuthoritativeService({
    localServerId,
    serverRegistry: registry,
    dnsIdentityRegistry: serverDnsIdentityRegistry,
    secretRegistry: powerDnsSecretRegistry,
  })
  : null;
const mailServiceIdentityRegistry = createMailServiceIdentityRegistry({
  filePath: mailServiceIdentityStorePath,
  getWebDomain: async (domainId) => domainRegistry.getDomain(domainId),
  getCertificate: async (certificateId) => certificateRegistry.getCertificate(certificateId),
});
await mailServiceIdentityRegistry.init();
const mailSrsSecretRegistry = createMailSrsSecretRegistry({
  filePath: mailSrsSecretStorePath,
  masterKey: process.env.YUNPANEL_SECRET_MASTER_KEY,
  serverExists: async (serverId) => Boolean(await registry.getServer(serverId)),
});
await mailSrsSecretRegistry.init();
const mailSrsConfigurationService = createMailSrsConfigurationService({
  mailServiceIdentityRegistry,
  mailSrsSecretRegistry,
});
const roundcubeSecretRegistry = createRoundcubeSecretRegistry({
  filePath: roundcubeSecretStorePath,
  serverExists: async (serverId) => Boolean(await registry.getServer(serverId)),
});
await roundcubeSecretRegistry.init();
const mailDomainRegistry = createMailDomainRegistry({
  filePath: mailDomainStorePath,
  getWebDomain: async (domainId) => domainRegistry.getDomain(domainId),
});
await mailDomainRegistry.init();
const roundcubeDomainMappingRegistry = createRoundcubeDomainMappingRegistry({
  filePath: roundcubeDomainMappingStorePath,
  getMailDomain: (mailDomainId) => mailDomainRegistry.getMailDomain(mailDomainId),
  getDomain: (domainId) => domainRegistry.getDomain(domainId),
  getCertificate: (certificateId) => certificateRegistry.getCertificate(certificateId),
  inspectCertificate: (input) => certificateMaterialManager.inspectStored(input),
});
await roundcubeDomainMappingRegistry.init();
const roundcubeConfigurationService = createRoundcubeConfigurationService({
  mailServiceIdentityRegistry,
  roundcubeSecretRegistry,
  roundcubeDomainMappingRegistry,
  certificateRegistry,
  certificateMaterialManager,
});
const mailDkimRegistry = createMailDkimRegistry({
  keyRoot: mailDkimRootPath,
  getMailDomain: (mailDomainId) => mailDomainRegistry.getMailDomain(mailDomainId),
});
await mailDkimRegistry.init();
const mailDkimRetirementRegistry = createMailDkimRetirementRegistry({
  filePath: mailDkimRetirementStorePath,
  getDkimKey: (mailDomainId) => mailDkimRegistry.getKey(mailDomainId),
});
await mailDkimRetirementRegistry.init();
const mailDiagnosticsInspector = createMailDiagnosticsInspector();
const mailDkimConfigurationService = createMailDkimConfigurationService({
  mailDomainRegistry,
  mailDkimRegistry,
  mailDiagnosticsInspector,
});
const mailboxRegistry = createMailboxRegistry({
  filePath: mailboxStorePath,
  masterKey: process.env.YUNPANEL_SECRET_MASTER_KEY,
  getMailDomain: async (mailDomainId) => mailDomainRegistry.getMailDomain(mailDomainId),
});
await mailboxRegistry.init();
const mailboxQuotaRegistry = createMailboxQuotaRegistry({
  filePath: mailboxQuotaStorePath,
  getMailbox: (mailboxId) => mailboxRegistry.getMailbox(mailboxId),
});
await mailboxQuotaRegistry.init();
const mailboxForwardingRegistry = createMailboxForwardingRegistry({
  filePath: mailboxForwardingStorePath,
  getMailbox: (mailboxId) => mailboxRegistry.getMailbox(mailboxId),
});
await mailboxForwardingRegistry.init();
const mailAliasRegistry = createMailAliasRegistry({
  filePath: mailAliasStorePath,
  getMailDomain: async (mailDomainId) => mailDomainRegistry.getMailDomain(mailDomainId),
  listMailboxes: (filter) => mailboxRegistry.listMailboxes(filter),
});
await mailAliasRegistry.init();
const mailConfigurationService = createMailConfigurationService({
  mailDomainRegistry,
  mailboxRegistry,
  mailAliasRegistry,
  mailboxQuotaRegistry,
  mailboxForwardingRegistry,
  domainRegistry,
  mailServiceIdentityRegistry,
  mailSrsConfigurationService,
  roundcubeDomainMappingRegistry,
});
const mailReadinessInspector = createMailReadinessInspector();
const mailProtocolHealthInspector = createMailProtocolHealthInspector();
const mailDiscoveryService = createMailDiscoveryService({
  mailDomainRegistry,
  domainRegistry,
  mailServiceIdentityRegistry,
});
let mailDiscoveryRuntime = null;
if (localServerId) {
  try {
    mailDiscoveryRuntime = await startMailDiscoverySocket({ mailDiscoveryService });
  } catch (error) {
    reportMailDiscoveryFault(error);
  }
}
const mailDiscoveryEndpointResolver = mailDiscoveryRuntime
  ? createMailDiscoveryEndpointResolver({
    mailDiscoveryService,
    mailDiscoveryRuntime,
    websiteProvisioningRegistry: websiteProvisioningRuntime.registry,
  })
  : Object.freeze({
    resolve: async () => null,
  });
const applicationEnvironmentRegistry = createApplicationEnvironmentRegistry({
  filePath: applicationEnvironmentStorePath,
  masterKey: process.env.YUNPANEL_SECRET_MASTER_KEY ?? null,
  applicationExists: async (applicationId) => Boolean(await applicationRegistry.getApplication(applicationId)),
});
await applicationEnvironmentRegistry.init();
websiteProvisioningRuntime.configureSftpKeys({ sftpKeyService: websiteSftpKeyRuntime.service });
websiteProvisioningRuntime.configureDomainControlPlane({ domainRegistry });
websiteProvisioningRuntime.configurePassengerEnvironment({ applicationEnvironmentRegistry });
websiteProvisioningRuntime.configurePassengerControlPlane({
  applicationRegistry,
  websiteRegistry,
  domainRegistry,
  runtimeBindingRegistry,
  localServerId,
});
websiteProvisioningRuntime.configurePythonControlPlane({
  applicationRegistry,
});
const jobLogStore = createJobLogStore({ directoryPath: jobLogStorePath });
await jobLogStore.init();
const journalLogReader = createJournalLogReader();
const nginxLogReader = createNginxLogReader();
const mailSmarthostRegistry = createMailSmarthostRegistry({
  filePath: process.env.YUNPANEL_MAIL_SMARTHOST_STORE ?? path.join(controlPlaneStateRoot, 'mail-smarthost.json'),
});
const mailSmarthostManager = createMailSmarthostManager();
const protectedPathAuthManager = createProtectedPathAuthManager();
const apiKeyStore = createApiKeyStore({
  filePath: process.env.YUNPANEL_API_KEY_STORE ?? path.join(controlPlaneStateRoot, 'api-keys.json'),
});
const tenantSiteStore = createTenantSiteStore({
  filePath: process.env.YUNPANEL_TENANT_SITE_STORE ?? path.join(controlPlaneStateRoot, 'tenant-sites.json'),
});
const licenseEntitlementService = createLicenseEntitlementService({
  filePath: process.env.YUNPANEL_LICENSE_STORE ?? path.join(controlPlaneStateRoot, 'license', 'entitlement.json'),
  publicOrigin,
  instanceId: localServerId,
  masterKey: process.env.YUNPANEL_SECRET_MASTER_KEY ?? null,
  development: process.env.NODE_ENV === 'development',
  offerUrl: process.env.YUNPANEL_PREMIUM_OFFER_URL,
  docsUrl: process.env.YUNPANEL_DOCS_URL,
});
authorizeApiKeyActor = createApiKeyActorAuthorizer({ apiKeyStore, tenantSiteStore, ownerMfaRequired,
  getAutomationUser: (userId) => authStore.getAutomationUser(userId), mfaEnabled: (userId) => authStore.mfa.enabled(userId) });
const databaseManager = createDatabaseManager();
registry.databaseSecurityHardener = () => databaseManager.hardenSecurityBaseline();
const crowdsecProtectionManager = createCrowdsecProtectionManager();
const managedServiceManager = createManagedServiceManager({
  databaseSecurityInspector: () => databaseManager.inspectSecurityBaseline(),
  configurePhpMyAdmin: () => createPhpMyAdminConfigurationService().configure(),
  configureCrowdsec: () => crowdsecProtectionManager.ensureFirewallBouncer(),
});
await prepareRootAuthStateOwnership({ filePath: authStorePath });
const liveSessions = createLiveSessionRegistry({ requireGenerationBoundary: true, generationBoundary: terminalGenerationBoundary });
const authStore = createAuthStore({ filePath: authStorePath, liveSessions });
const customerDatabaseQuotaCoordinator = createCustomerDatabaseQuotaCoordinator({
  hostingAccounts: authStore.hostingAccounts ?? authStore.users?.hostingAccounts ?? null,
  databaseBindingRegistry,
});
websiteTrafficLedger = createWebsiteTrafficLedger({
  filePath: websiteTrafficStorePath,
  logPath: websiteTrafficLogPath,
  isMeteredWebsite: async (websiteId) => {
    const normalizedId = typeof websiteId === 'string' ? websiteId.trim().toLowerCase() : '';
    if (!normalizedId) return false;
    const discovered = await discoverAppliedTrafficVhosts({
      domains: await domainRegistry.listDomains(),
      sitesDir: nginxSitesDir,
      allowedLogDir: websiteTrafficAllowedLogDir,
    });
    return discovered.dedicatedWebsiteIds.includes(normalizedId);
  },
  resolveLegacySources: async () => {
    const discovered = await discoverAppliedTrafficVhosts({
      domains: await domainRegistry.listDomains(),
      sitesDir: nginxSitesDir,
      allowedLogDir: websiteTrafficAllowedLogDir,
    });
    return discovered.legacySources;
  },
});
await websiteTrafficLedger.init();
websiteTrafficCoordinator = createWebsiteTrafficCoordinator({
  domainRegistry,
  websiteRegistry,
  hostingAccounts: authStore.hostingAccounts ?? authStore.users?.hostingAccounts ?? null,
  websiteTrafficLedger,
  websiteTrafficEnforcer: null,
  sitesDir: nginxSitesDir,
  allowedLogDir: websiteTrafficAllowedLogDir,
});
const diskQuotaCapabilityLookup = () => inspectNativeDiskQuotaSupport({ targetPath: '/var/www/yunpanel' });
const terminalCapabilityRegistry = createTerminalCapabilityRegistry({ liveSessions });
const terminalProcessManager = createTerminalProcessManager({ liveSessions });
const ttydSessionManager = createTtydSessionManager({ liveSessions });
liveSessions.configureWebsiteRecovery(recoverOwnedTerminalLease);
const auditedJobRegistry = createAuditedJobRegistry({
  registry: durableJobRegistry,
  audit: authStore.audit,
  resolveJobWebsite: async (input) => {
    if (input.resourceType === 'website') return input.resourceId;
    if (input.resourceType === 'application') {
      const sites = (await websiteRegistry.listWebsites({ serverId: input.serverId })).filter((site) => site.applicationId === input.resourceId);
      return sites.length === 1 ? sites[0].id : null;
    }
    if (input.resourceType === 'database') return (await databaseBindingRegistry.getByDatabase({ serverId: input.serverId, databaseName: input.resourceId }))?.websiteId ?? null;
    let domainId = input.resourceType === 'domain' ? input.resourceId : null;
    if (input.resourceType === 'certificate') domainId = (await certificateRegistry.getCertificate(input.resourceId))?.domainId;
    if (input.resourceType === 'mail_domain') domainId = (await mailDomainRegistry.getMailDomain(input.resourceId))?.webDomainId;
    if (!domainId) return null;
    const domain = await domainRegistry.getDomain(domainId);
    return domain?.serverId === input.serverId ? domain.websiteId ?? null : null;
  },
  onAuditError: reportAuditFault,
});
const jobRegistry = createDomainStageTargetJobRegistry({
  registry: auditedJobRegistry,
  domainRegistry,
  websiteRegistry,
  dockerComposeProjectRegistry: dockerComposeProjectBootstrap.projectRegistry,
  applicationRegistry,
  runtimeBindingRegistry,
  siteMutationLock,
});
let websiteStaticCopyService = null;
const authorizeWebsiteCopyActor = async (actor, websiteId) => {
  const session = authStore.getSessionById(actor.sessionId);
  const website = await websiteRegistry.getWebsite(websiteId);
  return session?.user.role === 'owner' && website?.serverId === localServerId
    && Boolean(await authorizeWebsitePhpActor(actor, websiteId));
};
if (localServerId) {
  const planner = createStaticSiteCopyPlanner({ localServerId, websiteRegistry, applicationRegistry, domainRegistry,
    websiteProvisioningRegistry: websiteProvisioningRuntime.registry, siteFileManager });
  const transfer = createStaticSiteCopyTransfer({ planner, siteFileManager, siteMutationLock });
  websiteStaticCopyService = createWebsiteStaticCopyService({ localServerId, planner, transfer, domainRegistry,
    jobRegistry, durableJobRegistry, authorizeActor: authorizeWebsiteCopyActor });
}
localWebsiteCronOperation = createLocalWebsiteCronOperation({
  websiteCronRegistry,
  websiteCronManager,
  receiptStore: websiteCronOperationReceiptStore,
  siteMutationLock,
  authorizeActor: authorizeWebsitePhpActor,
  authorizeSystemRemoval: authorizeWebsiteRemovalSystemCron,
});
websitePhpToolActionService = createWebsitePhpToolActionService({
  websitePhpToolsService,
  jobRegistry,
  authorizeActor: authorizeWebsitePhpActor,
  withApplicationLock: siteMutationLock.withApplicationLock,
});
localWebsitePhpToolOperation = createLocalWebsitePhpToolOperation({
  websitePhpToolsService,
  authorizeActor: authorizeWebsitePhpActor,
  siteMutationLock,
  wordpressToolkit: { execute: (payload, execution) => {
    if (!wordpressToolkitService) throw Object.assign(new Error('WordPress Toolkit is unavailable'), { code: 'wordpress_toolkit_unavailable' });
    return wordpressToolkitService.execute(payload, execution);
  } },
});

const aiToolRegistry = createAiToolRuntime({
  serverRegistry: registry,
  websiteRegistry,
  domainRegistry,
  applicationRegistry,
  jobRegistry,
  applicationEnvironmentRegistry,
  dnsHostingRegistry,
  certificateRegistry,
  mailDomainRegistry,
  databaseBindingRegistry,
  journalLogReader,
  nginxLogReader,
  localServerId,
});
const aiConversationService = createAiConversationService({
  filePath: aiConversationStorePath,
  providerRegistry: aiProviderRegistry,
  toolRegistry: aiToolRegistry,
  policyStore: aiPolicyStore,
  websiteRegistry,
  domainRegistry,
  applicationRegistry,
});
await aiConversationService.init();
const websiteCronApplyService = createWebsiteCronApplyService({
  websiteCronRegistry,
  jobRegistry,
  websiteRegistry,
  reconciliationProvider: websiteCronReconciliationProvider,
});
const panelSettingsService = createPanelSettingsService({
  panelSettingsRegistry,
  serverRegistry: registry,
  serverDnsIdentityRegistry,
  jobRegistry,
  localServerId,
  mailAntivirusHealthInspector: createMailAntivirusHealthInspector(),
});
const resticRepositoryRegistry = createResticRepositoryRegistry({
  filePath: resticRepositoryStorePath,
  masterKey: process.env.YUNPANEL_SECRET_MASTER_KEY ?? null,
});
await resticRepositoryRegistry.init();
const rcloneRemoteRegistry = createRcloneRemoteRegistry({
  filePath: rcloneRemoteStorePath,
  masterKey: process.env.YUNPANEL_SECRET_MASTER_KEY ?? null,
});
await rcloneRemoteRegistry.init();
const roundcubeDomainMappingService = createRoundcubeDomainMappingService({
  registry: roundcubeDomainMappingRegistry,
  roundcubeConfigurationService,
  jobRegistry,
});
const roundcubeWebmailEndpointResolver = createRoundcubeWebmailEndpointResolver({
  roundcubeDomainMappingRegistry,
  roundcubeConfigurationService,
  jobRegistry,
});
const dnsZoneReapplyRuntime = localServerId && powerDnsAuthoritativeService
  ? createDnsZoneReapplyRuntime({
    registry: createDnsZoneReapplyOperationRegistry({
      filePath: dnsZoneReapplyOperationStorePath,
    }),
    service: createDnsZoneReapplyService({
      domainRegistry,
      provisioningRegistry: websiteProvisioningRuntime.registry,
      dnsIdentityRegistry: serverDnsIdentityRegistry,
      dnsZoneTemplateRegistry,
      powerDnsSecretRegistry,
      mailIntentResolver: createDnsZoneMailIntentResolver({
        mailDomainRegistry,
        mailDkimRegistry,
        mailDkimRetirementRegistry,
        mailServiceIdentityRegistry,
        roundcubeWebmailEndpointResolver,
        discoveryEndpointResolver: mailDiscoveryEndpointResolver,
      }),
      localServerId,
    }),
  })
  : null;
if (dnsZoneReapplyRuntime) await dnsZoneReapplyRuntime.init();
const mailDomainRemovalRuntimeBundle = localServerId
  ? createMailDomainRemovalProductionRuntime({
    filePath: mailDomainRemovalOperationStorePath,
    mailDomainRegistry,
    domainRegistry,
    mailboxRegistry,
    mailAliasRegistry,
    mailboxQuotaRegistry,
    mailboxForwardingRegistry,
    mailDkimRegistry,
    mailConfigurationService,
    jobRegistry,
    roundcubeDomainMappingRegistry,
    roundcubeDomainMappingService,
    localServerId,
  })
  : null;
const mailDomainRemovalRuntime = mailDomainRemovalRuntimeBundle?.runtime ?? null;
if (mailDomainRemovalRuntime) await mailDomainRemovalRuntime.init();

const domainSuspensionRuntime = localServerId
  ? createDomainSuspensionRuntime({
    registry: createDomainSuspensionOperationRegistry({
      filePath: domainSuspensionOperationStorePath,
    }),
    service: createDomainSuspensionService({
      domainRegistry,
      jobRegistry,
      localServerId,
    }),
  })
  : null;
if (domainSuspensionRuntime) await domainSuspensionRuntime.init();
const websiteSuspensionRuntime = localServerId && domainSuspensionRuntime
  ? createWebsiteSuspensionRuntime({
    registry: createWebsiteSuspensionOperationRegistry({
      filePath: websiteSuspensionOperationStorePath,
    }),
    websiteRegistry,
    domainRegistry,
    domainSuspensionRuntime,
    localServerId,
  })
  : null;
const dnsZoneOwnershipRegistry = createDnsZoneOwnershipRegistry({ filePath: dnsZoneOwnershipStorePath });
await dnsZoneOwnershipRegistry.init();
const dnsZoneRetirementService = localServerId && powerDnsSecretRegistry
  ? createDnsZoneRetirementService({
    domainRegistry,
    powerDnsSecretRegistry,
    ownershipRegistry: dnsZoneOwnershipRegistry,
    provisioningRegistry: typeof websiteProvisioningRuntime?.registry?.listForDnsZone === 'function'
      ? websiteProvisioningRuntime.registry
      : null,
    mailDomainRegistry,
    jobRegistry,
    retentionPolicy: dnsZoneSnapshotRetentionDays === null
      ? null
      : { snapshotRetentionDays: dnsZoneSnapshotRetentionDays },
    localServerId,
  })
  : null;
const dnsZoneRetirementRuntime = dnsZoneRetirementService
  ? createDnsZoneRetirementRuntime({
    registry: createDnsZoneRetirementOperationRegistry({
      filePath: dnsZoneRetirementOperationStorePath,
    }),
    service: dnsZoneRetirementService,
  })
  : null;
if (dnsZoneRetirementRuntime) await dnsZoneRetirementRuntime.init();
const domainRemovalRuntimeBundle = localServerId && domainSuspensionRuntime && mailDomainRemovalRuntime && roundcubeDomainMappingService
  ? createDomainRemovalProductionRuntime({
    filePath: domainRemovalOperationStorePath,
    registry,
    applicationRegistry,
    websiteRegistry,
    domainRegistry,
    certificateRegistry,
    jobRegistry,
    dnsHostingRegistry,
    mailDomainRegistry,
    mailboxRegistry,
    dockerWorkloadRegistry,
    backupOperationRegistry,
    databaseBindingRegistry,
    websiteSftpKeyRegistry: websiteSftpKeyRuntime?.keyRegistry ?? null,
    runtimeBindingRegistry,
    domainSuspensionRuntime,
    dnsZoneRetirementService,
    dnsZoneRetirementRuntime,
    mailDomainRemovalRuntime,
    roundcubeDomainMappingRegistry,
    roundcubeDomainMappingService,
    websiteCronImpactProvider,
    certificateMaterialPurger: certificateMaterialGc,
    localServerId,
  })
  : null;
const domainRemovalRuntime = domainRemovalRuntimeBundle?.runtime ?? null;
if (domainRemovalRuntime) await domainRemovalRuntime.init();
const websiteRemovalOperationRegistry = createWebsiteRemovalOperationRegistry({
  filePath: websiteRemovalOperationStorePath,
});
let websitePhpCopyService = null;
if (localServerId) {
  const connection = createPhpSiteCopyConnection({ databaseCredentialRegistry });
  const planner = createPhpSiteCopyPlanner({ localServerId, websiteRegistry, applicationRegistry, domainRegistry,
    websiteProvisioningRegistry: websiteProvisioningRuntime.registry, databaseBindingRegistry, databaseCredentialRegistry,
    siteFileManager, inspectContract: connection.inspect });
  const transfer = createPhpSiteCopyTransfer({ planner, siteFileManager, siteMutationLock, connection, domainRegistry,
    databaseCopyManager: createSiteDatabaseCopyManager(), removalRegistry: websiteRemovalOperationRegistry });
  websitePhpCopyService = createPhpSiteCopyService({ localServerId, transfer, jobRegistry, durableJobRegistry,
    authorizeActor: authorizeWebsiteCopyActor });
}
const websiteRemovalCleanupAdapters = localServerId
  ? createWebsiteRemovalCleanupAdapters({
    websiteRegistry,
    applicationRegistry,
    applicationEnvironmentRegistry,
    websiteProvisioningRuntime,
  })
  : null;
const websiteRemovalDatabaseCleanup = createWebsiteRemovalDatabaseCleanup({ registry: websiteRemovalOperationRegistry, websiteRegistry,
  databaseBindingRegistry, databaseCredentialRegistry, databaseManager, databaseCredentialOperation: localDatabaseCredentialOperation });
const websiteRemovalRuntime = (localServerId && domainRemovalRuntime)
  ? createWebsiteRemovalRuntime({
    liveSessions,
    domainRegistry,
    registry: websiteRemovalOperationRegistry,
    previewProvider: async ({ websiteId }) => {
      const ws = await websiteRegistry.getWebsite(websiteId);
      if (!ws || ws.serverId !== localServerId) {
        throw new Error('Website not found on local server');
      }
      const imp = await previewResourceImpact({
        resourceType: 'website',
        resourceId: ws.id,
        operation: 'delete',
        targetServerId: null,
        registry,
        applicationRegistry,
        websiteRegistry,
        domainRegistry,
        certificateRegistry,
        jobRegistry,
        dnsHostingRegistry,
        mailDomainRegistry,
        additionalProviders: {
          dockerWorkloads: async () => [],
          backups: domainRemovalRuntimeBundle?.backupImpactProvider ?? (async () => []),
          webmailMappings: async () => [],
          mailboxes: async () => [],
          crons: websiteCronImpactProvider ?? (async () => []),
          ...createAllWebsiteImpactProviders({
            databaseBindingRegistry,
            websiteSftpKeyRegistry: websiteSftpKeyRuntime?.keyRegistry ?? null,
            runtimeBindingRegistry,
            websiteRegistry,
          }),
        },
      });
      const applicationState = ws.applicationId
        ? await applicationRegistry.getApplication(ws.applicationId)
        : null;
      return createWebsiteRemovalPreview({ website: ws, impact: imp, applicationState });
    },
    domainRemovalRuntime,
    websiteRegistry,
    applicationRegistry,
    applicationEnvironmentRegistry,
    databaseBindingRegistry,
    databaseCredentialRegistry,
    databaseCleanupHandler: websiteRemovalDatabaseCleanup.run,
    databaseCleanupInspector: websiteRemovalDatabaseCleanup.inspect,
    websiteSftpKeyRegistry: websiteSftpKeyRuntime?.keyRegistry ?? null,
    runtimeBindingRegistry,
    websiteCronRegistry,
    jobRegistry,
    directSystemdCleanupHandler: websiteRemovalCleanupAdapters?.directSystemdCleanupHandler ?? null,
    directSystemdCleanupInspector: websiteRemovalCleanupAdapters?.inspectDirectSystemdCleanup ?? null,
    fileCleanupHandler: websiteRemovalCleanupAdapters?.fileCleanupHandler ?? null,
    passengerEnvironmentCleanupHandler: websiteRemovalCleanupAdapters?.passengerEnvironmentCleanupHandler ?? null,
    unixIdentityCleanupHandler: websiteRemovalCleanupAdapters?.unixIdentityCleanupHandler ?? null,
    fileCleanupInspector: websiteRemovalCleanupAdapters?.inspectFileCleanup ?? null,
    unixIdentityCleanupInspector: websiteRemovalCleanupAdapters?.inspectUnixIdentityCleanup ?? null,
    siteMutationLock,
    hostingAllocationReleaseHandler: typeof (authStore.hostingAccounts ?? authStore.users?.hostingAccounts)?.siteAllocations?.releaseRemoved === 'function'
      ? (proof) => (authStore.hostingAccounts ?? authStore.users.hostingAccounts).siteAllocations.releaseRemoved(proof)
      : null,
    authorizeActor: authorizeWebsiteRemovalActor,
    automaticExecution: true,
  })
  : null;
if (websiteRemovalRuntime) await websiteRemovalRuntime.init();
if (websiteRemovalRuntime && domainRemovalRuntimeBundle) {
  websiteProvisioningRuntime.configureRetirementControlPlane({
    domainRegistry, websiteRegistry, applicationRegistry,
    websiteRemovalRegistry: websiteRemovalOperationRegistry,
    domainRemovalRegistry: domainRemovalRuntimeBundle.registry,
    localServerId,
  });
}
const websiteRemovalWorker = websiteRemovalRuntime ? createWebsiteRemovalWorker({ registry: websiteRemovalOperationRegistry,
  runtime: websiteRemovalRuntime, onError: failure => console.error(`[yunpanel-api] removal worker: ${failure.code}`) }) : null;
const websiteProvisioningWorker = createWebsiteProvisioningWorker({
  registry: websiteProvisioningRuntime.registry, runtime: websiteProvisioningRuntime, websiteRegistry,
  removalRegistry: websiteRemovalOperationRegistry,
  onError: failure => console.error(`[yunpanel-api] provisioning worker: ${failure.code} ${failure.operationId ?? ''}`.trim()),
});
const dockerComposeRuntime = await createDockerComposeRuntime({
  env: process.env,
  serverRegistry: registry,
  jobRegistry,
  projectRegistry: dockerComposeProjectBootstrap.projectRegistry,
  websiteRegistry,
  domainRegistry,
  siteMutationLock,
  liveSessions,
  projectBackupLocked,
});
const databaseCredentialApplyService = createDatabaseCredentialApplyService({
  databaseBindingRegistry,
  databaseCredentialRegistry,
  jobRegistry,
});
const phpMyAdminHandoffService = createPhpMyAdminHandoffService({
  databaseBindingRegistry,
  databaseCredentialRegistry,
  databaseCredentialApplyService,
  jobRegistry,
  liveSessions,
});
let phpMyAdminHandoffRuntime = null;
if (localServerId) {
  try {
    phpMyAdminHandoffRuntime = await startPhpMyAdminHandoffSocket({ phpMyAdminHandoffService });
  } catch (error) {
    reportPhpMyAdminHandoffFault(error);
  }
}
const elFinderHandoffService = localServerId
  ? createElFinderHandoffService({
    websiteRegistry,
    localServerId,
    runtimeInspector: (intent) => websiteProvisioningRuntime.handlers.elfinder.inspect({
      intent,
    }),
    liveSessions,
  })
  : null;
let elFinderHandoffRuntime = null;
if (elFinderHandoffService) {
  try {
    elFinderHandoffRuntime = await startElFinderHandoffSocket({ elFinderHandoffService });
  } catch (error) {
    reportElFinderHandoffFault(error);
  }
}
const websiteDatabaseInventoryProvider = () => databaseManager.inspect();
const websiteDatabaseHealthProvider = () => databaseManager.inspectSecurityBaseline();
websiteProvisioningRuntime.configureCertificateControlPlane({
  jobRegistry,
  certificateRegistry,
  domainRegistry,
  acmeEmail,
});
websiteProvisioningRuntime.configureWebmailCertificateControlPlane({
  jobRegistry,
  certificateRegistry,
  domainRegistry,
  mailDomainRegistry,
  acmeEmail,
});
websiteProvisioningRuntime.configureMailControlPlane({
  jobRegistry,
  mailDomainRegistry,
  domainRegistry,
  mailConfigurationService,
});
websiteProvisioningRuntime.configureMailDkimControlPlane({
  mailDomainRegistry,
  domainRegistry,
  mailDkimRegistry,
  jobRegistry,
  mailDkimConfigurationService,
});
websiteProvisioningRuntime.configureRoundcubeControlPlane({
  mailDomainRegistry,
  domainRegistry,
  roundcubeDomainMappingRegistry,
  roundcubeDomainMappingService,
  roundcubeWebmailEndpointResolver,
  jobRegistry,
});
websiteProvisioningRuntime.configureMailHealthControlPlane({
  mailDomainRegistry,
  domainRegistry,
  mailConfigurationService,
  mailReadinessInspector,
  mailProtocolHealthInspector,
  roundcubeWebmailEndpointResolver,
  mailDiscoveryEndpointResolver,
});
if (dnsZoneReapplyRuntime) {
  websiteProvisioningRuntime.configureMailDnsControlPlane({
    mailDomainRegistry,
    domainRegistry,
    mailDkimRegistry,
    dnsZoneReapplyRuntime,
  });
}
websiteProvisioningRuntime.configureDatabaseControlPlane({
  jobRegistry,
  databaseBindingRegistry,
  databaseCredentialRegistry,
  databaseCredentialApplyService,
  databaseCredentialMaterializer,
  databaseInventoryProvider: websiteDatabaseInventoryProvider,
  databaseHealthProvider: websiteDatabaseHealthProvider,
  databaseQuotaCoordinator: customerDatabaseQuotaCoordinator,
});
await websiteProvisioningRuntime.init();
const applicationDeployQueue = createApplicationDeployQueue({
  websiteRegistry, domainRegistry, runtimeBindingRegistry, localServerId, siteMutationLock,
  applicationRegistry,
  applicationEnvironmentRegistry,
  jobRegistry,
});
const applicationPassengerMigrationPreviewService = createApplicationPassengerMigrationPreviewService({
  applicationRegistry,
  websiteRegistry,
  domainRegistry,
  localServerId,
});
const applicationPassengerMigrationService = createApplicationPassengerMigrationService({
  previewService: applicationPassengerMigrationPreviewService,
  applicationRegistry,
  domainRegistry,
  certificateRegistry,
  runtimeBindingRegistry,
  jobRegistry,
});
const pleskImporter = localServerId
  ? createPleskImporter({ localServerId })
  : null;
let websiteBackupOperationService = null;
const backupScheduleRegistry = createWebsiteBackupScheduleRegistry({ filePath: path.join(controlPlaneStateRoot, 'website-backup-schedules.json') });
let backupScheduler = null;
const authorizeWebsiteBackupSchedule = async grant => {
  const record = await backupScheduleRegistry.get(grant.scheduleId);
  const user = authStore.getAutomationUser(grant.userId);
  const website = await websiteRegistry.getWebsite(grant.websiteId);
  return Boolean(record?.enabled && record.revision === grant.scheduleRevision && record.websiteId === grant.websiteId
    && record.serverId === grant.serverId && record.serverId === localServerId && website?.serverId === record.serverId
    && record.creatorId === grant.userId && record.creatorRole === grant.role && user?.role === grant.role
    && user.revision === record.creatorRevision && user.passwordChangedAt === record.creatorPasswordChangedAt
    && (!ownerMfaRequired || authStore.mfa.enabled(user.id)));
};
let operationalNotifications = null;
const systemWatchdogService = createSystemWatchdogService({
  // Throttling lives in the notification service, so each sweep can simply report what it sees.
  onSweepReport: async (report) => {
    for (const incident of report.incidents ?? []) {
      if (incident.type !== 'service') continue;
      await operationalNotifications?.notifyServiceOutage({
        serviceId: incident.targetId,
        status: incident.code,
        critical: incident.critical === true,
        message: incident.message,
      });
    }
  },
  serverRegistry: registry,
  jobRegistry,
  localRuntime: () => localRuntimeInstance,
  inspectServices: (serviceIds) => inspectAllowlistedServices(serviceIds),
  daemons: () => ({
    renewalScheduler: {
      name: 'renewalScheduler',
      status: () => ({ healthy: true, status: 'active' }),
    },
    ...(phpMyAdminHandoffRuntime ? {
      phpMyAdminHandoff: {
        name: 'phpMyAdminHandoff',
        status: () => ({ healthy: true, status: 'active' }),
      },
    } : {}),
    ...(elFinderHandoffRuntime ? {
      elFinderHandoff: {
        name: 'elFinderHandoff',
        status: () => ({ healthy: true, status: 'active' }),
      },
    } : {}),
    ...(mailDiscoveryRuntime ? {
      mailDiscovery: {
        name: 'mailDiscovery',
        status: () => ({ healthy: true, status: 'active' }),
      },
    } : {}),
  }),
});
const listener = createAuthenticatedApi({
  automationHandler: createAutomationHandler({ apiKeyStore }),
  store: authStore,
  publicOrigin,
  development: process.env.NODE_ENV === 'development',
  ownerMfaRequired,
  proxyToken: internalProxyToken,
  trustedProxyIps: process.env.YUNPANEL_TRUSTED_PROXY_IPS,
  licenseEntitlementService,
  setupOfferUrl: process.env.YUNPANEL_PREMIUM_OFFER_URL,
  docsUrl: process.env.YUNPANEL_DOCS_URL,
  onCustomerQuotaUpdated: async () => {
    if (process.platform !== 'linux' || !localRuntimeInstance) return;
    try {
      await websiteTrafficCoordinator.reconcileTrafficEnforcement({ syncLedger: true });
    } catch (error) {
      const code = typeof error?.code === 'string' ? error.code : 'website_traffic_reconcile_failed';
      console.error(`[yunpanel-api] traffic enforcement reconcile failed code=${code}`);
    }
  },
  toolGatewayAuthorizer: async ({ gateway, request, session }) => {
    if (gateway.id === 'phpmyadmin') {
      const gatewaySession = request.headers['x-yunpanel-phpmyadmin-session'];
      if (typeof gatewaySession !== 'string' || gatewaySession.includes(',')) return false;
      return Boolean(await phpMyAdminHandoffService.authorizeGatewaySession(gatewaySession, {
        sessionId: session.id,
        userId: session.user.id,
        role: session.user.role,
        websiteIds: session.user.websiteIds,
      }));
    }
    if (gateway.id === 'elfinder') {
      if (!elFinderHandoffService) return false;
      const serverId = request.headers['x-yunpanel-elfinder-server-id'];
      const websiteId = request.headers['x-yunpanel-elfinder-website-id'];
      const websiteRevisionRaw = request.headers['x-yunpanel-elfinder-website-revision'];
      const applicationId = request.headers['x-yunpanel-elfinder-application-id'];
      const unixUser = request.headers['x-yunpanel-elfinder-unix-user'];
      if ([serverId, websiteId, websiteRevisionRaw, applicationId, unixUser]
        .some((value) => typeof value !== 'string' || value.includes(','))) return false;
      if (!/^[1-9][0-9]*$/.test(websiteRevisionRaw)) return false;
      const websiteRevision = Number.parseInt(websiteRevisionRaw, 10);
      if (!Number.isSafeInteger(websiteRevision)) return false;
      return Boolean(await elFinderHandoffService.authorizeGatewayState({
        serverId,
        websiteId,
        websiteRevision,
        applicationId,
        unixUser,
      }, {
        role: session.user.role,
        websiteIds: session.user.websiteIds,
      }));
    }
    if (gateway.id !== 'ttyd') return false;
    const toolSessionId = request.headers['x-yunpanel-tool-session'];
    const transport = request.headers['x-yunpanel-tool-transport'];
    if (typeof toolSessionId !== 'string' || toolSessionId.includes(',')
      || !['http', 'websocket'].includes(transport)) return false;
    return Boolean(ttydSessionManager.authorize(toolSessionId, {
      ownerSessionId: session.id,
      userId: session.user.id,
      markConnected: transport === 'websocket',
    }));
  },
  publicWebhookHandler: createGithubWebhookHandler({
    applicationRegistry,
    applicationEnvironmentRegistry,
    queueApplicationDeploy: applicationDeployQueue,
    localServerId,
  }),
  createHandler: () => createDockerComposeApiHandler({
    runtime: dockerComposeRuntime,
    domainRegistry,
    jobRegistry,
    siteMutationLock,
    localServerId,
    baseHandler: createApp({
      requireDurableStores: true,
      registry,
      domainRegistry,
      jobRegistry,
      aiToolRegistry,
      aiAudit: authStore.audit,
      licenseEntitlementService,
      authorizeWebsiteActor: authorizeWebsitePhpActor,
      userAdminStore: authStore.users,
      operationalNotificationStore: path.join(controlPlaneStateRoot, 'operational-notifications.json'),
      ownerEmailLookup: () => authStore.ownerRecoveryEmail(),
      onOperationalNotificationService: (service) => { operationalNotifications = service; },
      aiPolicyStore,
      aiProviderRegistry,
      aiConversationService,
      domainSuspensionRuntime,
      dnsZoneRetirementImpactService: dnsZoneRetirementService,
      dnsZoneRetirementRuntime,
      dnsZoneOwnershipRegistry,
      backupOperationRegistry,
      durableJobRegistry,
      websiteBackupOperationStorePath: path.join(controlPlaneStateRoot, 'website-backup-operations.json'),
      onWebsiteBackupRuntime: (service) => { websiteBackupOperationService = service; },
      backupScheduleRegistry,
      authorizeWebsiteBackupSchedule,
      getAutomationUser: (userId) => authStore.getAutomationUser(userId),
      operationSecretStore,
      onWordPressToolkitRuntime: (service) => { wordpressToolkitService = service; },
      backupJobStorePath: jobStorePath,
      projectBackupLocked,
      dockerComposeProjectRegistry: dockerComposeRuntime.projectRegistry,
      dockerComposeObserver: dockerComposeRuntime.observer,
      certificateRegistry,
      certificateMaterialManager,
      certificateMaterialGc,
      applicationRegistry,
      runtimeBindingRegistry,
      applicationPassengerMigrationPreviewService,
      applicationPassengerMigrationService,
      websiteRegistry,
      websiteProvisioningRuntime,
      nginxManager,
      websiteSftpKeyService: websiteSftpKeyRuntime.service,
      databaseBindingRegistry,
      databaseCredentialRegistry,
      databaseCredentialApplyService,
      databaseQuotaCoordinator: customerDatabaseQuotaCoordinator,
      websiteTrafficLedger,
      websiteTrafficCoordinator,
      diskQuotaCapabilityLookup,
      ...(process.platform === 'linux' && Boolean(localServerId) ? { beforeDomainActivate, onDomainActivated } : {}),
      phpMyAdminHandoffService: phpMyAdminHandoffRuntime ? phpMyAdminHandoffService : null,
      elFinderHandoffService: elFinderHandoffRuntime ? elFinderHandoffService : null,
      siteFileManager,
      websiteStaticCopyService,
      websitePhpCopyService,
      databaseInventoryProvider: () => databaseManager.inspect(),
      databaseManager,
      databaseHealthProvider: () => databaseManager.inspectSecurityBaseline(),
      databaseSecurityHardener: () => databaseManager.hardenSecurityBaseline(),
      websiteMigrationPolicy,
      migrationLedger,
      dnsHostingRegistry,
      dnsProviderCredentialRegistry,
      ...(powerDnsAuthoritativeService ? {
        serverDnsIdentityRegistry,
        powerDnsAuthoritativeService,
        powerDnsSecretRegistry,
        dnsZoneTemplateRegistry,
        dnsZoneReapplyRuntime,
      } : {}),
      ...(dnsZoneSnapshotRetentionDays === null ? {} : {
        dnsZoneRetirementPolicy: { snapshotRetentionDays: dnsZoneSnapshotRetentionDays },
      }),
      mailDomainRegistry,
      mailDkimRegistry,
      mailDkimRetirementRegistry,
      mailDiagnosticsInspector,
      mailDkimConfigurationService,
      mailServiceIdentityRegistry,
      roundcubeWebmailEndpointResolver,
      mailSrsConfigurationService,
      mailboxRegistry,
      mailboxQuotaRegistry,
      mailboxForwardingRegistry,
      mailAliasRegistry,
      mailConfigurationService,
      roundcubeConfigurationService,
      roundcubeDomainMappingRegistry,
      roundcubeDomainMappingService,
      dockerWorkloadRegistry,
      dockerContainerConsoleInspector: dockerComposeRuntime.containerConsoleInspector,
      applicationEnvironmentRegistry,
      applicationDeployQueue,
      journalLogReader,
      nginxLogReader,
      mailSmarthostRegistry,
      apiKeyStore,
      tenantSiteStore,
      mailSmarthostManager,
      protectedPathAuthManager,
      jobLogStore,
      websiteSuspensionRuntime,
      domainRemovalRuntime,
      websiteRemovalRuntime,
      websiteCronImpactProvider,
      websiteCronApplyService,
      websitePhpToolsService,
      websitePhpToolActionService,
      websiteCacheService,
      panelSettingsService,
      siteMutationLock,
      localServerId,
      terminalCapabilityRegistry,
      ttydSessionManager,
      pleskImporter,
      resticRepositoryRegistry,
      rcloneRemoteRegistry,
      systemWatchdogService,
    }),
  }),
});

const localRuntime = await startConfiguredLocalRuntime({
  env: process.env,
  hostname: os.hostname(),
  jobStorePath,
  runtimeVersion: API_VERSION,
  registry,
  jobRegistry,
  domainRegistry,
  certificateRegistry,
  applicationRegistry,
  applicationEnvironmentRegistry,
  websiteRegistry,
  runtimeBindingRegistry,
  mailDomainRegistry,
  mailServiceIdentityRegistry,
  mailConfigurationService,
  mailDkimConfigurationService,
  roundcubeConfigurationService,
  dnsProviderCredentialRegistry,
  jobLogStore,
  recoverRunningJobs: async () => {
    await websiteBackupOperationService?.recoverStartup();
    await websiteStaticCopyService?.recoverStartup();
    await websitePhpCopyService?.recoverStartup();
  },
  onDomainActivated: process.platform === 'linux' ? onDomainActivated : null,
  onWebsitePhpToolReceiptRecorded: async (payload) => { if (payload.actionId === 'wp.toolkit') await wordpressToolkitService?.releaseSecret(payload); },
  createOperations: (options) => dockerComposeRuntime.extendLocalOperations(createLocalHostOperations({
    ...options,
    nginxManager,
    managedServiceManager,
    ...(process.platform === 'linux' ? { beforeDomainActivate } : {}),
    databaseManager,
    databaseCredentialOperation: localDatabaseCredentialOperation,
    websiteCronOperation: localWebsiteCronOperation,
    websitePhpToolOperation: localWebsitePhpToolOperation,
    websiteBackupOperation: websiteBackupOperationService,
    websiteStaticCopyOperation: websiteStaticCopyService,
    websitePhpCopyOperation: websitePhpCopyService,
    passengerReleaseOperation:createLocalPassengerReleaseOperation({applicationRegistry,websiteRegistry,domainRegistry,certificateRegistry,
      applicationEnvironmentRegistry,runtimeBindingRegistry,provisioningRegistry:websiteProvisioningRuntime.registry,siteMutationLock,localServerId,
      loadGitCredential: applicationId => applicationEnvironmentRegistry.materializeDeploymentCredential(applicationId)}),
    passengerRestartOperation:createLocalPassengerRestartOperation({applicationRegistry,websiteRegistry,domainRegistry,applicationEnvironmentRegistry,siteMutationLock}),
    authorizeWebsiteProvisioning: authorizeWebsiteProvisioningChildJob,
    authorizePanelJob: createPanelJobAuthorizer({
      authStore,
      ownerMfaRequired,
      authorizeWebsiteActor: authorizeWebsitePhpActor,
    }),
    authorizeWebsiteBackupScheduleJob: authorizeWebsiteBackupSchedule,
    requiresWebsiteProvisioningAuthorization,
  })),
  inspectServices: inspectAllowlistedServices,
  inspectDocker,
  inspectNginx,
  onError: reportLocalExecutorFault,
});
localRuntimeInstance = localRuntime;
const renewalScheduler = startCertificateRenewalScheduler({
  certificateRegistry,
  jobRegistry,
  dnsProviderCredentialRegistry,
  intervalMs: certificateRenewalIntervalMs,
  renewBeforeMs: certificateRenewBeforeMs,
});
if (process.platform === 'linux' && Boolean(localRuntime)) {
  try {
    await createNginxLoginProtectionManager({
      configPath: process.env.YUNPANEL_NGINX_LOGIN_PROTECTION_CONF || undefined,
      nginxManager,
    }).apply();
  } catch (error) {
    const code = typeof error?.code === 'string' ? error.code : 'nginx_login_protection_startup_failed';
    console.warn(`[yunpanel-api] nginx login protection skipped code=${code}`);
  }
}
let websiteTrafficTimer = null;
if (process.platform === 'linux' && Boolean(localRuntime)) {
  ensureLinuxTrafficEnforcer();
  try {
    await websiteTrafficCoordinator.reconcileTrafficEnforcement({ syncLedger: true });
  } catch (error) {
    const code = typeof error?.code === 'string' ? error.code : 'website_traffic_startup_reconcile_failed';
    console.error(`[yunpanel-api] initial traffic reconcile skipped code=${code}`);
  }
  websiteTrafficTimer = setInterval(() => {
    void websiteTrafficCoordinator.reconcileTrafficEnforcement({ syncLedger: true }).catch((error) => {
      const code = typeof error?.code === 'string' ? error.code : 'website_traffic_periodic_reconcile_failed';
      console.error(`[yunpanel-api] periodic traffic reconcile failed code=${code}`);
    });
  }, 60_000);
  websiteTrafficTimer.unref?.();
}
websiteRemovalWorker?.start();
websiteProvisioningWorker.start();
if (websiteBackupOperationService && localRuntime) {
  backupScheduler = createWebsiteBackupScheduler({ scheduleRegistry: backupScheduleRegistry, operationService: websiteBackupOperationService,
    authorizeSchedule: authorizeWebsiteBackupSchedule, serverId: localServerId,
    onError: (failure) => console.error(`[yunpanel-api] backup scheduler: ${failure.code}`) });
  backupScheduler.start();
}
systemWatchdogService.startPeriodicSweep({ intervalMs: 60_000, serverId: localServerId });
if (operationalNotifications) createOperationalNotificationSweep({ service: operationalNotifications }).start();
const server = http.createServer({ headersTimeout: 15_000, requestTimeout: 30_000 }, listener);
const terminalAuthenticator = createLiveConnectionAuthenticator({
  store: authStore,
  publicOrigin,
  development: process.env.NODE_ENV === 'development',
  ownerMfaRequired,
  proxyToken: internalProxyToken,
  trustedProxyIps: process.env.YUNPANEL_TRUSTED_PROXY_IPS,
});
const terminalWebSocket = createTerminalWebSocketServer({
  ...terminalAuthenticator,
  terminalCapabilityRegistry,
  terminalProcessManager,
  liveSessions,
  audit: authStore.audit,
  licenseEntitlementService,
});
server.on('upgrade', terminalWebSocket.handleUpgrade);
server.listen(port, host, () => {
  console.log(`[yunpanel-api] listening on http://${host}:${port}`);
  console.log(`[yunpanel-api] server store=${serverStorePath}`);
  console.log(`[yunpanel-api] domain store=${domainStorePath}`);
  console.log(`[yunpanel-api] domain suspension operation store=${domainSuspensionOperationStorePath}`);
  console.log(`[yunpanel-api] domain removal operation store=${domainRemovalOperationStorePath}`);
  console.log(`[yunpanel-api] website removal operation store=${websiteRemovalOperationStorePath}`);
  console.log(`[yunpanel-api] DNS zone retirement operation store=${dnsZoneRetirementOperationStorePath}`);
  console.log(`[yunpanel-api] job store=${jobStorePath}`);
  console.log(`[yunpanel-api] backup operation store=${backupOperationStorePath}`);
  console.log(`[yunpanel-api] job log store=${jobLogStorePath}`);
  console.log(`[yunpanel-api] certificate store=${certificateStorePath}`);
  console.log(`[yunpanel-api] application store=${applicationStorePath}`);
  console.log(`[yunpanel-api] application runtime binding store=${applicationRuntimeBindingStorePath}`);
  console.log(`[yunpanel-api] website store=${websiteStorePath}`);
  console.log(`[yunpanel-api] website provisioning store=${websiteProvisioningStorePath}`);
  console.log(`[yunpanel-api] website isolation migration store=${websiteIsolationMigrationStorePath}`);
  console.log(`[yunpanel-api] Website SFTP key store=${websiteSftpKeyStorePath}`);
  console.log(`[yunpanel-api] Website cron store=${websiteCronStorePath}`);
  console.log(`[yunpanel-api] database binding store=${databaseBindingStorePath}`);
  console.log(`[yunpanel-api] database credential store=${databaseCredentialStorePath}`);
  console.log(`[yunpanel-api] website migration policy store=${websiteMigrationPolicyStorePath}`);
  console.log(`[yunpanel-api] website migration ledger store=${websiteMigrationLedgerStorePath}`);
  console.log(`[yunpanel-api] DNS hosting store=${dnsHostingStorePath}`);
  console.log(`[yunpanel-api] DNS credential store=${dnsProviderCredentialStorePath}`);
  console.log(`[yunpanel-api] server DNS identity store=${serverDnsIdentityStorePath}`);
  console.log(`[yunpanel-api] PowerDNS secret store=${powerDnsSecretStorePath}`);
  console.log(`[yunpanel-api] mail Domain store=${mailDomainStorePath}`);
  console.log(`[yunpanel-api] mail Domain removal operation store=${mailDomainRemovalOperationStorePath}`);
  console.log(`[yunpanel-api] mail DKIM root=${mailDkimRootPath}`);
  console.log(`[yunpanel-api] mail DKIM retirement store=${mailDkimRetirementStorePath}`);
  console.log(`[yunpanel-api] mail service identity store=${mailServiceIdentityStorePath}`);
  console.log(`[yunpanel-api] mail SRS secret store=${mailSrsSecretStorePath}`);
  console.log(`[yunpanel-api] Roundcube secret store=${roundcubeSecretStorePath}`);
  console.log(`[yunpanel-api] Roundcube Domain mapping store=${roundcubeDomainMappingStorePath}`);
  console.log(`[yunpanel-api] mailbox store=${mailboxStorePath}`);
  console.log(`[yunpanel-api] mailbox quota store=${mailboxQuotaStorePath}`);
  console.log(`[yunpanel-api] mailbox forwarding store=${mailboxForwardingStorePath}`);
  console.log(`[yunpanel-api] mail alias store=${mailAliasStorePath}`);
  console.log(`[yunpanel-api] Docker workload store=${dockerWorkloadStorePath}`);
  console.log(`[yunpanel-api] Docker Compose project store=${dockerComposeRuntime.paths.projects}`);
  console.log(`[yunpanel-api] Docker Compose environment store=${dockerComposeRuntime.paths.environments}`);
  console.log(`[yunpanel-api] Docker registry credential store=${dockerComposeRuntime.paths.credentials}`);
  console.log(`[yunpanel-api] application environment store=${applicationEnvironmentStorePath}`);
  console.log(`[yunpanel-api] secret store=${applicationEnvironmentRegistry.secretStoreConfigured ? 'configured' : 'not configured'}`);
  console.log(`[yunpanel-api] authentication=${authStore.configured() ? 'configured' : 'local setup required'}`);
  console.log(`[yunpanel-api] phpMyAdmin handoff=${phpMyAdminHandoffRuntime ? 'enabled' : 'disabled'}`);
  console.log(`[yunpanel-api] elFinder handoff=${elFinderHandoffRuntime ? 'enabled' : 'disabled'}`);
  console.log(`[yunpanel-api] mail discovery=${mailDiscoveryRuntime ? 'enabled' : 'disabled'}`);
  console.log('[yunpanel-api] ttyd sessions=enabled on-demand Unix socket');
  console.log(`[yunpanel-api] plesk importer=${pleskImporter ? 'enabled' : 'disabled'}`);
  console.log(`[yunpanel-api] local execution=${localRuntime ? `enabled server=${localRuntime.serverId} operations=${localRuntime.operations.length}` : 'disabled'}`);
  console.log(`[yunpanel-api] site files=${localServerId ? `enabled server=${localServerId}` : 'disabled'}`);
  console.log('[yunpanel-api] system watchdog=enabled');
});

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[yunpanel-api] received ${signal}, shutting down`);
  if (websiteTrafficTimer) clearInterval(websiteTrafficTimer);
  systemWatchdogService.stop();
  renewalScheduler.stop();
  if (websiteRemovalWorker) await websiteRemovalWorker.stop();
  await websiteProvisioningWorker.stop();
  if (backupScheduler) {
    try { await backupScheduler.stop(); }
    catch { console.error('[yunpanel-api] backup scheduler shutdown failed'); }
  }
  if (phpMyAdminHandoffRuntime) {
    try { await phpMyAdminHandoffRuntime.close(); }
    catch { console.error('[yunpanel-api] phpMyAdmin handoff shutdown failed'); }
  }
  if (elFinderHandoffRuntime) {
    try { await elFinderHandoffRuntime.close(); }
    catch { console.error('[yunpanel-api] elFinder handoff shutdown failed'); }
  }
  if (mailDiscoveryRuntime) {
    try { await mailDiscoveryRuntime.close(); }
    catch { console.error('[yunpanel-api] mail discovery shutdown failed'); }
  }
  liveSessions.closeAll('server_shutdown');
  terminalWebSocket.closeAll('server_shutdown');
  ttydSessionManager.closeAll('server_shutdown');
  const closePromise = new Promise((resolve) => {
    server.close((error) => resolve(error ?? null));
  });
  let runtimeStopFailed = false;
  if (localRuntime) {
    try { await localRuntime.stop(); }
    catch {
      runtimeStopFailed = true;
      console.error('[yunpanel-api] local runtime shutdown failed');
    }
  }
  const serverCloseError = await closePromise;
  authStore.close();
  if (serverCloseError || runtimeStopFailed) {
    console.error('[yunpanel-api] shutdown incomplete');
    process.exitCode = 1;
  }
}
process.on('SIGINT', () => { void shutdown('SIGINT'); });
process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
