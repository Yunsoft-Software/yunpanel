import { normalizePassengerReleaseResult } from '../applications/passenger-release-job-result.js';
import { canonicalMailReloadOutcome } from '../certificates/certificate-mail-reload.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  createOperationEnvelope,
  DOCKER_COMPOSE_OPERATIONS,
  DOCKER_VOLUME_OPERATIONS,
  isWebsiteCopyOperation,
  MANAGED_SERVICE_ACTIONS,
  MANAGED_SERVICE_IDS,
  MANAGED_NODE_RUNTIME_MAJORS,
  OPERATIONS,
} from '@yunpanel/protocol';
import { normalizeGitDeploymentTarget, sanitizeLogMessage } from '@yunpanel/shared';
import {
  DatabaseBackupJobResultError,
  sanitizeDatabaseBackupResult,
} from '../databases/database-backup-job-result.js';
import {
  DatabaseCredentialJobResultError,
  sanitizeDatabaseCredentialResult,
} from '../databases/database-credential-job-result.js';
import { sanitizeDatabaseJobResult } from '../databases/database-job-result.js';
import {
  DatabaseRestoreJobResultError,
  sanitizeDatabaseRestoreResult,
} from '../databases/database-restore-job-result.js';
import {
  DockerComposeJobResultError,
  sanitizeDockerComposeJobResult,
} from '../docker/docker-compose-job-result.js';
import { sanitizeDockerVolumeJobResult } from '../docker/docker-volume-job-result.js';
import { safeLocalOperationError } from '../runtime/local-execution-error.js';
import {
  MailDataJobResultError,
  sanitizeMailDataBackupResult,
  sanitizeMailDataDeleteResult,
  sanitizeMailDataRestoreResult,
} from '../mail/mail-data-job-result.js';
import { managedServiceStatePolicy } from '../runtime/managed-service-state-policy.js';
import { JOB_RESOURCE_TYPES } from './job-resource-types.js';
import { sanitizeNodePassengerMigrationResult } from '../applications/node-passenger-migration-job-result.js';
import { operationErrorDiagnosis } from './operation-diagnosis.js';
import { sanitizeWebsiteCronJobResult } from '../websites/website-cron-job-result.js';
import { sanitizeWebsitePhpToolJobResult } from '../php/website-php-tool-job-result.js';
import { normalizeWebsiteProvisioningJobAuthorization } from '../provisioning/website-provisioning-job-authorization.js';
import { createProcessStoreLock } from '../runtime/process-store-lock.js';
import { normalizeWebsiteBackupScheduleAuthorization } from '../backup/website-backup-schedule-authorization.js';
import { readJsonWithFallback, writeTextAtomic } from '@yunpanel/shared/json-file-store';

const STORE_VERSION = 1;
const JOB_STATUSES = new Set(['queued', 'running', 'succeeded', 'failed', 'cancelled']);
const RESOURCE_TYPES = new Set(JOB_RESOURCE_TYPES);
const DOCKER_COMPOSE_OPERATION_SET = new Set(DOCKER_COMPOSE_OPERATIONS);
const ASYNC_OPERATIONS = new Set([
  OPERATIONS.DOMAIN_STAGE,
  OPERATIONS.DOMAIN_ACTIVATE,
  OPERATIONS.SSL_ISSUE,
  OPERATIONS.SSL_RENEW,
  OPERATIONS.APP_STATIC_DEPLOY,
  OPERATIONS.APP_STATIC_ROLLBACK,
  OPERATIONS.APP_NODE_DEPLOY,
  OPERATIONS.APP_NODE_PASSENGER_DEPLOY,
  OPERATIONS.APP_NODE_PASSENGER_ROLLBACK,
  OPERATIONS.APP_NODE_ROLLBACK,
  OPERATIONS.APP_NODE_RESTART,
  OPERATIONS.APP_NODE_STATUS,
  OPERATIONS.APP_NODE_PROCESS,
  OPERATIONS.APP_NODE_PASSENGER_MIGRATE,
  OPERATIONS.APP_PYTHON_DEPLOY,
  OPERATIONS.APP_PYTHON_ROLLBACK,
  OPERATIONS.APP_PYTHON_RESTART,
  OPERATIONS.APP_PYTHON_STATUS,
  OPERATIONS.SYSTEM_NODE_RUNTIMES_INSPECT,
  OPERATIONS.SYSTEM_NODE_RUNTIME_INSTALL,
  OPERATIONS.SYSTEM_PACKAGES_INSPECT,
  OPERATIONS.SYSTEM_SERVICES_INSPECT,
  OPERATIONS.SYSTEM_SERVICE_INSTALL,
  OPERATIONS.SYSTEM_SERVICE_CONTROL,
  OPERATIONS.SYSTEM_UPGRADE,
  OPERATIONS.DATABASE_INSPECT,
  OPERATIONS.DATABASE_CREATE,
  OPERATIONS.DATABASE_DELETE,
  OPERATIONS.DATABASE_BACKUP,
  OPERATIONS.DATABASE_RESTORE,
  OPERATIONS.DATABASE_CREDENTIAL_APPLY,
  OPERATIONS.DATABASE_CREDENTIAL_DELETE,
  OPERATIONS.DNS_RECORD_APPLY,
  OPERATIONS.MAIL_CONFIG_APPLY,
  OPERATIONS.MAIL_CONFIG_ROLLBACK,
  OPERATIONS.MAIL_DKIM_APPLY,
  OPERATIONS.MAIL_DATA_BACKUP,
  OPERATIONS.MAIL_DATA_RESTORE,
  OPERATIONS.MAIL_DATA_DELETE,
  OPERATIONS.ROUNDCUBE_CONFIG_APPLY,
  OPERATIONS.CRON_APPLY,
  OPERATIONS.CRON_REMOVE,
  OPERATIONS.WEBSITE_PHP_ACTION,
  OPERATIONS.WEBSITE_BACKUP_ACTION,
  OPERATIONS.WEBSITE_STATIC_COPY,
  OPERATIONS.WEBSITE_PHP_COPY,
]);
for (const op of DOCKER_COMPOSE_OPERATIONS) ASYNC_OPERATIONS.add(op);
for (const op of DOCKER_VOLUME_OPERATIONS) ASYNC_OPERATIONS.add(op);
const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const COMMIT_PATTERN = /^[a-f0-9]{40}$/i;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NODE_SERVICE_PATTERN = /^yunpanel-node-[a-f0-9]{16}\.service$/;
const PYTHON_SERVICE_PATTERN = /^yunpanel-python-[a-f0-9]{16}\.service$/;
const SYSTEMD_STATE_PATTERN = /^[a-z0-9-]{1,40}$/;
const PACKAGE_VERSION_PATTERN = /^[A-Za-z0-9.+:~_-]{1,100}$/;
const PACKAGE_NAME_PATTERN = /^[a-z0-9][a-z0-9.+-]{0,100}$/;
const SYSTEMD_UNIT_PATTERN = /^[a-z0-9@_.-]{1,120}\.service$/;
const NODE_VERSION_PATTERN = /^v(\d{1,2})\.\d{1,3}\.\d{1,3}$/;
const MANAGED_SERVICE_ID_SET = new Set(MANAGED_SERVICE_IDS);
const MANAGED_SERVICE_ACTION_SET = new Set(MANAGED_SERVICE_ACTIONS);
const MANAGED_SERVICE_HEALTH_STATUS_SET = new Set([
  'ready', 'installed', 'not_installed', 'inactive', 'unknown', 'configuration_invalid',
]);
const MANAGED_SERVICE_CONFIGURATION_STATUS_SET = new Set([
  'not_checked', 'not_applicable', 'valid', 'invalid',
]);
const MAX_ARTIFACT_FILES = 100_000;
const MAX_ARTIFACT_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_COPY_FILE_BYTES = 16 * 1024 * 1024;
const MAX_PHP_COPY_DATABASE_BYTES = 16 * 1024 * 1024;
const MAX_PHP_COPY_TABLES = 256;
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{16,200}$/;
export const RETRYABLE_PREFLIGHT_AUTH_FAILURES = Object.freeze(new Set([
  'website_provisioning_job_authorization_unavailable',
  'website_provisioning_job_authorization_required',
  'website_provisioning_job_actor_forbidden',
]));

export const TRANSIENT_JOB_ERROR_CODES = Object.freeze(new Set([
  ...RETRYABLE_PREFLIGHT_AUTH_FAILURES,
  'dns_provider_rate_limited',
  'dns_provider_unavailable',
  'dns_provider_snapshot_stale',
  'apt_update_failed',
  'managed_service_apt_update_failed',
  'managed_service_operation_in_progress',
  'node_runtime_install_in_progress',
  'upgrade_in_progress',
  'database_connection_unavailable',
  'database_operation_in_progress',
  'process_store_locked',
  'site_mutation_locked',
  'ETIMEDOUT',
  'ECONNRESET',
  'ECONNREFUSED',
  'EAI_AGAIN',
  'EBUSY',
]));

function extractErrorCode(error) {
  if (typeof error === 'string') return error;
  if (!error || typeof error !== 'object') return null;
  if (typeof error.code === 'string') return error.code;
  if (typeof error.error?.code === 'string') return error.error.code;
  if (typeof error.message === 'string') {
    if (TRANSIENT_JOB_ERROR_CODES.has(error.message)) return error.message;
    for (const code of TRANSIENT_JOB_ERROR_CODES) {
      if (error.message === code || error.message.includes(code)) return code;
    }
    return error.message;
  }
  return null;
}

export function isTransientJobError(error) {
  const code = extractErrorCode(error);
  if (!code || typeof code !== 'string') return false;
  return TRANSIENT_JOB_ERROR_CODES.has(code);
}

export function isPermanentJobError(error) {
  const code = extractErrorCode(error);
  if (!code || typeof code !== 'string') return false;
  return !TRANSIENT_JOB_ERROR_CODES.has(code);
}

export function classifyJobError(error) {
  const code = extractErrorCode(error);
  if (!code || typeof code !== 'string') return 'unknown';
  return TRANSIENT_JOB_ERROR_CODES.has(code) ? 'transient' : 'permanent';
}

const enqueueCreated = Symbol('yunpanel.job.enqueueCreated');

export class JobRegistryError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = 'JobRegistryError';
    this.code = code;
    this.status = status;
  }
}

export function normalizeJobAuthorization(value, { optional = false } = {}) {
  if (value === null || value === undefined) {
    if (optional) return null;
    throw new JobRegistryError('job_authorization_required', 'Job authorization is required', 403);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new JobRegistryError('job_authorization_invalid', 'Job authorization is invalid', 400);
  }
  if (value.kind === 'website_provisioning') {
    return normalizeWebsiteProvisioningJobAuthorization(value, { optional });
  }
  if (value.kind === 'website_backup_schedule') return normalizeWebsiteBackupScheduleAuthorization(value);
  if (typeof value.actorId === 'string' && value.actorId.trim() && typeof value.role === 'string' && value.role.trim()) {
    const norm = {
      actorId: value.actorId.trim(),
      role: value.role.trim(),
    };
    if (typeof value.websiteId === 'string' && value.websiteId.trim()) {
      norm.websiteId = value.websiteId.trim();
    }
    if (typeof value.userId === 'string' && value.userId.trim()) {
      norm.userId = value.userId.trim();
    }
    if (typeof value.sessionId === 'string' && value.sessionId.trim()) {
      norm.sessionId = value.sessionId.trim();
    }
    if (value.kind === 'panel') {
      norm.kind = 'panel'; norm.scope = value.scope; norm.serverId = value.serverId;
    }
    return Object.freeze(norm);
  }
  return Object.freeze({ ...value });
}

// The same user, role and resource scope in a newer panel session; every other field must match exactly.
function isSameActorInAnotherSession(existingAuth, requestAuth) {
  if (!existingAuth || !requestAuth
    || typeof existingAuth.sessionId !== 'string' || typeof requestAuth.sessionId !== 'string'
    || typeof existingAuth.actorId !== 'string' || typeof existingAuth.role !== 'string') {
    return false;
  }
  const { sessionId: _existingSession, ...existingScope } = existingAuth;
  const { sessionId: _requestSession, ...requestScope } = requestAuth;
  return JSON.stringify(existingScope) === JSON.stringify(requestScope);
}

