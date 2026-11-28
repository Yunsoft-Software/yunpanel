export { formatBytes } from './format-bytes.js';
import { formatLocaleBytes } from './format-bytes.js';

const DAY = 86400000;
const ACTIVE_JOBS = new Set(['queued', 'running']);
const CRON = 'cron';
const BACKUP = 'backup';
export const SITE_TABS = [
  ['overview', 'Genel bakış'], ['resources', 'Site kaynakları'], ['node', 'Uygulama'], ['deploy', 'Git / Yayınlama'],
  ['hosting', 'Barındırma ayarları'], ['domains', 'Alan adları ve yönlendirme'], ['dns', 'DNS'], ['ssl', 'SSL/TLS sertifikaları'], ['files', 'Dosyalar'],
  ['databases', 'Veritabanları'], ['mail', 'E-posta'], ['logs', 'Günlükler'], ['analytics', 'İstatistikler'],
  [CRON, 'Zamanlanmış görevler'], [BACKUP, 'Yedekleme ve geri yükleme'], ['terminal', 'Terminal'],
  ['php', 'PHP ayarları'], ['wordpress', 'WordPress'], ['access', 'Erişim hesapları'], ['settings', 'Site ayarları'],
];
export function domainTargetLabel(domain) {
  if (domain.targetType === 'redirect') return `Yönlendirme → ${domain.target?.url ?? '—'}`;
  if (domain.targetType === 'php') return 'PHP-FPM';
  return domain.targetType === 'static' ? domain.target?.root : `127.0.0.1:${domain.target?.upstreamPort ?? '—'}`;
}

