import { siteHref } from './site-model.js';

const hasId = (value) => typeof value === 'string' && value.length > 0;
const ready = (resource) => resource?.status === 'ready' && Array.isArray(resource.items);
const sameServer = (left, right) => hasId(left?.serverId) && left.serverId === right?.serverId;
const runtimeLabels = { node: 'Node.js', php: 'PHP-FPM', python: 'Python', docker: 'Docker', static: 'Statik site' };
const primaryTools = [
  ['files', 'Dosya yöneticisi', 'folder'], ['databases', 'Veritabanları', 'database'],
  ['ssl', 'SSL/TLS sertifikaları', 'shield'], ['dns', 'DNS', 'globe'],
  ['mail', 'E-posta', 'mail'], ['logs', 'Günlükler', 'file'],
];

// Duplicate identities are ambiguous, not "first record wins". Index once per
// collection update rather than scanning every collection for every visible card.
function index(resource) {
  const records = new Map();
  if (ready(resource)) {
    for (const item of resource.items) {
      if (!hasId(item?.id)) continue;
      records.set(item.id, records.has(item.id) ? null : item);
    }
  }
  return records;
}

/** Navigation presentation only. The destination and API still enforce access. */
export function createWebsiteTaskResolver({ domains, websites, applications, canManage = false, isOwner = false } = {}) {
  const domainIndex = index(domains);
  const websiteIndex = index(websites);
  const applicationIndex = index(applications);
  return function resolve(domainId) {
    const domain = domainIndex.get(domainId);
    const domainProblem = !canManage ? 'Bu hesabın site yönetimi yetkisi yok.'
      : !ready(domains) ? 'Alan adı listesi güncel değil. Listeyi yenileyin.'
        : !domain || !hasId(domain.serverId) ? 'Alan adı kimliği doğrulanamadı. Listeyi yenileyin.' : null;
    const candidate = domain && websiteIndex.get(domain.websiteId);
    const website = !domainProblem && candidate && sameServer(domain, candidate) ? candidate : null;
    const bindingProblem = domainProblem
      ?? (!ready(websites) ? 'Site bağlantısı güncel değil. Listeyi yenileyin.'
        : !website ? 'Alan adı ile site bağlantısı doğrulanamadı.' : null);
    const applicationCandidate = website && applicationIndex.get(website.applicationId);
    const application = !bindingProblem && applicationCandidate && sameServer(website, applicationCandidate) ? applicationCandidate : null;
    const applicationProblem = bindingProblem
      ?? (!ready(applications) ? 'Uygulama bilgisi güncel değil. Listeyi yenileyin.'
        : !application ? 'Bu siteye bağlı uygulama doğrulanamadı.' : null);
    function tool([key, label, icon], reason = domainProblem) {
      return { key, label, icon, href: reason ? null : siteHref(domain.id, key), reason };
    }
    const isDraftSite = !domainProblem && domain?.state === 'draft';
    const isErrorSite = !domainProblem && domain?.state === 'error';
    const isStagedSite = !domainProblem && domain?.state === 'staged';
    const filesReason = domainProblem ?? (isDraftSite ? 'İlk yayın tamamlandıktan sonra açılır.' : null);
    const tools = primaryTools.map((entry) => tool(
      entry,
      entry[0] === 'files'
        ? filesReason
        : ['databases', 'mail'].includes(entry[0])
          ? bindingProblem
          : domainProblem,
    ));
    const nextStepAction = domainProblem
      ? null
      : isDraftSite
        ? (isOwner
          ? { label: 'Kuruluma devam et', to: siteHref(domain.id, 'overview'), icon: 'arrow', note: null }
          : { label: 'Kurulum durumunu gör', to: siteHref(domain.id, 'overview'), icon: 'arrow', note: 'Yayın hazır değil; kurulum için yöneticinize bilgi verebilirsiniz.' })
        : isErrorSite
          ? { label: 'Kurulum nedenini gör', to: siteHref(domain.id, 'logs'), icon: 'alert', note: 'Site kurulumunda veya yayında hata oluştu; kayıtları inceleyin.' }
          : isStagedSite
            ? { label: 'Yayına al / İncele', to: siteHref(domain.id, 'domains'), icon: 'arrow', note: 'Site hazırlandı ancak henüz etkinleştirilmedi.' }
            : null;
    // Files stays visible even for an unbound/unsupported Website. The existing
    // SiteFilesPanel provides its verified setup/unsupported/error explanation.
    const secondaryTools = [
      tool(['hosting', 'Barındırma ve DNS', 'settings']),
      tool(['backup', 'Yedekleme', 'archive'], bindingProblem),
      tool(['analytics', 'İstatistikler', 'dashboard'], bindingProblem),
      tool(['cron', 'Zamanlanmış görevler', 'clock'], bindingProblem),
      tool(['access', 'Erişim hesapları', 'shield'], bindingProblem),
    ];
    if (application || !website || hasId(website.applicationId)) {
      const runtimeName = application?.type === 'node'
        ? 'Node.js'
        : (application?.type === 'php' || website?.runtimeType === 'php')
          ? 'PHP'
          : (application?.type === 'python' || website?.runtimeType === 'python')
            ? 'Python'
            : 'Uygulama';
      if (application?.type === 'php' || website?.runtimeType === 'php') {
        secondaryTools.push(tool(['php', 'PHP ayarları', 'code'], applicationProblem));
        tools.push(tool(['wordpress', 'WordPress', 'code'], applicationProblem));
      } else secondaryTools.push(tool(['node', runtimeName, 'code'], applicationProblem));
      if (application?.repositoryUrl) secondaryTools.push(tool(['deploy', 'Git / yayınlama', 'git'], applicationProblem));
    }
    return {
      domainReady: !domainProblem,
      siteState: domain?.state ?? null,
      canOpenSite: !domainProblem && domain?.state === 'active',
      nextStepAction,
      runtimeLabel: website
        ? (Object.hasOwn(runtimeLabels, website.runtimeType) ? runtimeLabels[website.runtimeType] : 'Tür bilgisi alınamadı')
        : (domain?.targetType === 'proxy' ? 'Yönlendirme / Proxy' : domain?.targetType === 'static' ? 'Statik site' : 'Alan adı kaydı'),
      applicationName: typeof application?.name === 'string' ? application.name : null,
      bindingProblem,
      tools,
      secondaryTools,
      createSubdomainHref: isOwner && !domainProblem ? `/websites/new?parent=${encodeURIComponent(domain.id)}` : null,
      manageAliasesHref: canManage && !domainProblem ? siteHref(domain.id, 'domains') : null,
      addAliasHref: canManage && !domainProblem ? siteHref(domain.id, 'domains') : null,
      removeHref: isOwner && canManage && !domainProblem && Boolean(website) ? siteHref(domain.id, 'settings') : null,
      removeWebsiteHref: isOwner && canManage && !domainProblem && Boolean(website) ? siteHref(domain.id, 'settings') : null,
    };
  };
}

// URL state, not a second list store. Unknown query parameters are preserved.
export function siteListFilterParams(current, name, value) {
  const next = new URLSearchParams(current);
  if (!['q', 'type', 'status', 'sort', 'page'].includes(name)) return next;
  if (value && value !== 'all') next.set(name, value); else next.delete(name);
  if (name === 'q') { next.delete('search'); next.delete('query'); }
  if (name === 'status') { next.delete('state'); }
  if (name !== 'page') next.delete('page');
  return next;
}
export function clearSiteListFilters(current) {
  const next = new URLSearchParams(current);
  for (const name of ['q', 'search', 'query', 'type', 'status', 'state', 'sort', 'page']) next.delete(name);
  return next;
}