function isAuthorizedActor(existingAuth, retryAuth) {
  if (!existingAuth) return true;
  if (!retryAuth) return false;
  if (existingAuth.kind === 'website_provisioning') {
    return retryAuth.kind === 'website_provisioning'
      && existingAuth.operationId === retryAuth.operationId
      && existingAuth.websiteId === retryAuth.websiteId
      && existingAuth.stepId === retryAuth.stepId;
  }
  if (retryAuth.role === 'owner') return true;
  if (existingAuth.role === 'owner' && retryAuth.role !== 'owner') return false;
  if (existingAuth.websiteId && retryAuth.websiteId && existingAuth.websiteId !== retryAuth.websiteId) {
    return false;
  }
  if (existingAuth.actorId && retryAuth.actorId && existingAuth.actorId !== retryAuth.actorId) {
    return false;
  }
  return true;
}

function emptyState() {
  return { version: STORE_VERSION, jobs: [] };
}

const DEFAULT_JOB_RETENTION_DAYS = 30;
const MAX_JOB_RETENTION_DAYS = 3650;
const DAY_MS = 24 * 60 * 60 * 1000;
const ARCHIVABLE_JOB_STATUSES = new Set(['succeeded', 'failed', 'cancelled']);

export function jobRetentionDaysFromEnv(env = process.env) {
  const raw = env.YUNPANEL_JOB_RETENTION_DAYS?.trim();
  if (!raw) return DEFAULT_JOB_RETENTION_DAYS;
  const days = Number.parseInt(raw, 10);
  if (!/^[1-9]\d*$/.test(raw) || days > MAX_JOB_RETENTION_DAYS) {
    throw new JobRegistryError('invalid_job_retention', `YUNPANEL_JOB_RETENTION_DAYS must be an integer between 1 and ${MAX_JOB_RETENTION_DAYS}`);
  }
  return days;
}

/** Finished jobs older than the retention period move here; they stay readable by id and idempotency key. */
export function jobArchivePathFor(filePath) {
  return `${filePath}.archive.json`;
}

function isNonRetryableOperation(operation) {
  return isWebsiteCopyOperation(operation) || operation === OPERATIONS.DOCKER_VOLUME_DELETE;
}

function publicJob(job) {
  const proto = job?.payload != null ? { payload: structuredClone(job.payload) } : Object.prototype;
  const result = Object.create(proto);
  Object.assign(result, {
    id: job.id,
    serverId: job.serverId,
    type: job.type,
    operation: job.operation,
    resourceType: job.resourceType,
    resourceId: job.resourceId,
    status: job.status,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    attempts: job.attempts,
    ...(job.availableAt ? { availableAt: job.availableAt } : {}),
    ...(job.manualRetry ? { manualRetry: job.manualRetry } : {}),
    ...(typeof job.retryExhausted === 'boolean' ? { retryExhausted: job.retryExhausted } : {}),
    ...(isNonRetryableOperation(job.operation) && job.status === 'failed'
      ? { permanentError: true, manualRetryAllowed: false } : {}),
    result: job.result == null ? null : structuredClone(job.result),
    error: job.error == null ? null : structuredClone(job.error),
  });
  return result;
}

function websiteCopyResultCounts(operation, result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return null;
  const { filesCopied, bytesCopied } = result;
  if (operation === OPERATIONS.WEBSITE_PHP_COPY) {
    const { tablesCopied, databaseBytes } = result;
    if (filesCopied !== 1 || !Number.isSafeInteger(bytesCopied) || bytesCopied < 1 || bytesCopied > MAX_COPY_FILE_BYTES
      || !Number.isSafeInteger(tablesCopied) || tablesCopied < 1 || tablesCopied > MAX_PHP_COPY_TABLES
      || !Number.isSafeInteger(databaseBytes) || databaseBytes < 1 || databaseBytes > MAX_PHP_COPY_DATABASE_BYTES) return null;
    return { filesCopied, bytesCopied, tablesCopied, databaseBytes };
  }
  if (!Number.isSafeInteger(filesCopied) || filesCopied < 0 || filesCopied > 20_000
    || !Number.isSafeInteger(bytesCopied) || bytesCopied < 0 || bytesCopied > 256 * 1024 * 1024
    || bytesCopied > filesCopied * MAX_COPY_FILE_BYTES) return null;
  return { filesCopied, bytesCopied };
}

function publicResult(operation, result) {
  if (result === null || result === undefined) return null;
  if (isWebsiteCopyOperation(operation)) return websiteCopyResultCounts(operation, result);
  if (operation === OPERATIONS.SSL_ISSUE || operation === OPERATIONS.SSL_RENEW) {
    const output = {};
    for (const field of ['certName', 'validFrom', 'validTo', 'fingerprint256', 'status']) {
      if (typeof result[field] === 'string') output[field] = sanitizeLogMessage(result[field]).message.slice(0, 253);
    }
    if (result.reloadOutcome?.service === 'nginx' && result.reloadOutcome.stage === 'reload'
      && ['succeeded', 'failed'].includes(result.reloadOutcome.status)) {
      output.reloadOutcome = { service: 'nginx', status: result.reloadOutcome.status, stage: 'reload',
        ...(result.reloadOutcome.status === 'failed' ? { error: 'certificate_nginx_reload_failed' } : {}) };
    }
    const mailReloadOutcome = canonicalMailReloadOutcome(result.mailReloadOutcome);
    if (mailReloadOutcome) output.mailReloadOutcome = mailReloadOutcome;
    for (const [field, limit] of [['subject', 500], ['issuer', 500], ['subjectAltName', 2000]]) {
      if (typeof result[field] === 'string') output[field] = sanitizeLogMessage(result[field]).message.slice(0, limit);
      else if (result[field] === null) output[field] = null;
    }
    if (Array.isArray(result.domains)) {
      output.domains = result.domains.filter((domain) => typeof domain === 'string').slice(0, 21)
        .map((domain) => sanitizeLogMessage(domain).message.slice(0, 253));
    }
    if (typeof result.staging === 'boolean') output.staging = result.staging;
    if (typeof result.dryRun === 'boolean') output.dryRun = result.dryRun;
    return output;
  }
  return structuredClone(result);
}

function diagnosisScope(operation) {
  if (operation === OPERATIONS.DOMAIN_STAGE || operation === OPERATIONS.DOMAIN_ACTIVATE) return 'nginx';
  if (operation === OPERATIONS.DNS_RECORD_APPLY) return 'dns';
  if (operation === OPERATIONS.SSL_ISSUE || operation === OPERATIONS.SSL_RENEW) return 'certificate';
  return null;
}

export function jobPublicView(job) {
  if (!job || typeof job !== 'object') return null;
  const view = publicJob(job);
  Object.setPrototypeOf(view, Object.prototype);
  delete view.payload;
  view.result = publicResult(job.operation, job.result);
  view.error = job.error ? safeLocalOperationError(job.error) : null;
  const scope = job.status === 'failed' ? diagnosisScope(job.operation) : null;
  if (scope) view.diagnosis = operationErrorDiagnosis(scope, view.error?.code);
  return Object.freeze(view);
}

function enqueueResult(job, created) {
  const result = publicJob(job);
  Object.defineProperty(result, enqueueCreated, { value: created === true });
  return result;
}

export function isNewlyEnqueuedJob(job) {
  return typeof job?.[enqueueCreated] === 'boolean' ? job[enqueueCreated] : null;
}

function idempotencyDigest(input) {
  return createHash('sha256').update(JSON.stringify({
    serverId: input.serverId,
    type: input.type,
    operation: input.operation,
    payload: input.payload,
    resourceType: input.resourceType,
    resourceId: input.resourceId,
  })).digest('hex');
}