export function normalizeSiteTab(tab) {
  if (!tab || typeof tab !== 'string') return 'overview';
  const lower = tab.toLowerCase().trim();
  if (['statistics', 'stats', 'analytics'].includes(lower)) return 'analytics';
  if (['scheduled-tasks', 'tasks', 'crons', 'task', 'cron'].includes(lower)) return 'cron';
  if (['backup', 'backups', 'restore', 'restores', 'backup-restore'].includes(lower)) return 'backup';
  if (['git', 'deploy', 'deployment', 'deployments'].includes(lower)) return 'deploy';
  if (['sftp', 'ssh', 'access-accounts', 'security', 'access'].includes(lower)) return 'access';
  if (['wp', 'wordpress'].includes(lower)) return 'wordpress';
  if (lower === 'php') return 'php';
  if (['file-manager', 'file', 'files'].includes(lower)) return 'files';
  if (['database', 'databases', 'db'].includes(lower)) return 'databases';
  if (['mail', 'mailbox', 'mailboxes', 'email'].includes(lower)) return 'mail';
  if (['ssl', 'certificate', 'certificates', 'ssl-tls', 'ssl-certificates'].includes(lower)) return 'ssl';
  if (['log', 'logs', 'logging'].includes(lower)) return 'logs';
  if (['node', 'application', 'app', 'environment', 'python', 'docker'].includes(lower)) return 'node';
  if (['settings', 'configuration', 'config', 'settings-hosting'].includes(lower)) return 'settings';
  if (['dns', 'dns-records'].includes(lower)) return 'dns';
  if (['domains', 'domain', 'alias', 'aliases'].includes(lower)) return 'domains';
  if (['resources'].includes(lower)) return 'resources';
  if (['hosting'].includes(lower)) return 'hosting';
  if (['terminal'].includes(lower)) return 'terminal';
  if (['overview', 'dashboard'].includes(lower)) return 'overview';
  return 'overview';
}
export const siteHref = (id, tab = 'overview') => {
  if (!id) return '/websites';
  const normalized = normalizeSiteTab(tab);
  return `/websites/${encodeURIComponent(id)}/${SITE_TABS.some(([key]) => key === normalized) ? normalized : 'overview'}`;
};
export function safeReturnHref(candidate, fallback = '/websites') {
  if (typeof candidate !== 'string' || !candidate.startsWith('/') || candidate.startsWith('//') || candidate.includes('\\')) {
    return fallback;
  }
  if (/^\/(websites|mail|files|databases|statistics|cron|backups|settings|users|customers|tools-settings|dashboard|applications|servers|docker|jobs|audit)(\?|\/|$)/.test(candidate)) {
    return candidate;
  }
  return fallback;
}
const SSL_TONE_STATE = Object.freeze({ success: 'active', warning: 'warning', danger: 'error', neutral: 'unknown' });
function formatDay(value) {
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toLocaleDateString('tr-TR', { dateStyle: 'medium' }) : null;
}
// Remaining-day tone: >= 30 success, < 30 warning, < 7 danger.
export function certificateTone(days) {
  if (!Number.isFinite(days)) return 'neutral';
  if (days < 7) return 'danger';
  return days < 30 ? 'warning' : 'success';
}
function withBadge(result, tone) {
  const expiresAt = result.certificate?.validTo ?? null;
  const expiryLabel = formatDay(expiresAt);
  const badgeLabel = Number.isFinite(result.days) && result.days > 0 ? `SSL · ${result.days} gün` : result.label.startsWith('SSL') ? result.label : `SSL · ${result.label}`;
  return {
    ...result, tone, badgeState: SSL_TONE_STATE[tone], badgeLabel, expiresAt, expiryLabel,
    title: expiryLabel ? `SSL sertifikası bitişi: ${expiryLabel}` : `SSL: ${result.label}`,
  };
}
// Existing fields (state, label, certificate, days) keep their meaning; badge fields are additive.
export function certificateState(domain, certificates, now = Date.now()) {
  if (!Array.isArray(certificates)) return withBadge({ state: 'unknown', label: 'SSL bilgisi alınamadı' }, 'neutral');
  const certificate = certificates.find((item) => item.id === domain.certificateId);
  if (!certificate) {
    const managed = domain.httpsMode === 'managed';
    return withBadge({ state: managed ? 'pending' : 'off', label: managed ? 'Sertifika bekliyor' : 'SSL kapalı' }, managed ? 'warning' : 'neutral');
  }
  if (certificate.staging) return withBadge({ state: 'staging', label: 'Test sertifikası', certificate }, 'warning');
  if (certificate.state !== 'active') return withBadge({ state: certificate.state ?? 'unknown', label: certificate.state === 'error' ? 'Sertifika hatası' : 'Sertifika hazır değil', certificate }, certificate.state === 'error' ? 'danger' : 'warning');
  const expiry = Date.parse(certificate.validTo);
  if (!Number.isFinite(expiry)) return withBadge({ state: 'unknown', label: 'Süre bilgisi yok', certificate }, 'neutral');
  const days = Math.ceil((expiry - now) / DAY);
  if (days <= 0) return withBadge({ state: 'expired', label: 'Süresi dolmuş', certificate, days }, 'danger');
  return withBadge({ state: days <= 30 ? 'warning' : 'active', label: `${days} gün`, certificate, days }, certificateTone(days));
}
// Compact overview value for one consumption metric from GET /websites/:id/consumption.
export function consumptionSummary(item, { loading = false } = {}) {
  if (!item) return { value: loading ? 'Ölçülüyor…' : 'Ölçülemedi', detail: null, state: 'unknown' };
  if (item.unknown || item.measured === null || item.measured === undefined) return { value: 'Ölçülemedi', detail: null, state: 'unknown' };
  const value = typeof item.bytes === 'number' && Number.isFinite(item.bytes)
    ? formatLocaleBytes(item.bytes)
    : `${item.measured.toLocaleString('tr-TR', { maximumFractionDigits: 2 })} ${item.unit && item.unit !== 'count' ? item.unit : ''}`.trim();
  const limit = item.enforcedLimit ?? item.definedLimit;
  const detail = Number.isFinite(limit) ? `Sınır: ${limit.toLocaleString('tr-TR', { maximumFractionDigits: 2 })} ${item.unit ?? 'MB'}` : 'Sınırsız';
  const state = item.status === 'exceeded' ? 'error' : item.status === 'warning' ? 'warning' : 'active';
  return { value, detail, state };
}
// Overview quick links: the most used tools, at most six, named exactly like their tabs.
const QUICK_LINK_ORDER = Object.freeze([
  ['files', 'folder'], ['databases', 'database'], ['ssl', 'shield'], ['mail', 'mail'],
  ['backup', 'archive'], ['hosting', 'settings'], ['domains', 'globe'], ['logs', 'file'],
]);
export const SITE_QUICK_LINK_LIMIT = 6;
export function siteQuickLinks(tabs) {
  const list = Array.isArray(tabs) ? tabs : [];
  return QUICK_LINK_ORDER.map(([key, icon]) => {
    const tab = list.find(([tabKey]) => tabKey === key);
    return tab ? [key, tab[1], icon] : null;
  }).filter(Boolean).slice(0, SITE_QUICK_LINK_LIMIT);
}
/** Compatibility view only: never persists or silently assigns an application. */
export function matchingApplications(domain, applications) {
  if (domain.targetType !== 'proxy' || !Number.isInteger(domain.target?.upstreamPort)) return [];
  return applications.filter((app) => app.serverId === domain.serverId && app.type === 'node'
    && app.runtime?.port === domain.target.upstreamPort);
}
export function selectedApplication(domain, applications, requestedId) {
  const matches = matchingApplications(domain, applications);
  if (requestedId) return matches.find((app) => app.id === requestedId) ?? null;
  return matches.length === 1 ? matches[0] : null;
}
export function siteJobs(domain, application, jobs) {
  return jobs.filter((job) => job.serverId === domain.serverId && (
    (job.resourceType === 'domain' && job.resourceId === domain.id)
    || (domain.websiteId && job.resourceType === 'website' && job.resourceId === domain.websiteId)
    || (application && job.resourceType === 'application' && job.resourceId === application.id)
    || (domain.certificateId && job.resourceType === 'certificate' && job.resourceId === domain.certificateId)
  )).sort((a, b) => Date.parse(b.createdAt ?? 0) - Date.parse(a.createdAt ?? 0));
}
export const jobActive = (job) => ACTIVE_JOBS.has(job?.status);
export const jobFinishedAt = (job) => job?.finishedAt ?? job?.completedAt ?? null;
export function jobFromResponse(result) {
  const job = result?.job ?? result;
  if (!job || typeof job.id !== 'string' || !job.id || !['queued', 'running', 'succeeded', 'failed', 'cancelled'].includes(job.status)) {
    throw new Error('API geçerli bir iş kaydı döndürmedi. İşler ekranından son durumu kontrol edin.');
  }
  return job;
}
export function externalSiteUrl(domain) {
  const name = domain.primaryDomain;
  if (typeof name !== 'string' || name.length > 253 || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(name)) return null;
  return `${domain.certificateId ? 'https' : 'http'}://${name}/`;
}
export function parentTrail(domain, domains) {
  const byId = new Map(domains.map((item) => [item.id, item]));
  const seen = new Set([domain.id]); const trail = [];
  let parent = byId.get(domain.parentDomainId);
  while (parent && !seen.has(parent.id)) {
    trail.unshift(parent); seen.add(parent.id); parent = byId.get(parent.parentDomainId);
  }
  return trail;
}
export function formatDate(value) {
  if (value == null || !Number.isFinite(new Date(value).getTime())) return '—';
  return new Date(value).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' });
}