function validateError(error) {
  const safe = safeLocalOperationError(error);
  if (safe?.code === 'local_operation_failed' && typeof error?.code === 'string') {
    if (['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'EAI_AGAIN', 'EBUSY'].includes(error.code)) {
      return { code: error.code, message: `The host operation encountered a temporary network or system error (${error.code}).` };
    }
  }
  return safe;
}

function boundedString(value, maxLength) {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength ? value : null;
}

function normalizeUuid(value) {
  return typeof value === 'string' && UUID_PATTERN.test(value) ? value.toLowerCase() : null;
}

function sanitizeDomainArray(domains) {
  if (!Array.isArray(domains) || domains.length < 1 || domains.length > 21 || domains.some((domain) => !boundedString(domain, 253))) {
    throw new JobRegistryError('invalid_job_result', 'Certificate job result domains are invalid');
  }
  return [...domains];
}

function sanitizeCertificateValidation(result) {
  const certName = boundedString(result.certName, 253);
  if (!certName || result.staging !== true || result.status !== 'validated') {
    throw new JobRegistryError('invalid_job_result', 'Certificate validation result is invalid');
  }
  return { certName, domains: sanitizeDomainArray(result.domains), staging: true, status: 'validated' };
}

function sanitizeCertificateMetadata(result) {
  const certName = boundedString(result.certName, 253);
  const certificatePath = boundedString(result.certificatePath, 500);
  const fullchainPath = boundedString(result.fullchainPath, 500);
  const privateKeyPath = boundedString(result.privateKeyPath, 500);
  const validFrom = boundedString(result.validFrom, 80);
  const validTo = boundedString(result.validTo, 80);
  const fingerprint256 = boundedString(result.fingerprint256, 160);

  if (!certName || !certificatePath || !fullchainPath || !privateKeyPath || !validFrom || !validTo || !fingerprint256) {
    throw new JobRegistryError('invalid_job_result', 'Certificate job result metadata is incomplete');
  }

  const sanitized = {
    certName,
    certificatePath,
    fullchainPath,
    privateKeyPath,
    validFrom,
    validTo,
    fingerprint256,
    subject: boundedString(result.subject, 500),
    issuer: boundedString(result.issuer, 500),
    subjectAltName: boundedString(result.subjectAltName, 2000),
  };
  if (Array.isArray(result.domains)) sanitized.domains = sanitizeDomainArray(result.domains);
  if (typeof result.staging === 'boolean') sanitized.staging = result.staging;
  if (typeof result.status === 'string') sanitized.status = result.status.slice(0, 40);
  if (typeof result.dryRun === 'boolean') sanitized.dryRun = result.dryRun;
  if (result.reloadOutcome !== undefined) {
    const outcome = result.reloadOutcome;
    if (!outcome || outcome.service !== 'nginx' || outcome.stage !== 'reload'
      || !['succeeded', 'failed'].includes(outcome.status)
      || Object.keys(outcome).some(key => !['service', 'status', 'stage', 'error'].includes(key))
      || (outcome.status === 'failed' ? outcome.error !== 'certificate_nginx_reload_failed' : outcome.error !== undefined)) {
      throw new JobRegistryError('invalid_job_result', 'Certificate reload outcome is invalid');
    }
    sanitized.reloadOutcome = { service: 'nginx', status: outcome.status, stage: 'reload',
      ...(outcome.status === 'failed' ? { error: 'certificate_nginx_reload_failed' } : {}) };
  }
  if (result.mailReloadOutcome !== undefined) {
    const outcome = canonicalMailReloadOutcome(result.mailReloadOutcome);
    if (!outcome || Object.keys(result.mailReloadOutcome).length !== Object.keys(outcome).length
      || Object.keys(outcome).some(key => result.mailReloadOutcome[key] !== outcome[key])) {
      throw new JobRegistryError('invalid_job_result', 'Mail certificate reload outcome is invalid');
    }
    sanitized.mailReloadOutcome = outcome;
  }
  return sanitized;
}

function sanitizeReleaseIdentity(job, result) {
  const deploymentId = normalizeUuid(result.deploymentId);
  const releaseId = normalizeUuid(result.releaseId);
  const expectedDeploymentId = normalizeUuid(job.payload?.deploymentId);
  if (!deploymentId || !releaseId || deploymentId !== expectedDeploymentId || releaseId !== deploymentId) {
    throw new JobRegistryError('invalid_job_result', 'Deployment result identity does not match the queued deployment');
  }
  const previousReleaseId = result.previousReleaseId == null ? null : normalizeUuid(result.previousReleaseId);
  if (result.previousReleaseId != null && !previousReleaseId) {
    throw new JobRegistryError('invalid_job_result', 'Deployment previous release identity is invalid');
  }
  if (typeof result.commitSha !== 'string' || !COMMIT_PATTERN.test(result.commitSha)) {
    throw new JobRegistryError('invalid_job_result', 'Deployment commit SHA is invalid');
  }
  let gitTarget;
  try { gitTarget = normalizeGitDeploymentTarget(job.payload?.gitTarget, { defaultBranch: job.payload?.branch ?? 'main' }); }
  catch { throw new JobRegistryError('invalid_job_result', 'Deployment Git target is invalid'); }
  if (gitTarget.kind === 'commit' && result.commitSha.toLowerCase() !== gitTarget.value) {
    throw new JobRegistryError('invalid_job_result', 'Deployment commit SHA does not match the requested Git target');
  }
  return {
    deploymentId,
    releaseId,
    previousReleaseId,
    commitSha: result.commitSha.toLowerCase(),
    gitTarget,
  };
}

function sanitizeStaticDeploymentResult(job, result) {
  const identity = sanitizeReleaseIdentity(job, result);
  if (!Number.isInteger(result.artifactFiles) || result.artifactFiles < 1 || result.artifactFiles > MAX_ARTIFACT_FILES) {
    throw new JobRegistryError('invalid_job_result', 'Static deployment artifact file count is invalid');
  }
  if (!Number.isInteger(result.artifactBytes) || result.artifactBytes < 0 || result.artifactBytes > MAX_ARTIFACT_BYTES) {
    throw new JobRegistryError('invalid_job_result', 'Static deployment artifact byte size is invalid');
  }
  return {
    ...identity,
    artifactFiles: result.artifactFiles,
    artifactBytes: result.artifactBytes,
  };
}

function expectedNodeServiceName(applicationId) {
  const normalizedId = normalizeUuid(applicationId);
  if (!normalizedId) return null;
  const digest = createHash('sha256').update(normalizedId).digest('hex').slice(0, 16);
  return `yunpanel-node-${digest}.service`;
}

function validateManagedNodeResult(job, result, action) {
  const releaseId = normalizeUuid(result.releaseId);
  const expectedReleaseId = normalizeUuid(job.payload?.releaseId);
  const expectedService = expectedNodeServiceName(job.payload?.applicationId);
  if (!releaseId || releaseId !== expectedReleaseId) {
    throw new JobRegistryError('invalid_job_result', `Node ${action} release state does not match the queued operation`);
  }
  if (!expectedService || typeof result.serviceName !== 'string' || !NODE_SERVICE_PATTERN.test(result.serviceName) || result.serviceName !== expectedService) {
    throw new JobRegistryError('invalid_job_result', `Node ${action} service identity is invalid`);
  }
  if (!Number.isInteger(result.port) || result.port !== job.payload?.runtime?.port) {
    throw new JobRegistryError('invalid_job_result', `Node ${action} port does not match desired state`);
  }
  if (typeof result.healthPath !== 'string' || result.healthPath !== job.payload?.runtime?.healthPath) {
    throw new JobRegistryError('invalid_job_result', `Node ${action} health path does not match desired state`);
  }
  return { releaseId, serviceName: result.serviceName, port: result.port, healthPath: result.healthPath };
}

function sanitizedEnvironmentRevision(job) {
  const revision = job.payload?.environmentRevision;
  if (revision === undefined) return {};
  if (!Number.isSafeInteger(revision) || revision < 0) {
    throw new JobRegistryError('invalid_job_result', 'Queued environment revision is invalid');
  }
  return { environmentRevision: revision };
}

function sanitizeNodeDeploymentResult(job, result) {
  const identity = sanitizeReleaseIdentity(job, result);
  const expectedService = expectedNodeServiceName(job.payload?.applicationId);
  if (!expectedService || typeof result.serviceName !== 'string' || !NODE_SERVICE_PATTERN.test(result.serviceName) || result.serviceName !== expectedService) {
    throw new JobRegistryError('invalid_job_result', 'Node deployment service identity is invalid');
  }
  if (!Number.isInteger(result.port) || result.port !== job.payload?.runtime?.port) {
    throw new JobRegistryError('invalid_job_result', 'Node deployment port does not match desired state');
  }
  if (typeof result.healthPath !== 'string' || result.healthPath !== job.payload?.runtime?.healthPath) {
    throw new JobRegistryError('invalid_job_result', 'Node deployment health path does not match desired state');
  }
  if (result.healthy !== true) {
    throw new JobRegistryError('invalid_job_result', 'Node deployment must confirm healthy state');
  }
  return {
    ...identity,
    ...sanitizedEnvironmentRevision(job),
    serviceName: result.serviceName,
    port: result.port,
    healthPath: result.healthPath,
    healthy: true,
  };
}
function sanitizeStaticRollbackResult(job, result) {
  const releaseId = normalizeUuid(result.releaseId);
  const expectedReleaseId = normalizeUuid(job.payload?.releaseId);
  const previousReleaseId = normalizeUuid(result.previousReleaseId);
  if (!releaseId || releaseId !== expectedReleaseId || !previousReleaseId || result.active !== true) {
    throw new JobRegistryError('invalid_job_result', 'Static rollback result does not match the queued rollback');
  }
  if (previousReleaseId === releaseId) {
    throw new JobRegistryError('invalid_job_result', 'Static rollback previous release cannot equal the target release');
  }
  return { releaseId, previousReleaseId, active: true };
}

function sanitizeNodeRollbackResult(job, result) {
  const managed = validateManagedNodeResult(job, result, 'rollback');
  const previousReleaseId = normalizeUuid(result.previousReleaseId);
  if (!previousReleaseId || previousReleaseId === managed.releaseId) {
    throw new JobRegistryError('invalid_job_result', 'Node rollback previous release state is invalid');
  }
  if (result.healthy !== true || result.active !== true) {
    throw new JobRegistryError('invalid_job_result', 'Node rollback must confirm healthy active state');
  }
  return { ...managed, ...sanitizedEnvironmentRevision(job), previousReleaseId, healthy: true, active: true };
}

function sanitizeNodeRestartResult(job, result) {
  if (job.payload?.runtimeAdapter === 'passenger') {
    const applicationId = normalizeUuid(result.applicationId);
    const releaseId = normalizeUuid(result.releaseId);
    if (!applicationId || applicationId !== normalizeUuid(job.payload.applicationId)
      || applicationId !== job.resourceId || !releaseId || releaseId !== normalizeUuid(job.payload.releaseId)
      || result.runtimeAdapter !== 'passenger' || result.port !== null || job.payload.runtime?.port !== null
      || result.healthPath !== job.payload.runtime.healthPath
      || !Number.isSafeInteger(job.payload.environmentRevision) || job.payload.environmentRevision < 0
      || result.environmentRevision !== job.payload.environmentRevision
      || result.healthy !== true || result.restarted !== true) {
      throw new JobRegistryError('invalid_job_result', 'Passenger restart result does not match the queued application, release and environment');
    }
    return { applicationId, releaseId, runtimeAdapter:'passenger', port:null,
      healthPath:result.healthPath, ...sanitizedEnvironmentRevision(job), healthy:true, restarted:true };
  }
  const managed = validateManagedNodeResult(job, result, 'restart');
  if (result.healthy !== true || result.restarted !== true) {
    throw new JobRegistryError('invalid_job_result', 'Node restart must confirm a healthy restarted service');
  }
  return { ...managed, ...sanitizedEnvironmentRevision(job), healthy: true, restarted: true };
}

function sanitizeNodeStatusResult(job, result) {
  const managed = validateManagedNodeResult(job, result, 'status');
  for (const [field, value] of [
    ['loadState', result.loadState],
    ['activeState', result.activeState],
    ['subState', result.subState],
  ]) {
    if (typeof value !== 'string' || !SYSTEMD_STATE_PATTERN.test(value)) {
      throw new JobRegistryError('invalid_job_result', `Node status ${field} is invalid`);
    }
  }
  if (!Number.isSafeInteger(result.restartCount) || result.restartCount < 0) {
    throw new JobRegistryError('invalid_job_result', 'Node status restart count is invalid');
  }
  if (!Number.isSafeInteger(result.mainPid) || result.mainPid < 0) {
    throw new JobRegistryError('invalid_job_result', 'Node status main PID is invalid');
  }
  if (typeof result.healthy !== 'boolean' || typeof result.inspectionError !== 'boolean') {
    throw new JobRegistryError('invalid_job_result', 'Node status health metadata is invalid');
  }
  return {
    ...managed,
    loadState: result.loadState,
    activeState: result.activeState,
    subState: result.subState,
    restartCount: result.restartCount,
    mainPid: result.mainPid,
    healthy: result.healthy,
    inspectionError: result.inspectionError,
  };
}

function sanitizeNodeProcessResult(job, result) {
  const managed = validateManagedNodeResult(job, result, 'process');
  if (result.action !== job.payload?.action || !['enable', 'disable', 'start', 'stop'].includes(result.action)) {
    throw new JobRegistryError('invalid_job_result', 'Node process action does not match the queued operation');
  }
  for (const field of ['loadState', 'activeState', 'subState', 'unitFileState']) {
    if (typeof result[field] !== 'string' || !SYSTEMD_STATE_PATTERN.test(result[field])) {
      throw new JobRegistryError('invalid_job_result', `Node process ${field} is invalid`);
    }
  }
  if (result.loadState !== 'loaded' || !Number.isSafeInteger(result.mainPid) || result.mainPid < 0
    || typeof result.enabled !== 'boolean' || typeof result.active !== 'boolean' || typeof result.healthy !== 'boolean'
    || result.enabled !== (result.unitFileState === 'enabled')
    || result.active !== (result.activeState === 'active')) {
    throw new JobRegistryError('invalid_job_result', 'Node process state is inconsistent');
  }
  if ((result.action === 'enable' && !result.enabled)
    || (result.action === 'disable' && result.unitFileState !== 'disabled')
    || (result.action === 'start' && (!result.active || !result.healthy || result.mainPid < 1))
    || (result.action === 'stop' && (result.activeState !== 'inactive' || result.healthy || result.mainPid !== 0))) {
    throw new JobRegistryError('invalid_job_result', 'Node process result does not confirm the requested state');
  }
  return {
    ...managed,
    action: result.action,
    loadState: result.loadState,
    activeState: result.activeState,
    subState: result.subState,
    unitFileState: result.unitFileState,
    mainPid: result.mainPid,
    enabled: result.enabled,
    active: result.active,
    healthy: result.healthy,
  };
}

function expectedPythonServiceName(applicationId) {
  const normalizedId = normalizeUuid(applicationId);
  if (!normalizedId) return null;
  const digest = createHash('sha256').update(normalizedId).digest('hex').slice(0, 16);
  return `yunpanel-python-${digest}.service`;
}

function validateManagedPythonResult(job, result, action) {
  const releaseId = normalizeUuid(result.releaseId);
  const expectedReleaseId = normalizeUuid(job.payload?.releaseId);
  const expectedService = expectedPythonServiceName(job.payload?.applicationId);
  if (!releaseId || releaseId !== expectedReleaseId) {
    throw new JobRegistryError('invalid_job_result', `Python ${action} release state does not match the queued operation`);
  }
  if (!expectedService || typeof result.serviceName !== 'string' || !PYTHON_SERVICE_PATTERN.test(result.serviceName) || result.serviceName !== expectedService) {
    throw new JobRegistryError('invalid_job_result', `Python ${action} service identity is invalid`);
  }
  return { releaseId, serviceName: result.serviceName };
}

function sanitizePythonDeploymentResult(job, result) {
  const identity = sanitizeReleaseIdentity(job, result);
  const expectedService = expectedPythonServiceName(job.payload?.applicationId);
  if (!expectedService || typeof result.serviceName !== 'string' || !PYTHON_SERVICE_PATTERN.test(result.serviceName) || result.serviceName !== expectedService) {
    throw new JobRegistryError('invalid_job_result', 'Python deployment service identity is invalid');
  }
  if (result.healthy !== true) {
    throw new JobRegistryError('invalid_job_result', 'Python deployment must confirm healthy state');
  }
  return {
    ...identity,
    ...sanitizedEnvironmentRevision(job),
    serviceName: result.serviceName,
    socketPath: result.socketPath ?? null,
    port: result.port ?? null,
    healthPath: result.healthPath ?? null,
    healthy: true,
  };
}

function sanitizePythonRollbackResult(job, result) {
  const managed = validateManagedPythonResult(job, result, 'rollback');
  const previousReleaseId = normalizeUuid(result.previousReleaseId);
  if (!previousReleaseId || previousReleaseId === managed.releaseId) {
    throw new JobRegistryError('invalid_job_result', 'Python rollback previous release state is invalid');
  }
  if (result.healthy !== true || result.active !== true) {
    throw new JobRegistryError('invalid_job_result', 'Python rollback must confirm healthy active state');
  }
  return { ...managed, ...sanitizedEnvironmentRevision(job), previousReleaseId, healthy: true, active: true };
}

function sanitizePythonRestartResult(job, result) {
  const managed = validateManagedPythonResult(job, result, 'restart');
  if (result.healthy !== true || result.restarted !== true) {
    throw new JobRegistryError('invalid_job_result', 'Python restart must confirm a healthy restarted service');
  }
  return { ...managed, ...sanitizedEnvironmentRevision(job), healthy: true, restarted: true };
}

function sanitizePythonStatusResult(job, result) {
  const managed = validateManagedPythonResult(job, result, 'status');
  for (const [field, value] of [
    ['loadState', result.loadState],
    ['activeState', result.activeState],
    ['subState', result.subState],
  ]) {
    if (typeof value !== 'string' || !SYSTEMD_STATE_PATTERN.test(value)) {
      throw new JobRegistryError('invalid_job_result', `Python status ${field} is invalid`);
    }
  }
  if (!Number.isSafeInteger(result.mainPid) || result.mainPid < 0) {
    throw new JobRegistryError('invalid_job_result', 'Python status main PID is invalid');
  }
  if (typeof result.healthy !== 'boolean' || typeof result.inspectionError !== 'boolean') {
    throw new JobRegistryError('invalid_job_result', 'Python status health metadata is invalid');
  }
  return {
    ...managed,
    loadState: result.loadState,
    activeState: result.activeState,
    subState: result.subState,
    mainPid: result.mainPid,
    healthy: result.healthy,
    inspectionError: result.inspectionError,
  };
}

function sanitizeNodeExecutable(value, source, expectedMajor = null, { nullable = false } = {}) {
  if (value == null && nullable) return null;
  const match = typeof value?.version === 'string' ? value.version.match(NODE_VERSION_PATTERN) : null;
  const major = match ? Number.parseInt(match[1], 10) : null;
  const expectedPath = source === 'panel' ? '/usr/local/bin/node'
    : source === 'system' ? '/usr/bin/node'
      : `/opt/yunpanel/node-runtimes/v${expectedMajor}/bin/node`;
  if (!match || !Number.isInteger(major) || (expectedMajor !== null && major !== expectedMajor)
    || value.path !== expectedPath || value.source !== source) {
    throw new JobRegistryError('invalid_job_result', `Node ${source} runtime metadata is invalid`);
  }
  return { path: expectedPath, source, version: value.version, major };
}

function sanitizeManagedNodeRuntime(value, expectedMajor) {
  if (!value || value.major !== expectedMajor || typeof value.installed !== 'boolean'
    || value.path !== `/opt/yunpanel/node-runtimes/v${expectedMajor}/bin/node`
    || (value.installed ? typeof value.version !== 'string' : value.version !== null)
    || !Array.isArray(value.packageManagers)) {
    throw new JobRegistryError('invalid_job_result', 'Managed Node runtime inventory is invalid');
  }
  const packageManagers = [...value.packageManagers];
  if (new Set(packageManagers).size !== packageManagers.length
    || packageManagers.some((name) => !['npm', 'pnpm', 'yarn'].includes(name))
    || (!value.installed && packageManagers.length > 0)) {
    throw new JobRegistryError('invalid_job_result', 'Managed Node runtime package-manager inventory is invalid');
  }
  if (value.installed) sanitizeNodeExecutable({ ...value, source: 'managed' }, 'managed', expectedMajor);
  return { major: expectedMajor, installed: value.installed, path: value.path, version: value.version, packageManagers };
}

function sanitizeNodeRuntimeInventory(result) {
  if (!result || result.platform !== 'linux' || !['x64', 'arm64'].includes(result.architecture)
    || !Array.isArray(result.supportedMajors)
    || result.supportedMajors.length !== MANAGED_NODE_RUNTIME_MAJORS.length
    || result.supportedMajors.some((major, index) => major !== MANAGED_NODE_RUNTIME_MAJORS[index])
    || !Array.isArray(result.managedRuntimes)
    || result.managedRuntimes.length !== MANAGED_NODE_RUNTIME_MAJORS.length) {
    throw new JobRegistryError('invalid_job_result', 'Managed Node runtime inventory metadata is invalid');
  }
  return {
    platform: 'linux',
    architecture: result.architecture,
    supportedMajors: [...MANAGED_NODE_RUNTIME_MAJORS],
    panelRuntime: sanitizeNodeExecutable(result.panelRuntime, 'panel', null, { nullable: true }),
    systemRuntime: sanitizeNodeExecutable(result.systemRuntime, 'system', null, { nullable: true }),
    managedRuntimes: MANAGED_NODE_RUNTIME_MAJORS.map((major, index) => sanitizeManagedNodeRuntime(result.managedRuntimes[index], major)),
  };
}

function sanitizeNodeRuntimeInstallResult(job, result) {
  const expectedMajor = job.payload?.major;
  if (!MANAGED_NODE_RUNTIME_MAJORS.includes(expectedMajor) || typeof result?.changed !== 'boolean'
    || !result.runtime || result.runtime.major !== expectedMajor || result.runtime.source !== 'managed'
    || !Array.isArray(result.runtime.packageManagers)) {
    throw new JobRegistryError('invalid_job_result', 'Managed Node runtime installation result is invalid');
  }
  const runtime = sanitizeNodeExecutable(result.runtime, 'managed', expectedMajor);
  const packageManagers = [...result.runtime.packageManagers];
  if (packageManagers.length !== 3 || packageManagers.some((name, index) => name !== ['npm', 'pnpm', 'yarn'][index])) {
    throw new JobRegistryError('invalid_job_result', 'Managed Node runtime installation package managers are invalid');
  }
  const inventory = sanitizeNodeRuntimeInventory(result.inventory);
  const installed = inventory.managedRuntimes.find((entry) => entry.major === expectedMajor);
  if (!installed?.installed || installed.version !== runtime.version) {
    throw new JobRegistryError('invalid_job_result', 'Managed Node runtime installation is not confirmed by inventory');
  }
  return { changed: result.changed, runtime: { ...runtime, packageManagers }, inventory };
}

function sanitizePackageVersion(value, field, { optional = false } = {}) {
  if (optional && value == null) return null;
  if (typeof value !== 'string' || !PACKAGE_VERSION_PATTERN.test(value)) {
    throw new JobRegistryError('invalid_job_result', `System package ${field} is invalid`);
  }
  return value;
}

function sanitizeSystemPackageResult(job, result) {
  if (result.packageName !== 'yunpanel') {
    throw new JobRegistryError('invalid_job_result', 'System package result must describe YunPanel');
  }
  const installedVersion = sanitizePackageVersion(result.installedVersion, 'installedVersion', { optional: true });
  const candidateVersion = sanitizePackageVersion(result.candidateVersion, 'candidateVersion', { optional: true });
  if (typeof result.installed !== 'boolean' || result.installed !== Boolean(installedVersion)) {
    throw new JobRegistryError('invalid_job_result', 'System package installed state is invalid');
  }
  const expectedUpdate = Boolean(installedVersion && candidateVersion && installedVersion !== candidateVersion);
  if (typeof result.updateAvailable !== 'boolean' || result.updateAvailable !== expectedUpdate) {
    throw new JobRegistryError('invalid_job_result', 'System package update state is invalid');
  }
  const sanitized = {
    packageName: 'yunpanel',
    installed: result.installed,
    installedVersion,
    candidateVersion,
    updateAvailable: result.updateAvailable,
  };
  if (job.operation === OPERATIONS.SYSTEM_PACKAGES_INSPECT) return sanitized;

  const previousVersion = sanitizePackageVersion(result.previousVersion, 'previousVersion');
  if (typeof result.upgraded !== 'boolean' || typeof result.restartScheduled !== 'boolean') {
    throw new JobRegistryError('invalid_job_result', 'System upgrade completion state is invalid');
  }
  if (result.upgraded && (!installedVersion || installedVersion === previousVersion || !result.restartScheduled)) {
    throw new JobRegistryError('invalid_job_result', 'System upgrade did not report a valid version transition');
  }
  if (!result.upgraded && (installedVersion !== previousVersion || result.restartScheduled)) {
    throw new JobRegistryError('invalid_job_result', 'No-op system upgrade result is inconsistent');
  }
  return { ...sanitized, previousVersion, upgraded: result.upgraded, restartScheduled: result.restartScheduled };
}

function sanitizeManagedServicePackage(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new JobRegistryError('invalid_job_result', 'Managed service package state is invalid');
  if (typeof value.packageName !== 'string' || !PACKAGE_NAME_PATTERN.test(value.packageName)) throw new JobRegistryError('invalid_job_result', 'Managed service package name is invalid');
  if (typeof value.installed !== 'boolean') throw new JobRegistryError('invalid_job_result', 'Managed service package installed state is invalid');
  const version = value.version == null ? null : sanitizePackageVersion(value.version, 'managedServiceVersion');
  if (value.installed !== Boolean(version)) throw new JobRegistryError('invalid_job_result', 'Managed service package version state is inconsistent');
  return { packageName: value.packageName, installed: value.installed, version };
}

function sanitizeManagedServiceUnit(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new JobRegistryError('invalid_job_result', 'Managed service unit state is invalid');
  if (typeof value.unit !== 'string' || !SYSTEMD_UNIT_PATTERN.test(value.unit)) throw new JobRegistryError('invalid_job_result', 'Managed service unit name is invalid');
  const unit = { unit: value.unit };
  for (const field of ['loadState', 'activeState', 'subState', 'unitFileState']) {
    if (typeof value[field] !== 'string' || !SYSTEMD_STATE_PATTERN.test(value[field])) {
      throw new JobRegistryError('invalid_job_result', `Managed service ${field} is invalid`);
    }
    unit[field] = value[field];
  }
  if (typeof value.inspectionError !== 'boolean') throw new JobRegistryError('invalid_job_result', 'Managed service inspection state is invalid');
  unit.inspectionError = value.inspectionError;
  return unit;
}

function sanitizeManagedServiceHealth(value, { policy, installed, active, units }) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || typeof value.status !== 'string' || !MANAGED_SERVICE_HEALTH_STATUS_SET.has(value.status)
    || typeof value.configuration !== 'string' || !MANAGED_SERVICE_CONFIGURATION_STATUS_SET.has(value.configuration)) {
    throw new JobRegistryError('invalid_job_result', 'Managed service health state is invalid');
  }
  const expectedConfiguration = !installed
    ? 'not_checked'
    : policy.checksConfiguration ? null : 'not_applicable';
  if ((expectedConfiguration && value.configuration !== expectedConfiguration)
    || (expectedConfiguration === null && !['valid', 'invalid'].includes(value.configuration))) {
    throw new JobRegistryError('invalid_job_result', 'Managed service configuration health is inconsistent');
  }
  const expectedStatus = !installed
    ? 'not_installed'
    : units.some((entry) => entry.inspectionError)
      ? 'unknown'
      : value.configuration === 'invalid'
        ? 'configuration_invalid'
        : units.length === 0 ? 'installed' : !active ? 'inactive' : 'ready';
  if (value.status !== expectedStatus) {
    throw new JobRegistryError('invalid_job_result', 'Managed service aggregate health is inconsistent');
  }
  return { status: value.status, configuration: value.configuration };
}

function sanitizeManagedServiceState(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new JobRegistryError('invalid_job_result', 'Managed service state is invalid');
  if (typeof value.id !== 'string' || !MANAGED_SERVICE_ID_SET.has(value.id)) throw new JobRegistryError('invalid_job_result', 'Managed service id is invalid');
  const policy = managedServiceStatePolicy(value.id);
  if (typeof value.installed !== 'boolean' || typeof value.active !== 'boolean') throw new JobRegistryError('invalid_job_result', 'Managed service status is invalid');
  if (!Array.isArray(value.packages) || value.packages.length < 1 || value.packages.length > 8) throw new JobRegistryError('invalid_job_result', 'Managed service package list is invalid');
  if (!Array.isArray(value.units) || value.units.length !== policy.units.length) {
    throw new JobRegistryError('invalid_job_result', 'Managed service unit list is invalid');
  }
  const packages = value.packages.map(sanitizeManagedServicePackage);
  const units = value.units.map(sanitizeManagedServiceUnit);
  if (packages.length !== policy.packages.length
    || packages.some((entry, index) => entry.packageName !== policy.packages[index])
    || units.some((entry, index) => entry.unit !== policy.units[index])) {
    throw new JobRegistryError('invalid_job_result', 'Managed service package or unit identities are invalid');
  }
  if (value.installed !== packages.every((entry) => entry.installed)) throw new JobRegistryError('invalid_job_result', 'Managed service installed state is inconsistent');
  if (value.active !== (units.length > 0 && units.every((entry) => entry.activeState === 'active'))) throw new JobRegistryError('invalid_job_result', 'Managed service active state is inconsistent');
  const health = sanitizeManagedServiceHealth(value.health, {
    policy, installed: value.installed, active: value.active, units,
  });
  return { id: value.id, installed: value.installed, active: value.active, packages, units, health };
}

// CrowdSec firewall bouncer evidence: identifiers only. The bouncer API key never reaches the job record.
const CROWDSEC_EVIDENCE_BOOLEANS = ['applied', 'changed', 'sideEffects', 'registered', 'reregisteredAfterPullTimeout', 'coversForwardedTraffic'];
const CROWDSEC_SECRET_FIELD_RE = /(api[_-]?key|secret|token|password|credential)/i;
const CROWDSEC_BOUNCER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,63}$/;
const CROWDSEC_MODE_RE = /^[a-z][a-z0-9_-]{0,15}$/;
const CROWDSEC_NAME_RE = /^[A-Za-z][A-Za-z0-9_-]{0,30}$/;
const CROWDSEC_NAME_KEY_RE = /^[a-z][a-z0-9_]{0,15}$/;
const CROWDSEC_SCENARIO_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,63}\/[a-z0-9][a-z0-9_-]{0,63}$/;
// RFC 3339 (cscli JSON) or Go's default time format (`2026-11-29 10:00:00 +0000 UTC`).
const CROWDSEC_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z| ?[+-]\d{2}:?\d{2}( [A-Z]{1,5})?)$/;

function crowdsecEvidenceError(message) {
  return new JobRegistryError('invalid_job_result', `CrowdSec protection result ${message}`);
}

function assertNoCrowdsecSecretField(value, depth = 0) {
  if (depth > 4) throw crowdsecEvidenceError('is too deeply nested');
  if (!value || typeof value !== 'object') return;
  for (const [key, entry] of Object.entries(value)) {
    if (CROWDSEC_SECRET_FIELD_RE.test(key)) throw crowdsecEvidenceError('must not carry credentials');
    assertNoCrowdsecSecretField(entry, depth + 1);
  }
}

/** A table/chain/ipset/hook list: an array of names, or a small map such as `{ ipv4, ipv6 }`. */
function sanitizeCrowdsecNameList(value, field) {
  const invalid = () => crowdsecEvidenceError(`${field} list is invalid`);
  if (Array.isArray(value)) {
    if (value.length > 8 || value.some((name) => typeof name !== 'string' || !CROWDSEC_NAME_RE.test(name))) throw invalid();
    return [...value];
  }
  if (!value || typeof value !== 'object') throw invalid();
  const entries = Object.entries(value);
  if (entries.length < 1 || entries.length > 8
    || entries.some(([key, name]) => !CROWDSEC_NAME_KEY_RE.test(key) || typeof name !== 'string' || !CROWDSEC_NAME_RE.test(name))) {
    throw invalid();
  }
  return Object.fromEntries(entries);
}

function sanitizeCrowdsecProtectionResult(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw crowdsecEvidenceError('is missing');
  assertNoCrowdsecSecretField(value);
  if (value.ready !== true || value.pulling !== true) throw crowdsecEvidenceError('does not confirm a pulling firewall bouncer');
  if (typeof value.sideEffects !== 'boolean') throw crowdsecEvidenceError('side effects are unknown');
  const evidence = { ready: true, pulling: true };
  for (const key of CROWDSEC_EVIDENCE_BOOLEANS) {
    if (value[key] === undefined) continue;
    if (typeof value[key] !== 'boolean') throw crowdsecEvidenceError(`${key} is invalid`);
    evidence[key] = value[key];
  }
  if (value.bouncerName !== undefined) {
    if (typeof value.bouncerName !== 'string' || !CROWDSEC_BOUNCER_NAME_RE.test(value.bouncerName)) throw crowdsecEvidenceError('bouncer name is invalid');
    evidence.bouncerName = value.bouncerName;
  }
  if (value.mode !== undefined) {
    if (typeof value.mode !== 'string' || !CROWDSEC_MODE_RE.test(value.mode)) throw crowdsecEvidenceError('mode is invalid');
    evidence.mode = value.mode;
  }
  if (value.lastPullAt !== undefined) {
    if (typeof value.lastPullAt !== 'string' || !CROWDSEC_TIMESTAMP_RE.test(value.lastPullAt)
      || !Number.isFinite(Date.parse(value.lastPullAt))) throw crowdsecEvidenceError('last pull time is invalid');
    evidence.lastPullAt = value.lastPullAt;
  }
  for (const key of ['tables', 'chains', 'ipsets', 'hooks']) {
    if (value[key] !== undefined) evidence[key] = sanitizeCrowdsecNameList(value[key], key);
  }
  if (value.scenario !== undefined) {
    const scenario = value.scenario;
    if (!scenario || typeof scenario !== 'object' || Array.isArray(scenario)
      || typeof scenario.name !== 'string' || !CROWDSEC_SCENARIO_NAME_RE.test(scenario.name)
      || typeof scenario.changed !== 'boolean') throw crowdsecEvidenceError('scenario is invalid');
    evidence.scenario = { name: scenario.name, changed: scenario.changed };
  }
  return evidence;
}

function sanitizeManagedServiceResult(job, result) {
  if (job.operation === OPERATIONS.SYSTEM_SERVICES_INSPECT) {
    if (job.payload?.serviceId) {
      const service = sanitizeManagedServiceState(result);
      if (service.id !== job.payload.serviceId) throw new JobRegistryError('invalid_job_result', 'Managed service inspection identity does not match the queued operation');
      return service;
    }
    if (!Array.isArray(result) || result.length !== MANAGED_SERVICE_IDS.length) throw new JobRegistryError('invalid_job_result', 'Managed service catalog result is incomplete');
    const services = result.map(sanitizeManagedServiceState);
    const ids = new Set(services.map((entry) => entry.id));
    if (ids.size !== MANAGED_SERVICE_IDS.length || MANAGED_SERVICE_IDS.some((id) => !ids.has(id))) throw new JobRegistryError('invalid_job_result', 'Managed service catalog identities are invalid');
    return services;
  }

  const service = sanitizeManagedServiceState(result);
  if (service.id !== job.payload?.serviceId) throw new JobRegistryError('invalid_job_result', 'Managed service result identity does not match the queued operation');
  if (job.operation === OPERATIONS.SYSTEM_SERVICE_INSTALL) {
    if (typeof result.changed !== 'boolean' || !service.installed
      || (service.units.length > 0 && !service.active)) {
      throw new JobRegistryError('invalid_job_result', 'Managed service installation result is inconsistent');
    }
    let configurationResult = null;
    if (service.id === 'crowdsec' && result.configurationResult !== undefined) {
      // Install evidence of the firewall bouncer. Inspect-only receipt recovery completes without it.
      configurationResult = sanitizeCrowdsecProtectionResult(result.configurationResult);
    } else if (result.configurationResult !== undefined) {
      const value = result.configurationResult;
      const digests = ['previewSha256', 'fpmSha256', 'nginxSha256', 'signonConfigSha256', 'signonBridgeSha256'];
      const facts = ['applied', 'sideEffects', 'httpHealthy', 'fpmSocketHealthy', 'gatewaySocketHealthy'];
      if (service.id !== 'phpmyadmin' || !value || value.version !== 1 || !normalizeUuid(value.transactionId)
        || digests.some(key => typeof value[key] !== 'string' || !/^[a-f0-9]{64}$/.test(value[key]))
        || facts.some(key => value[key] !== true)) throw new JobRegistryError('invalid_job_result', 'phpMyAdmin configuration result is unverified');
      configurationResult = { version: 1, transactionId: normalizeUuid(value.transactionId),
        ...Object.fromEntries([...digests, ...facts].map(key => [key, value[key]])) };
    }
    return { ...service, changed: result.changed, ...(configurationResult ? { configurationResult } : {}) };
  }
  if (job.operation === OPERATIONS.SYSTEM_SERVICE_CONTROL) {
    const action = result.action;
    if (typeof action !== 'string' || !MANAGED_SERVICE_ACTION_SET.has(action) || action !== job.payload?.action) throw new JobRegistryError('invalid_job_result', 'Managed service control action does not match the queued operation');
    if (!service.installed) throw new JobRegistryError('invalid_job_result', 'Managed service control result must remain installed');
    if (action === 'stop' ? service.active : !service.active) throw new JobRegistryError('invalid_job_result', 'Managed service control active state is inconsistent');
    return { ...service, action };
  }
  throw new JobRegistryError('invalid_operation', 'Managed service operation is not supported by the async queue');
}

function sanitizeDatabaseResult(job, result) {
  try {
    return sanitizeDatabaseJobResult(job, result);
  } catch (error) {
    if (error?.code === 'invalid_job_result') {
      throw new JobRegistryError('invalid_job_result', error.message);
    }
    throw error;
  }
}

function sanitizeDatabaseBackupJobResult(job, result) {
  try {
    return sanitizeDatabaseBackupResult(job, result);
  } catch (error) {
    if (error instanceof DatabaseBackupJobResultError || error?.code === 'invalid_job_result') {
      throw new JobRegistryError('invalid_job_result', error.message);
    }
    throw error;
  }
}

function sanitizeDatabaseRestoreJobResult(job, result) {
  try {
    return sanitizeDatabaseRestoreResult(job, result);
  } catch (error) {
    if (error instanceof DatabaseRestoreJobResultError || error?.code === 'invalid_job_result') {
      throw new JobRegistryError('invalid_job_result', error.message);
    }
    throw error;
  }
}

function sanitizeDatabaseCredentialJobResult(job, result) {
  try {
    return sanitizeDatabaseCredentialResult(job, result);
  } catch (error) {
    if (error instanceof DatabaseCredentialJobResultError || error?.code === 'invalid_job_result') {
      throw new JobRegistryError('invalid_job_result', error.message);
    }
    throw error;
  }
}

function sanitizeDockerComposeResult(job, result) {
  try {
    return sanitizeDockerComposeJobResult(job, result);
  } catch (error) {
    if (error instanceof DockerComposeJobResultError || error?.code === 'invalid_job_result') {
      throw new JobRegistryError('invalid_job_result', error.message);
    }
    throw error;
  }
}

function sanitizeNodePassengerMigrationJobResult(job, result) {
  try {
    return sanitizeNodePassengerMigrationResult(job, result);
  } catch (error) {
    if (error?.code === 'invalid_job_result') {
      throw new JobRegistryError('invalid_job_result', error.message);
    }
    throw error;
  }
}

function sanitizeDnsRecordResult(job, result) {
  const expectedState = job.payload?.action === 'upsert' ? 'present' : 'absent';
  if (!result || typeof result !== 'object' || Array.isArray(result)
    || result.provider !== 'cloudflare' || result.provider !== job.payload?.provider
    || result.action !== job.payload?.action || result.zoneName !== job.payload?.zoneName
    || result.state !== expectedState || typeof result.changed !== 'boolean'
    || JSON.stringify(result.record) !== JSON.stringify(job.payload?.record)) {
    throw new JobRegistryError('invalid_job_result', 'DNS record result does not match the queued operation');
  }
  return {
    provider: 'cloudflare', action: result.action, zoneName: result.zoneName,
    record: structuredClone(job.payload.record), changed: result.changed, state: expectedState,
  };
}

function sanitizeMailConfigResult(job, result) {
  const version = result?.version;
  if (!result || typeof result !== 'object' || Array.isArray(result)
    || ![1, 2, 3].includes(version) || result.applied !== true || result.sideEffects !== true
    || result.mailDomainId !== job.payload?.mailDomainId
    || result.desiredStatus !== job.payload?.desiredStatus
    || result.previewDigest !== job.payload?.previewDigest
    || result.configurationSha256 !== job.payload?.configurationSha256
    || typeof result.planSha256 !== 'string' || !SHA256_PATTERN.test(result.planSha256)
    || (version === 1 && Object.hasOwn(result, 'backupSha256'))
    || (version < 3 && (Object.hasOwn(result, 'previousRevision') || Object.hasOwn(result, 'previousStatus')))
    || (version >= 2 && (typeof result.backupSha256 !== 'string' || !SHA256_PATTERN.test(result.backupSha256)))
    || (version === 3 && (!Number.isSafeInteger(result.previousRevision) || result.previousRevision < 1
      || result.previousRevision !== job.payload?.expectedRevision
      || !['disabled', 'enabled'].includes(result.previousStatus)))
    || typeof result.readinessSha256 !== 'string' || !SHA256_PATTERN.test(result.readinessSha256)) {
    throw new JobRegistryError('invalid_job_result', 'Managed mail result does not match the queued transition');
  }
  return {
    version,
    mailDomainId: result.mailDomainId,
    ...(version === 3 ? {
      previousRevision: result.previousRevision,
      previousStatus: result.previousStatus,
    } : {}),
    desiredStatus: result.desiredStatus,
    previewDigest: result.previewDigest,
    configurationSha256: result.configurationSha256,
    planSha256: result.planSha256,
    ...(version >= 2 ? { backupSha256: result.backupSha256 } : {}),
    readinessSha256: result.readinessSha256,
    applied: true,
    sideEffects: true,
  };
}

function sanitizeMailConfigRollbackResult(job, result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)
    || Object.keys(result).length !== 14
    || result.version !== 1 || result.restored !== true || result.sideEffects !== true
    || result.mailDomainId !== job.payload?.mailDomainId
    || result.sourceApplyJobId !== job.payload?.sourceApplyJobId
    || result.previousRevision !== job.payload?.previousRevision
    || result.expectedCurrentRevision !== job.payload?.expectedCurrentRevision
    || result.currentStatus !== job.payload?.currentStatus
    || result.targetStatus !== job.payload?.targetStatus
    || result.previewDigest !== job.payload?.previewDigest
    || result.currentConfigurationSha256 !== job.payload?.currentConfigurationSha256
    || result.sourcePlanSha256 !== job.payload?.sourcePlanSha256
    || result.backupSha256 !== job.payload?.backupSha256
    || typeof result.compensationBackupSha256 !== 'string'
    || !SHA256_PATTERN.test(result.compensationBackupSha256)) {
    throw new JobRegistryError('invalid_job_result', 'Managed mail rollback result does not match the queued restore');
  }
  return {
    version: 1,
    mailDomainId: result.mailDomainId,
    sourceApplyJobId: result.sourceApplyJobId,
    previousRevision: result.previousRevision,
    expectedCurrentRevision: result.expectedCurrentRevision,
    currentStatus: result.currentStatus,
    targetStatus: result.targetStatus,
    previewDigest: result.previewDigest,
    currentConfigurationSha256: result.currentConfigurationSha256,
    sourcePlanSha256: result.sourcePlanSha256,
    backupSha256: result.backupSha256,
    compensationBackupSha256: result.compensationBackupSha256,
    restored: true,
    sideEffects: true,
  };
}

function sanitizeMailDkimResult(job, result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)
    || Object.keys(result).length !== 7
    || result.version !== 1 || result.applied !== true || result.sideEffects !== true
    || result.mailDomainId !== job.payload?.mailDomainId
    || result.expectedKeyRevision !== job.payload?.expectedKeyRevision
    || result.previewDigest !== job.payload?.previewDigest
    || result.configurationSha256 !== job.payload?.configurationSha256) {
    throw new JobRegistryError('invalid_job_result', 'Managed DKIM result does not match the queued configuration');
  }
  return {
    version: 1,
    mailDomainId: result.mailDomainId,
    expectedKeyRevision: result.expectedKeyRevision,
    previewDigest: result.previewDigest,
    configurationSha256: result.configurationSha256,
    applied: true,
    sideEffects: true,
  };
}

function sanitizeMailDataResult(job, result) {
  try {
    if (job.operation === OPERATIONS.MAIL_DATA_BACKUP) return sanitizeMailDataBackupResult(job, result);
    if (job.operation === OPERATIONS.MAIL_DATA_DELETE) return sanitizeMailDataDeleteResult(job, result);
    return sanitizeMailDataRestoreResult(job, result);
  } catch (error) {
    if (error instanceof MailDataJobResultError || error?.code === 'invalid_job_result') {
      throw new JobRegistryError('invalid_job_result', error.message);
    }
    throw error;
  }
}

function sanitizeRoundcubeConfigResult(job, result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)
    || Object.keys(result).length !== 9
    || result.version !== 1 || result.applied !== true || result.sideEffects !== true
    || result.previewSha256 !== job.payload?.previewSha256
    || result.configSha256 !== job.payload?.configSha256
    || result.fpmSha256 !== job.payload?.fpmSha256
    || typeof result.nginxSha256 !== 'string' || !SHA256_PATTERN.test(result.nginxSha256)
    || typeof result.databaseCreated !== 'boolean' || result.httpHealthy !== true) {
    throw new JobRegistryError('invalid_job_result', 'Roundcube result does not match the queued configuration');
  }
  return {
    version: 1,
    previewSha256: result.previewSha256,
    configSha256: result.configSha256,
    fpmSha256: result.fpmSha256,
    nginxSha256: result.nginxSha256,
    databaseCreated: result.databaseCreated,
    httpHealthy: true,
    applied: true,
    sideEffects: true,
  };
}

function sanitizeResult(job, result) {
  if (isWebsiteCopyOperation(job.operation)) {
    const counts = websiteCopyResultCounts(job.operation, result);
    if (!counts || result.sourceWebsiteId !== job.payload?.websiteId || result.targetWebsiteId !== job.payload?.targetWebsiteId
      || result.digest !== job.payload?.previewDigest) {
      throw new JobRegistryError('invalid_job_result', 'Website copy result does not match the queued operation');
    }
    return counts;
  }
  if (job.operation === OPERATIONS.WEBSITE_BACKUP_ACTION) {
    if (!result || result.version !== 1 || result.operationId !== job.payload?.operationId || result.websiteId !== job.payload?.websiteId
      || !UUID_PATTERN.test(result.repositoryId ?? '') || !['backup', 'restore', 'check', 'plan'].includes(result.kind)
      || !['succeeded', 'rolled_back'].includes(result.status) || result.verified !== true
      || result.sideEffects !== (result.kind !== 'check')
      || (result.kind === 'backup' && !/^[A-Za-z0-9_-]{8,128}$/.test(result.snapshotId ?? ''))
      || (result.kind === 'restore' && !/^[A-Za-z0-9_-]{8,128}$/.test(result.preRestoreSnapshotId ?? ''))) {
      throw new JobRegistryError('invalid_job_result', 'Website backup result does not match the queued operation');
    }
    return { version: 1, operationId: result.operationId, websiteId: result.websiteId, repositoryId: result.repositoryId,
      kind: result.kind, status: result.status, snapshotId: result.snapshotId ?? null, preRestoreSnapshotId: result.preRestoreSnapshotId ?? null,
      verified: true, sideEffects: result.sideEffects };
  }
  if (DOCKER_COMPOSE_OPERATION_SET.has(job.operation)) return sanitizeDockerComposeResult(job, result);
  if (job.operation === OPERATIONS.DOCKER_VOLUME_DELETE) {
    try {
      return sanitizeDockerVolumeJobResult(job, result);
    } catch {
      throw new JobRegistryError('invalid_job_result', 'Docker volume deletion result does not match the queued operation');
    }
  }
  if (job.operation === OPERATIONS.SYSTEM_SERVICES_INSPECT) return sanitizeManagedServiceResult(job, result);
  if ([OPERATIONS.DATABASE_INSPECT, OPERATIONS.DATABASE_CREATE, OPERATIONS.DATABASE_DELETE].includes(job.operation)) {
    return sanitizeDatabaseResult(job, result);
  }
  if (job.operation === OPERATIONS.DATABASE_BACKUP) return sanitizeDatabaseBackupJobResult(job, result);
  if (job.operation === OPERATIONS.DATABASE_RESTORE) return sanitizeDatabaseRestoreJobResult(job, result);
  if ([OPERATIONS.DATABASE_CREDENTIAL_APPLY, OPERATIONS.DATABASE_CREDENTIAL_DELETE].includes(job.operation)) {
    return sanitizeDatabaseCredentialJobResult(job, result);
  }
  if (job.operation === OPERATIONS.DNS_RECORD_APPLY) return sanitizeDnsRecordResult(job, result);
  if (job.operation === OPERATIONS.MAIL_CONFIG_APPLY) return sanitizeMailConfigResult(job, result);
  if (job.operation === OPERATIONS.MAIL_CONFIG_ROLLBACK) return sanitizeMailConfigRollbackResult(job, result);
  if (job.operation === OPERATIONS.MAIL_DKIM_APPLY) return sanitizeMailDkimResult(job, result);
  if ([OPERATIONS.MAIL_DATA_BACKUP, OPERATIONS.MAIL_DATA_RESTORE, OPERATIONS.MAIL_DATA_DELETE].includes(job.operation)) {
    return sanitizeMailDataResult(job, result);
  }
  if (job.operation === OPERATIONS.ROUNDCUBE_CONFIG_APPLY) return sanitizeRoundcubeConfigResult(job, result);
  if ([OPERATIONS.CRON_APPLY, OPERATIONS.CRON_REMOVE].includes(job.operation)) {
    return sanitizeWebsiteCronJobResult(job, result);
  }
  if (job.operation === OPERATIONS.WEBSITE_PHP_ACTION) {
    return sanitizeWebsitePhpToolJobResult(job, result);
  }
  if (job.operation === OPERATIONS.APP_NODE_PASSENGER_MIGRATE) return sanitizeNodePassengerMigrationJobResult(job, result);
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new JobRegistryError('invalid_job_result', 'Agent job result must be an object');
  }

  if (job.operation === OPERATIONS.DOMAIN_STAGE) {
    if (typeof result.checksum !== 'string' || !SHA256_PATTERN.test(result.checksum)) throw new JobRegistryError('invalid_job_result', 'Domain staging result requires a SHA-256 checksum');
    if (typeof result.configName !== 'string' || result.configName.length < 1 || result.configName.length > 300) throw new JobRegistryError('invalid_job_result', 'Domain staging result configName is invalid');
    if (!Number.isInteger(result.bytes) || result.bytes < 1 || result.bytes > 2 * 1024 * 1024) throw new JobRegistryError('invalid_job_result', 'Domain staging result byte size is invalid');
    return { checksum: result.checksum, configName: result.configName, bytes: result.bytes };
  }

  if (job.operation === OPERATIONS.DOMAIN_ACTIVATE) {
    if (typeof result.checksum !== 'string' || !SHA256_PATTERN.test(result.checksum)) throw new JobRegistryError('invalid_job_result', 'Domain activation result requires a SHA-256 checksum');
    if (typeof result.configName !== 'string' || result.configName.length < 1 || result.configName.length > 300) throw new JobRegistryError('invalid_job_result', 'Domain activation result configName is invalid');
    if (result.active !== true) throw new JobRegistryError('invalid_job_result', 'Domain activation result must confirm active state');
    return { checksum: result.checksum, configName: result.configName, active: true };
  }

  if (job.operation === OPERATIONS.SSL_ISSUE) {
    if (result.staging === true) return sanitizeCertificateValidation(result);
    return sanitizeCertificateMetadata(result);
  }

  if (job.operation === OPERATIONS.SSL_RENEW) {
    if (result.dryRun === true && result.status === 'validated') {
      const certName = boundedString(result.certName, 253);
      if (!certName) throw new JobRegistryError('invalid_job_result', 'Certificate dry-run result certName is invalid');
      return { certName, dryRun: true, status: 'validated' };
    }
    return sanitizeCertificateMetadata(result);
  }

  if (job.operation === OPERATIONS.APP_STATIC_DEPLOY) return sanitizeStaticDeploymentResult(job, result);
  if (job.operation === OPERATIONS.APP_STATIC_ROLLBACK) return sanitizeStaticRollbackResult(job, result);
  if ([OPERATIONS.APP_NODE_PASSENGER_DEPLOY, OPERATIONS.APP_NODE_PASSENGER_ROLLBACK].includes(job.operation)) {
    return normalizePassengerReleaseResult(result, { operation: job.operation, payload: job.payload,
      identity: { jobId: job.id, applicationId: job.resourceId, websiteId: job.payload.websiteId } });
  }
  if (job.operation === OPERATIONS.APP_NODE_DEPLOY) return sanitizeNodeDeploymentResult(job, result);
  if (job.operation === OPERATIONS.APP_NODE_ROLLBACK) return sanitizeNodeRollbackResult(job, result);
  if (job.operation === OPERATIONS.APP_NODE_RESTART) return sanitizeNodeRestartResult(job, result);
  if (job.operation === OPERATIONS.APP_NODE_STATUS) return sanitizeNodeStatusResult(job, result);
  if (job.operation === OPERATIONS.APP_NODE_PROCESS) return sanitizeNodeProcessResult(job, result);
  if (job.operation === OPERATIONS.APP_PYTHON_DEPLOY) return sanitizePythonDeploymentResult(job, result);
  if (job.operation === OPERATIONS.APP_PYTHON_ROLLBACK) return sanitizePythonRollbackResult(job, result);
  if (job.operation === OPERATIONS.APP_PYTHON_RESTART) return sanitizePythonRestartResult(job, result);
  if (job.operation === OPERATIONS.APP_PYTHON_STATUS) return sanitizePythonStatusResult(job, result);
  if (job.operation === OPERATIONS.SYSTEM_NODE_RUNTIMES_INSPECT) return sanitizeNodeRuntimeInventory(result);
  if (job.operation === OPERATIONS.SYSTEM_NODE_RUNTIME_INSTALL) return sanitizeNodeRuntimeInstallResult(job, result);
  if (job.operation === OPERATIONS.SYSTEM_PACKAGES_INSPECT || job.operation === OPERATIONS.SYSTEM_UPGRADE) {
    return sanitizeSystemPackageResult(job, result);
  }
  if (job.operation === OPERATIONS.SYSTEM_SERVICE_INSTALL || job.operation === OPERATIONS.SYSTEM_SERVICE_CONTROL) {
    return sanitizeManagedServiceResult(job, result);
  }
  throw new JobRegistryError('invalid_operation', 'Agent operation is not supported by the async queue');
}

export function createJobRegistry({
  filePath = null,
  now = () => Date.now(),
  retryBudget = 3,
  retryBackoffBaseMs = 0,
  retryBackoffMaxMs = 30000,
  maxAttempts = 5,
  reauthorize = null,
  storeLock = null,
  storeLockFactory = createProcessStoreLock,
  retentionDays = jobRetentionDaysFromEnv(),
  // Returns true for a finished job that must stay in the active file (e.g. pending reconciliation).
  retainJob = () => false,
} = {}) {
  if (!Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > MAX_JOB_RETENTION_DAYS) {
    throw new JobRegistryError('invalid_job_retention', 'Job retention must be a whole number of days');
  }
  if (typeof retainJob !== 'function') throw new JobRegistryError('invalid_job_retention', 'Job retention predicate is invalid');
  const defaultReauthorize = typeof reauthorize === 'function' ? reauthorize : null;
  let state = emptyState();
  let initialized = false;
  let writeChain = Promise.resolve();
  let mutationTail = Promise.resolve();
  const lockStorage = new AsyncLocalStorage();

  const resolvedFilePath = filePath ? path.resolve(filePath) : null;
  const lock = storeLock !== false && resolvedFilePath && typeof storeLockFactory === 'function'
    ? (storeLock ?? storeLockFactory({ filePath: resolvedFilePath, now }))
    : null;

  async function withStoreLock(action) {
    if (typeof action !== 'function') throw new TypeError('action must be a function');
    if (!lock) {
      return action();
    }
    if (lockStorage.getStore() === lock) {
      return action();
    }
    const operation = mutationTail.catch(() => {}).then(async () => {
      return lockStorage.run(lock, async () => {
        return lock.withLock(action);
      });
    });
    mutationTail = operation.catch(() => {});
    return operation;
  }

  const archivePath = filePath ? jobArchivePathFor(filePath) : null;

  function isExpired(job) {
    if (!ARCHIVABLE_JOB_STATUSES.has(job.status)) return false;
    const finishedAt = Date.parse(job.finishedAt ?? '');
    if (!Number.isFinite(finishedAt) || finishedAt >= now() - retentionDays * DAY_MS) return false;
    return retainJob(Object.freeze({ id: job.id, serverId: job.serverId, status: job.status })) !== true;
  }

  async function readArchive() {
    try {
      const parsed = await readJsonWithFallback(archivePath);
      if (parsed?.version !== STORE_VERSION || !Array.isArray(parsed.jobs)) throw new Error('unsupported or invalid job archive state');
      return parsed;
    } catch (error) {
      if (error?.code === 'ENOENT') return emptyState();
      throw error;
    }
  }

  async function findArchivedJob(predicate) {
    if (!archivePath) return null;
    return (await readArchive()).jobs.find(predicate) ?? null;
  }

  async function appendToArchive(jobs) {
    const archive = await readArchive();
    const ids = new Set(jobs.map((job) => job.id));
    archive.jobs = [...archive.jobs.filter((job) => !ids.has(job.id)), ...jobs];
    await writeTextAtomic(archivePath, JSON.stringify(archive, null, 2), { directoryMode: 0o700 });
  }

  async function persist() {
    if (!filePath) return;
    const expired = state.jobs.filter(isExpired);
    const fullSnapshot = JSON.stringify(state, null, 2);
    const archivedJobs = expired.length === 0 ? [] : structuredClone(expired);
    const snapshot = expired.length === 0
      ? fullSnapshot
      : JSON.stringify({ ...state, jobs: state.jobs.filter((job) => !expired.includes(job)) }, null, 2);
    writeChain = writeChain.then(async () => {
      let text = snapshot;
      if (archivedJobs.length > 0) {
        // The archive is written first; a crash before the main write leaves the job in both files and main wins.
        try {
          await appendToArchive(archivedJobs);
        } catch (error) {
          text = fullSnapshot;
          console.error(`[yunpanel-api] job archive unavailable; finished jobs stay active: ${error?.code ?? error?.name ?? 'error'}`);
        }
      }
      await writeTextAtomic(filePath, text, { directoryMode: 0o700 });
    });
    return writeChain;
  }

  async function reload() {
    if (!filePath) return;
    try {
      const parsed = await readJsonWithFallback(filePath);
      if (parsed?.version !== STORE_VERSION || !Array.isArray(parsed.jobs)) throw new Error('unsupported or invalid job registry state');
      state = parsed;
      initialized = true;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
      if (!initialized) {
        state = emptyState();
        initialized = true;
      }
    }
  }

  async function init() {
    if (initialized && !filePath) return;
    await withStoreLock(async () => {
      await reload();
      initialized = true;
      if (archivePath && state.jobs.some(isExpired)) await persist();
    });
  }

  async function ensureInitialized() {
    if (!initialized) await init();
  }

  async function enqueue({
    serverId,
    type,
    operation,
    payload,
    resourceType,
    resourceId,
    idempotencyKey = null,
    authorization = null,
    backoffMs = null,
    manual = false,
    manualRetry = false,
  }) {
    return withStoreLock(async () => {
      await ensureInitialized();
      await reload();
      if (typeof serverId !== 'string' || !serverId) throw new JobRegistryError('invalid_server', 'serverId is required');
      if (typeof type !== 'string' || type.length < 1 || type.length > 80) throw new JobRegistryError('invalid_job_type', 'Job type is invalid');
      if (!ASYNC_OPERATIONS.has(operation)) throw new JobRegistryError('invalid_operation', 'Agent operation is not supported by the async queue');
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new JobRegistryError('invalid_payload', 'Job payload must be an object');
      if (!RESOURCE_TYPES.has(resourceType)) throw new JobRegistryError('invalid_resource_type', 'Job resource type is invalid');
      if (typeof resourceId !== 'string' || !resourceId) throw new JobRegistryError('invalid_resource_id', 'Job resource id is required');
      if (idempotencyKey !== null && (typeof idempotencyKey !== 'string' || !IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey))) {
        throw new JobRegistryError('invalid_idempotency_key', 'Job idempotency key is invalid');
      }
      const privateAuthorization = normalizeJobAuthorization(authorization, { optional: true });
      const websiteCopy = isWebsiteCopyOperation(operation);
      if (websiteCopy) {
        if (resourceType !== 'application' || resourceId !== payload.applicationId) {
          throw new JobRegistryError('invalid_resource_id', 'Website copy resource must match its source Application');
        }
        if (privateAuthorization?.kind !== 'panel' || privateAuthorization.role !== 'owner'
          || privateAuthorization.websiteId !== payload.websiteId || privateAuthorization.sessionId !== payload.actorSessionId
          || privateAuthorization.actorId !== payload.actorUserId || privateAuthorization.userId !== payload.actorUserId
          || (privateAuthorization.scope != null && privateAuthorization.scope !== 'website')
          || (privateAuthorization.serverId != null && privateAuthorization.serverId !== serverId)) {
          throw new JobRegistryError('job_authorization_required', 'Website copy requires its authenticated source Owner', 403);
        }
      }

      const requestDigest = idempotencyKey === null ? null : idempotencyDigest({
        serverId, type, operation, payload, resourceType, resourceId,
      });
      const existing = idempotencyKey === null ? null : state.jobs.find((candidate) => candidate.idempotencyKey === idempotencyKey);
      const assertSameWork = (job) => {
        if (job.idempotencyDigest !== requestDigest) {
          throw new JobRegistryError('job_idempotency_conflict', 'Job idempotency key was already used for different work', 409);
        }
        const jobAuthorization = normalizeJobAuthorization(job.authorization, { optional: true });
        if (jobAuthorization && privateAuthorization
          && JSON.stringify(jobAuthorization) !== JSON.stringify(privateAuthorization)
          && !isSameActorInAnotherSession(jobAuthorization, privateAuthorization)) {
          throw new JobRegistryError(
            'job_authorization_conflict',
            'Job idempotency key is already bound to a different private authorization scope',
            409,
          );
        }
        return jobAuthorization;
      };
      if (!existing && idempotencyKey !== null) {
        // Archived jobs are final: the same work returns the archived job and is never re-run or retried.
        const archived = await findArchivedJob((candidate) => candidate.idempotencyKey === idempotencyKey);
        if (archived) {
          assertSameWork(archived);
          return enqueueResult(archived, false);
        }
      }
      if (existing) {
        const existingAuthorization = assertSameWork(existing);
        if (isNonRetryableOperation(operation) && existing.status === 'failed') {
          if (manual === true || manualRetry === true) {
            throw new JobRegistryError(
              'job_not_retryable',
              operation === OPERATIONS.DOCKER_VOLUME_DELETE
                ? 'A failed Docker volume deletion cannot be replayed; request a fresh preview'
                : 'A failed website copy cannot be replayed',
              409,
            );
          }
          return enqueueResult(existing, false);
        }
        let changed = false;
        if (!existingAuthorization && privateAuthorization) {
          existing.authorization = privateAuthorization;
          changed = true;
        }
        if (existing.status === 'failed') {
          const attempts = Number.isInteger(existing.attempts) ? existing.attempts : 0;
          const isManual = manual === true || manualRetry === true;
          const isAuthRetryable = privateAuthorization && RETRYABLE_PREFLIGHT_AUTH_FAILURES.has(existing.error?.code);
          const isTransient = isTransientJobError(existing.error?.code);

          let canRetry = false;
          if (isManual) {
            if (attempts >= maxAttempts) {
              throw new JobRegistryError('retry_limit_exceeded', 'Maximum system retry limit reached', 409);
            }
            if (existingAuthorization && !isAuthorizedActor(existingAuthorization, privateAuthorization)) {
              throw new JobRegistryError('job_authorization_required', 'Manual retry requires valid authorization', 403);
            }
            canRetry = true;
          } else if ((isAuthRetryable || isTransient) && attempts < retryBudget) {
            canRetry = true;
          } else if (attempts >= retryBudget) {
            if (!existing.retryExhausted) {
              existing.retryExhausted = true;
              changed = true;
            }
          }

          if (canRetry) {
            const conflict = state.jobs.some((candidate) => candidate.id !== existing.id
              && candidate.resourceType === existing.resourceType
              && candidate.resourceId === existing.resourceId
              && ['queued', 'running'].includes(candidate.status));
            if (conflict) {
              throw new JobRegistryError(`${existing.resourceType}_job_conflict`, `A ${existing.resourceType} operation is already queued or running`, 409);
            }

            const failedAt = existing.finishedAt ? Date.parse(existing.finishedAt) : now();

            // A retry by the same user from a newer session runs with that live session.
            if (isSameActorInAnotherSession(existingAuthorization, privateAuthorization)) {
              existing.authorization = privateAuthorization;
            }
            existing.status = 'queued';
            existing.startedAt = null;
            existing.finishedAt = null;
            existing.result = null;
            existing.error = null;
            existing.retryExhausted = false;
            if (isManual) {
              existing.manualRetry = true;
              if (backoffMs !== null && Number.isFinite(backoffMs) && backoffMs > 0) {
                const delay = Math.min(backoffMs, retryBackoffMaxMs);
                existing.availableAt = new Date(now() + delay).toISOString();
              } else {
                existing.availableAt = null;
              }
            } else {
              existing.manualRetry = null;
              if (backoffMs !== null && Number.isFinite(backoffMs) && backoffMs > 0) {
                const delay = Math.min(backoffMs, retryBackoffMaxMs);
                existing.availableAt = new Date(failedAt + delay).toISOString();
              } else if (retryBackoffBaseMs > 0) {
                const exp = Math.max(0, attempts - 1);
                const delay = Math.min(retryBackoffBaseMs * (2 ** exp), retryBackoffMaxMs);
                existing.availableAt = new Date(failedAt + delay).toISOString();
              } else {
                existing.availableAt = null;
              }
            }
            changed = true;
          }
        }
        if (changed) await persist();
        return enqueueResult(existing, false);
      }
      if (state.jobs.some((candidate) => candidate.resourceType === resourceType
        && candidate.resourceId === resourceId && ['queued', 'running'].includes(candidate.status))) {
        throw new JobRegistryError(`${resourceType}_job_conflict`, `A ${resourceType} operation is already queued or running`, 409);
      }

      const id = randomUUID();
      const deploymentOperation = operation === OPERATIONS.APP_STATIC_DEPLOY
        || operation === OPERATIONS.APP_NODE_DEPLOY
        || operation === OPERATIONS.APP_NODE_PASSENGER_DEPLOY
        || operation === OPERATIONS.APP_PYTHON_DEPLOY;
      const effectivePayload = deploymentOperation ? { ...payload, deploymentId: id } : payload;
      try {
        createOperationEnvelope({ id, operation, payload: effectivePayload });
      } catch (error) {
        throw new JobRegistryError('invalid_operation_payload', error.message);
      }

      const timestamp = new Date(now()).toISOString();
      const job = {
        id,
        serverId,
        type,
        operation,
        payload: effectivePayload,
        resourceType,
        resourceId,
        status: 'queued',
        createdAt: timestamp,
        startedAt: null,
        finishedAt: null,
        attempts: 0,
        result: null,
        error: null,
        idempotencyKey,
        idempotencyDigest: requestDigest,
        authorization: privateAuthorization,
      };
      state.jobs.push(job);
      await persist();
      return enqueueResult(job, true);
    });
  }

  async function findIdempotentJob({ serverId, type, operation, payload, resourceType, resourceId, idempotencyKey } = {}) {
    return withStoreLock(async () => {
      await ensureInitialized();
      await reload();
      if (typeof idempotencyKey !== 'string' || !IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
        throw new JobRegistryError('invalid_idempotency_key', 'Job idempotency key is invalid');
      }
      const existing = state.jobs.find((candidate) => candidate.idempotencyKey === idempotencyKey)
        ?? await findArchivedJob((candidate) => candidate.idempotencyKey === idempotencyKey);
      if (!existing) return null;
      const requestDigest = idempotencyDigest({
        serverId, type, operation, payload, resourceType, resourceId,
      });
      if (existing.idempotencyDigest !== requestDigest) {
        throw new JobRegistryError('job_idempotency_conflict', 'Job idempotency key was already used for different work', 409);
      }
      return publicJob(existing);
    });
  }

  async function getJobForIdempotencyKey(key) {
    if (typeof key !== 'string' || !IDEMPOTENCY_KEY_PATTERN.test(key)) throw new JobRegistryError('invalid_idempotency_key', 'Job idempotency key is invalid');
    return withStoreLock(async () => {
      await ensureInitialized(); await reload();
      const job = state.jobs.find(candidate => candidate.idempotencyKey === key)
        ?? await findArchivedJob(candidate => candidate.idempotencyKey === key);
      return job ? publicJob(job) : null;
    });
  }

  async function claimNext(serverId, options = {}) {
    return withStoreLock(async () => {
      await ensureInitialized();
      await reload();
      const reauthorizeFn = options?.reauthorize ?? defaultReauthorize;
      const job = state.jobs.find((candidate) => candidate.serverId === serverId
        && candidate.status === 'queued'
        && (!candidate.availableAt || Date.parse(candidate.availableAt) <= now()));
      if (!job) return null;
      const privateAuthorization = normalizeJobAuthorization(
        job.authorization,
        { optional: true },
      );

      if (typeof reauthorizeFn === 'function' && (privateAuthorization || options?.reauthorizeAlways)) {
        let authResult = null;
        let authError = null;
        try {
          authResult = await reauthorizeFn(privateAuthorization, job);
        } catch (err) {
          authError = err;
        }

        const isAuthorized = authError === null
          && authResult !== false
          && (authResult === true || (authResult && authResult.authorized !== false));

        if (!isAuthorized) {
          job.status = 'cancelled';
          job.finishedAt = new Date(now()).toISOString();
          job.error = {
            code: 'job_tenant_reauthorization_failed',
            message: authError?.message || authResult?.message || 'Live tenant reauthorization failed at mutation start',
          };
          await persist();
          return {
            job: publicJob(job),
            cancelled: true,
            reason: 'job_tenant_reauthorization_failed',
            error: job.error,
          };
        }
      }

      job.status = 'running';
      job.startedAt = new Date(now()).toISOString();
      job.attempts += 1;
      job.availableAt = null;
      await persist();
      return {
        job: publicJob(job),
        envelope: createOperationEnvelope({ id: job.id, operation: job.operation, payload: job.payload }),
        authorization: privateAuthorization,
      };
    });
  }

  async function complete({ serverId, jobId, status, result = null, error = null }) {
    return withStoreLock(async () => {
      await ensureInitialized();
      await reload();
      if (!['succeeded', 'failed'].includes(status)) throw new JobRegistryError('invalid_completion_status', 'Agent completion status must be succeeded or failed');
      const job = state.jobs.find((candidate) => candidate.id === jobId && candidate.serverId === serverId);
      if (!job) throw new JobRegistryError('job_not_found', 'Job not found', 404);
      if (job.status === 'succeeded' || job.status === 'failed') {
        if (job.status === status) return publicJob(job);
        throw new JobRegistryError('job_already_completed', 'Job is already completed with a different status', 409);
      }
      if (job.status !== 'running') throw new JobRegistryError('job_not_running', 'Only running jobs may be completed', 409);

      job.result = status === 'succeeded' ? sanitizeResult(job, result) : null;
      job.error = status === 'failed' ? validateError(error) : null;
      job.status = status;
      job.finishedAt = new Date(now()).toISOString();
      await persist();
      return publicJob(job);
    });
  }

  async function cancel(jobId) {
    return withStoreLock(async () => {
      await ensureInitialized();
      await reload();
      const job = state.jobs.find((candidate) => candidate.id === jobId);
      if (!job) throw new JobRegistryError('job_not_found', 'Job not found', 404);
      if (job.status !== 'queued') throw new JobRegistryError('job_not_cancellable', 'Only queued jobs may be cancelled', 409);
      job.status = 'cancelled';
      job.finishedAt = new Date(now()).toISOString();
      await persist();
      return publicJob(job);
    });
  }

  async function getJob(jobId) {
    return withStoreLock(async () => {
      await ensureInitialized();
      await reload();
      const job = state.jobs.find((candidate) => candidate.id === jobId)
        ?? await findArchivedJob((candidate) => candidate.id === jobId);
      return job ? publicJob(job) : null;
    });
  }

  async function listJobs({ serverId = null, resourceType = null, resourceId = null, status = null } = {}) {
    return withStoreLock(async () => {
      await ensureInitialized();
      await reload();
      if (status && !JOB_STATUSES.has(status)) throw new JobRegistryError('invalid_status', 'Job status filter is invalid');
      return state.jobs
        .filter((job) => !serverId || job.serverId === serverId)
        .filter((job) => !resourceType || job.resourceType === resourceType)
        .filter((job) => !resourceId || job.resourceId === resourceId)
        .filter((job) => !status || job.status === status)
        .map(publicJob);
    });
  }

  async function retryJob(jobIdOrOptions, maybeOptions = {}) {
    return withStoreLock(async () => {
      await ensureInitialized();
      await reload();
      let jobId;
      let serverId = null;
      let authorization = null;
      let backoffMs = null;

      if (typeof jobIdOrOptions === 'string') {
        jobId = jobIdOrOptions;
        if (maybeOptions && typeof maybeOptions === 'object') {
          serverId = maybeOptions.serverId ?? null;
          authorization = maybeOptions.authorization ?? null;
          backoffMs = maybeOptions.backoffMs ?? null;
        }
      } else if (jobIdOrOptions && typeof jobIdOrOptions === 'object') {
        jobId = jobIdOrOptions.jobId;
        serverId = jobIdOrOptions.serverId ?? null;
        authorization = jobIdOrOptions.authorization ?? null;
        backoffMs = jobIdOrOptions.backoffMs ?? null;
      }

      if (typeof jobId !== 'string' || !jobId) throw new JobRegistryError('invalid_job_id', 'jobId is required');

      const job = state.jobs.find((candidate) => candidate.id === jobId && (!serverId || candidate.serverId === serverId));
      if (!job) throw new JobRegistryError('job_not_found', 'Job not found', 404);
      if (isNonRetryableOperation(job.operation)) {
        throw new JobRegistryError(
          'job_not_retryable',
          job.operation === OPERATIONS.DOCKER_VOLUME_DELETE
            ? 'A failed Docker volume deletion cannot be replayed; request a fresh preview'
            : 'A failed website copy cannot be replayed',
          409,
        );
      }
      if (job.status !== 'failed') {
        throw new JobRegistryError('job_not_retryable', 'Only failed jobs may be manually retried', 409);
      }

      const attempts = Number.isInteger(job.attempts) ? job.attempts : 0;
      if (attempts >= maxAttempts) {
        throw new JobRegistryError('retry_limit_exceeded', 'Maximum system retry limit reached', 409);
      }

      const privateAuthorization = normalizeJobAuthorization(authorization, { optional: true });
      const existingAuthorization = normalizeJobAuthorization(job.authorization, { optional: true });

      if (existingAuthorization) {
        if (!privateAuthorization || !isAuthorizedActor(existingAuthorization, privateAuthorization)) {
          throw new JobRegistryError('job_authorization_required', 'Manual retry requires valid authorization', 403);
        }
        // A legitimate manual retry uses the current session, never the expired one.
        job.authorization = privateAuthorization;
      } else if (privateAuthorization) {
        job.authorization = privateAuthorization;
      }

      const conflict = state.jobs.some((candidate) => candidate.id !== job.id
        && candidate.resourceType === job.resourceType
        && candidate.resourceId === job.resourceId
        && ['queued', 'running'].includes(candidate.status));
      if (conflict) {
        throw new JobRegistryError(`${job.resourceType}_job_conflict`, `A ${job.resourceType} operation is already queued or running`, 409);
      }

      job.status = 'queued';
      job.startedAt = null;
      job.finishedAt = null;
      job.result = null;
      job.error = null;
      job.retryExhausted = false;
      job.manualRetry = true;
      if (backoffMs !== null && Number.isFinite(backoffMs) && backoffMs > 0) {
        const delay = Math.min(backoffMs, retryBackoffMaxMs);
        job.availableAt = new Date(now() + delay).toISOString();
      } else {
        job.availableAt = null;
      }
      await persist();
      return publicJob(job);
    });
  }

  async function reauthorizeJob(jobId, reauthorizeFn = defaultReauthorize) {
    return withStoreLock(async () => {
      await ensureInitialized();
      await reload();
      if (typeof jobId !== 'string' || !jobId) throw new JobRegistryError('invalid_job_id', 'jobId is required');
      const job = state.jobs.find((candidate) => candidate.id === jobId);
      if (!job) throw new JobRegistryError('job_not_found', 'Job not found', 404);
      if (typeof reauthorizeFn !== 'function') throw new JobRegistryError('invalid_reauthorize_handler', 'Reauthorize function is required');

      const privateAuthorization = normalizeJobAuthorization(
        job.authorization,
        { optional: true },
      );
      let authResult = null;
      let authError = null;
      try {
        authResult = await reauthorizeFn(privateAuthorization, job);
      } catch (err) {
        authError = err;
      }

      const isAuthorized = authError === null
        && authResult !== false
        && (authResult === true || (authResult && authResult.authorized !== false));

      if (!isAuthorized) {
        if (['queued', 'running'].includes(job.status)) {
          job.status = 'cancelled';
          job.finishedAt = new Date(now()).toISOString();
          job.error = {
            code: 'job_tenant_reauthorization_failed',
            message: authError?.message || authResult?.message || 'Live tenant reauthorization failed',
          };
          await persist();
        }
        return {
          job: publicJob(job),
          authorized: false,
          reason: 'job_tenant_reauthorization_failed',
          error: job.error,
        };
      }

      return {
        job: publicJob(job),
        authorized: true,
        context: authResult,
      };
    });
  }

  const manualRetry = retryJob;

  return {
    init,
    reload: () => withStoreLock(reload),
    enqueue,
    findIdempotentJob,
    getJobForIdempotencyKey,
    claimNext,
    complete,
    cancel,
    getJob,
    listJobs,
    retryJob,
    manualRetry,
    reauthorizeJob,
    withLock: (action) => withStoreLock(action),
    storeLock: lock,
  };
}
