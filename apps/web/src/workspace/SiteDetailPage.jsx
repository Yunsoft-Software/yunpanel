import { Fragment, useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { useWorkspace } from './WorkspaceContext.jsx';
import { Badge, Button, CollectionNotice, EmptyState, ErrorNotice, Icon, KeyValues, LinkButton, PageHeading, Section } from './PanelKit.jsx';
import { SITE_TABS, certificateState, consumptionSummary, siteQuickLinks, externalSiteUrl, matchingApplications, normalizeSiteTab, parentTrail, safeReturnHref, selectedApplication, siteHref, siteJobs, formatDate, domainTargetLabel } from './site-model.js';
import { ApplicationOperations, SslOperations } from './SiteOperations.jsx';
import DomainOperations from './DomainOperations.jsx';
import DomainHostingPanel from './DomainHostingPanel.jsx';
import DnsPanel from './DnsPanel.jsx';
import EnvironmentPanel from './EnvironmentPanel.jsx';
import JobsTable from './JobsTable.jsx';
import TerminalPanel from './LazyTerminalPanel.jsx';
import SiteFilesPanel from './SiteFilesPanel.jsx';
import LogsPanel from './LogsPanel.jsx';
import SiteResourcesPanel from './SiteResourcesPanel.jsx';
import SiteCronPanel from './SiteCronPanel.jsx';
import SitePhpToolsPanel from './SitePhpToolsPanel.jsx';
import SitePhpSettingsPanel from './SitePhpSettingsPanel.jsx';
import SiteBackupPanel from './SiteBackupPanel.jsx';
import SiteAnalyticsPanel from './SiteAnalyticsPanel.jsx';
import SiteAccessPanel from './SiteAccessPanel.jsx';
import WebsiteSuspensionPanel from './WebsiteSuspensionPanel.jsx';
import WebsiteRemovalPanel from './WebsiteRemovalPanel.jsx';
import ProvisioningRecoveryPanel from './ProvisioningRecoveryPanel.jsx';
import SiteCopyDialog, { siteCopyRequest } from './StaticSiteCopyDialog.jsx';
import SiteNavigation from './ui/SiteNavigation.jsx';
import { getWebsiteConsumption, panelRequest } from '../api.js';
import './ui/site-overview.css';

function LegacyWebsiteRepair({ domain, canManage, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function repair() {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      let preview = await panelRequest('/websites/migration/preview');
      let item = preview.items.find((candidate) => candidate.domainId === domain.id);
      if (!item || item.status !== 'ready') {
        throw new Error(item?.status === 'ambiguous'
          ? 'Bu alan adı için birden fazla uygulama eşleşiyor; önce hedef uygulamayı seçin.'
          : 'Bu alan adı için aynı port ve sunucuda eşleşen bir uygulama bulunamadı.');
      }
      if (item.action === 'create_website_then_bind') {
        await panelRequest('/websites/migration/create-website', { method: 'POST', body: {
          domainId: domain.id, applicationId: item.applicationId, previewDigest: preview.digest,
          confirmation: `create-website:${domain.id}:${item.applicationId}:${preview.digest}`,
        } });
        preview = await panelRequest('/websites/migration/preview');
        item = preview.items.find((candidate) => candidate.domainId === domain.id);
      }
      if (!item || item.status !== 'ready' || item.action !== 'bind_existing_website' || !item.websiteId) {
        throw new Error('Site kaydı oluşturuldu ancak güvenli bağlama planı üretilemedi; sayfayı yenileyip tekrar deneyin.');
      }
      await panelRequest('/websites/migration/bind', { method: 'POST', body: {
        domainId: domain.id, websiteId: item.websiteId, previewDigest: preview.digest,
        confirmation: `bind:${domain.id}:${item.websiteId}:${preview.digest}`,
      } });
      onChanged();
    } catch (failure) { if (failure.name !== 'AbortError') setError(failure.message); }
    finally { setBusy(false); }
  }
  return <Section title="Site bağlantısı gerekli"><div className="ws-section-body"><ErrorNotice error={error} /><p className="ws-muted">Dosya ve terminal erişimini açmak için bu eski alan adı kaydını yerel uygulamasıyla bağlayın.</p>{canManage && <Button variant="primary" disabled={busy} onClick={repair}>{busy ? 'Site bağlantısı hazırlanıyor…' : 'Site kaydını oluştur ve bağla'}</Button>}</div></Section>;
}
function SummaryItem({ label, value, detail, state, link, metric }) {
  return <div className="ws-site-summary-item" data-site-summary={metric}>
    <dt>{label}</dt>
    <dd>
      <span className="ws-site-summary-value">{state ? <Badge state={state}>{value}</Badge> : value}</span>
      {detail && <small>{detail}</small>}
      {link && <Link className="ws-site-summary-link" to={link.to}>{link.label}</Link>}
    </dd>
  </div>;
}
function useWebsiteConsumption(websiteId, enabled) {
  const [result, setResult] = useState({ status: 'idle', data: null });
  useEffect(() => {
    if (!enabled || !websiteId) { setResult({ status: 'idle', data: null }); return undefined; }
    const controller = new AbortController();
    setResult({ status: 'loading', data: null });
    getWebsiteConsumption(websiteId, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setResult({ status: 'ready', data }); })
      .catch((failure) => { if (failure?.name !== 'AbortError' && !controller.signal.aborted) setResult({ status: 'error', data: null }); });
    return () => controller.abort();
  }, [websiteId, enabled]);
  return result;
}
function SiteStatusSummary({ domain, website, ssl, runtime, runtimeTool, application, measure, tool }) {
  const consumption = useWebsiteConsumption(website?.id, measure);
  const metrics = consumption.data?.metrics ?? {};
  const loading = consumption.status === 'loading';
  const disk = consumptionSummary(metrics.diskSpaceMb, { loading });
  const traffic = consumptionSummary(metrics.trafficMb, { loading });
  const sslValue = Number.isFinite(ssl.days) && ssl.days > 0 ? `${ssl.days} gün kaldı` : ssl.label;
  return <section className="ws-section ws-site-summary" aria-labelledby="site-summary-title" data-site-status-summary="true">
    <header className="ws-section-heading"><div><h2 id="site-summary-title">Site durumu</h2></div></header>
    <dl className="ws-site-summary-grid">
      <SummaryItem metric="publish" label="Yayın durumu" value={<Badge state={domain.state} />} detail={`Son yayın: ${formatDate(domain.lastAppliedAt)}`} />
      <SummaryItem metric="ssl" label="SSL sertifikası" value={sslValue} state={ssl.badgeState}
        detail={ssl.expiryLabel ? `Bitiş: ${ssl.expiryLabel}` : null} link={tool('ssl')} />
      <SummaryItem metric="runtime" label="Çalışma ortamı" value={runtime} detail={application?.name ?? null} link={tool(runtimeTool)} />
      {measure && <SummaryItem metric="disk" label="Disk kullanımı" value={disk.value} detail={disk.detail} link={tool('resources')} />}
      {measure && <SummaryItem metric="traffic" label="Aylık trafik" value={traffic.value} detail={traffic.detail} />}
    </dl>
  </section>;
}
export default function SiteDetailPage() {
  const { websiteId, tab = 'overview' } = useParams();
  const normalizedTab = tab === 'statistics' ? 'analytics' : tab;
  return <SiteWorkspace key={websiteId} websiteId={websiteId} tab={normalizeSiteTab(normalizedTab)} />;
}
function SiteWorkspace({ websiteId, tab }) {
  const navigate = useNavigate();
  const { domains, websites, applications, certificates, servers, jobs, refreshAll, canManage, isOwner, isSiteManager, isReseller } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const domain = domains.items.find((item) => item.id === websiteId)
    ?? domains.items.find((item) => item.websiteId === websiteId && !item.parentDomainId)
    ?? domains.items.find((item) => item.websiteId === websiteId)
    ?? domains.items.find((item) => item.primaryDomain?.toLowerCase() === websiteId?.toLowerCase());

  useEffect(() => {
    if (domain && domain.id !== websiteId && typeof window !== 'undefined' && window.history?.replaceState) {
      const canonicalTab = tab === 'overview' ? '' : `/${tab}`;
      const search = location.search || '';
      navigate(`/websites/${encodeURIComponent(domain.id)}${canonicalTab}${search}`, { replace: true });
    }
  }, [domain, websiteId, tab, location.search, navigate]);

  if (!domain) return <><PageHeading title="Web sitesi" /><CollectionNotice resource={domains} label="Alan adı" />{domains.status === 'ready' && <EmptyState title="Web sitesi bulunamadı" detail="Kayıt kaldırılmış olabilir veya bağlantı yanlış bir kimliğe işaret ediyor." icon="globe" action={<LinkButton to="/websites">Web sitelerine dön</LinkButton>} />}</>;
  const website = websites.items.find((item) => item.id === domain.websiteId);
  // Legacy proxy matching is never used to assign a different site's runtime to a site manager.
  const matches = isOwner ? matchingApplications(domain, applications.items) : [];
  const application = applications.items.find((item) => item.id === website?.applicationId)
    ?? (isOwner ? selectedApplication(domain, applications.items, params.get('application')) : null);
  const managedTerminalWebsite = website && ['static', 'node', 'php'].includes(website.runtimeType);
  const legacyManagedTarget = isOwner && !domain.websiteId && Boolean(application);
  const tabs = SITE_TABS.filter(([key]) => {
    if (key === 'node') return application?.type !== 'php' && (Boolean(application) || website?.runtimeType === 'docker');
    if (key === 'deploy') return Boolean(application?.repositoryUrl) || website?.runtimeType === 'docker';
    if (key === 'files') return canManage;
    if (key === 'cron') return canManage;
    if (key === 'backup') return canManage && Boolean(website);
    if (key === 'analytics') return canManage && Boolean(website);
    if (key === 'terminal') return canManage && (managedTerminalWebsite || legacyManagedTarget);
    if (['php', 'wordpress'].includes(key)) return canManage && (website?.runtimeType === 'php' || application?.type === 'php');
    if (key === 'access') return canManage && (Boolean(website) || tab === 'access');
    if (key === 'resources') return Boolean(website);
    if (['databases', 'mail'].includes(key)) return canManage && Boolean(website);
    return true;
  }).map(([key, label]) => [key, key === 'node' && application?.type === 'node' ? 'Node.js' : key === 'node' && (application?.type === 'php' || website?.runtimeType === 'php') ? 'PHP / WordPress' : key === 'node' && application?.type === 'python' ? 'Python' : key === 'node' && (application?.type === 'docker' || website?.runtimeType === 'docker') ? 'Docker' : label]);
  if (tab === 'node' && (website?.runtimeType === 'php' || application?.type === 'php')) return <Navigate replace to={`${siteHref(domain.id, 'php')}${location.search}`} />;
  if (!tabs.some(([key]) => key === tab)) return <><PageHeading title={domain.primaryDomain} /><EmptyState title="Bu hedefte bu araç kullanılamaz" detail="Yalnız bu sitenin çalışma türüyle desteklenen yönetim araçları gösterilir." action={<LinkButton to={siteHref(domain.id)}>Siteye dön</LinkButton>} /></>;
  const ssl = certificateState(domain, certificates.status === 'ready' ? certificates.items : null);
  const server = servers.items.find((item) => item.id === domain.serverId);
  const url = domain.state === 'active' ? externalSiteUrl(domain) : null;
  const copySite = isOwner && canManage && server?.executionMode === 'local'
    && website?.serverId === server.id && ['static', 'php'].includes(website.runtimeType)
    && application?.type === website.runtimeType && application.serverId === server.id && website.applicationId === application.id;
  const scopedJobs = siteJobs(domain, application, jobs.items);
  const queryParts = [];
  if (application && params.get('application')) queryParts.push(`application=${encodeURIComponent(application.id)}`);
  if (params.get('returnTo')) queryParts.push(`returnTo=${encodeURIComponent(params.get('returnTo'))}`);
  const copyRequest = copySite ? siteCopyRequest(params, website) : null;
  if (copyRequest) queryParts.push(`${copyRequest.param}=${encodeURIComponent(copyRequest.value)}`);
  const query = queryParts.length ? `?${queryParts.join('&')}` : '';
  const returnTo = safeReturnHref(params.get('returnTo') ?? params.get('from'), '/websites');
  const runtimeType = website?.runtimeType ?? application?.type;
  const isCustomRuntime = ['python', 'docker'].includes(runtimeType);
  const runtimeLabel = runtimeType === 'node' ? `Node.js ${application?.runtime?.nodeMajor ?? ''}` : ({ php: 'PHP-FPM', python: 'Python', static: 'Statik site', docker: 'Docker / Proxy' }[runtimeType] ?? 'Yerel proxy');
  const phpVersion = website?.phpConfig?.phpVersion;
  const runtimeSummary = runtimeType === 'php' && phpVersion ? `PHP ${phpVersion}` : runtimeLabel;
  const quickLinks = siteQuickLinks(tabs);
  return <>
    <nav className="ws-breadcrumb" aria-label="Site konumu"><Link to={returnTo}>{isReseller ? 'Sitelerim' : 'Web Siteleri'}</Link>{parentTrail(domain, domains.items).map((parent) => <Fragment key={parent.id}><span aria-hidden="true">/</span><Link to={siteHref(parent.id)}>{parent.primaryDomain}</Link></Fragment>)}<span aria-hidden="true">/</span><span>{domain.primaryDomain}</span></nav>
    <PageHeading title={domain.primaryDomain} description={`${domain.parentDomainId ? 'Alt alan adı' : 'Web sitesi'} · ${server?.displayName ?? server?.name ?? server?.hostname ?? 'Sunucu bilgisi bekleniyor'}`} actions={<>{url && <a href={url} target="_blank" rel="noopener noreferrer" className="ws-button ws-icon-btn" aria-label="Siteyi aç" title="Siteyi yeni sekmede aç"><Icon name="external" size={15} /></a>}{copySite && <SiteCopyDialog key={`${website.id}:${application.id}:${website.runtimeType}`} website={website} />}{isOwner && <LinkButton to={`/websites/new?parent=${encodeURIComponent(domain.id)}`} icon="plus" aria-label="Alt alan adı ekle">Alt alan adı</LinkButton>}<Button className="ws-icon-btn" onClick={refreshAll} icon="refresh" aria-label="Yenile" title="Yenile" /></>} />
    <div className="ws-site-meta"><Badge state={domain.state} /><span className="ws-site-ssl-badge" title={ssl.title} data-ssl-tone={ssl.tone}><Badge state={ssl.badgeState}>{ssl.badgeLabel}</Badge></span><span>{runtimeLabel}</span></div>
    <SiteNavigation tabs={tabs} activeTab={tab} domainId={domain.id} query={query} />
    <CollectionNotice resource={domains} label="Alan adı verisi" />
    <CollectionNotice resource={websites} label="Site kaydı" />
    {['node', 'deploy', 'overview', 'resources', 'databases'].includes(tab) && <CollectionNotice resource={applications} label="Uygulama verisi" />}
    {['node', 'deploy'].includes(tab) && !website?.applicationId && matches.length > 0 && <div className="ws-notice"><div><strong>Uygulama bağlantısını kontrol edin</strong><p>İşlemler aşağıda seçilen uygulamayı etkiler. Bu eski kaydın kalıcı site bağlantısı henüz kurulmamıştır.</p></div><label>Uygulama<select value={application?.id ?? ''} onChange={(event) => { setParams((current) => { const next = new URLSearchParams(current); if (event.target.value) next.set('application', event.target.value); else next.delete('application'); return next; }); }}><option value="">{matches.length > 1 ? 'Uygulamayı seçin' : 'Tek hedef eşleşmesi'}</option>{matches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div>}
    {tab === 'overview' && <>
      {domain.state === 'draft' && (
        <div className="ws-notice ws-notice-warn" role="status" data-site-state-notice="draft">
          <div>
            <strong>Site henüz yayında değil (Taslak)</strong>
            <p>{isOwner ? 'İlk yayın tamamlandıktan sonra site adresi ve Dosya Yöneticisi aktif olur. Alan adları ekranından yayına alabilir veya kuruluma devam edebilirsiniz.' : 'Yayın hazır değil; kurulum için yöneticinize bilgi verebilirsiniz.'}</p>
          </div>
          {isOwner && <LinkButton variant="primary" to={siteHref(domain.id, 'domains')} icon="arrow">Kuruluma devam et</LinkButton>}
        </div>
      )}
      {domain.state === 'error' && (
        <div className="ws-notice ws-notice-error" role="alert" data-site-state-notice="error">
          <div>
            <strong>Site kurulumu veya yayını başarısız oldu</strong>
            <p>Hatanın ayrıntısını görmek için site günlüklerini ve son işlem kayıtlarını inceleyin.</p>
          </div>
          <LinkButton variant="primary" to={siteHref(domain.id, 'logs')} icon="alert">Kurulum nedenini gör</LinkButton>
        </div>
      )}
      {domain.state === 'staged' && (
        <div className="ws-notice ws-notice-warn" role="status" data-site-state-notice="staged">
          <div>
            <strong>Site hazırlandı, yayına alınmayı bekliyor</strong>
            <p>Yapılandırma hazırlandı ancak henüz canlı yayına geçirilmedi.</p>
          </div>
          <LinkButton variant="primary" to={siteHref(domain.id, 'domains')} icon="arrow">Yayına al / İncele</LinkButton>
        </div>
      )}
      <SiteStatusSummary domain={domain} website={website} ssl={ssl} runtime={runtimeSummary} application={application}
        runtimeTool={runtimeType === 'php' ? 'php' : 'node'} measure={tabs.some(([key]) => key === 'resources')} tool={(key) => {
          const match = tabs.find(([tabKey]) => tabKey === key);
          return match ? { to: `${siteHref(domain.id, key)}${query}`, label: match[1] } : null;
        }} />
      {quickLinks.length > 0 && <Section title="Hızlı erişim" className="ws-site-quick-section">
        <div className="ws-site-quick-links" data-site-quick-links={quickLinks.length}>
          {quickLinks.map(([key, label, icon]) => <Link className="ws-site-quick-link" key={key} to={`${siteHref(domain.id, key)}${query}`}>
            <Icon name={icon} size={16} /><span>{label}</span>
          </Link>)}
        </div>
      </Section>}
      <div className="ws-equal-columns" style={{ marginBottom: '16px' }}>
        <Section title="Yayın bilgileri" actions={<Link to={siteHref(domain.id, 'hosting')}>Barındırma ayarları</Link>}>
          <KeyValues items={[
            ['Alan adı', domain.primaryDomain],
            ['Uygulama türü', runtimeLabel],
            ['Aliaslar', domain.aliases?.join(', ') || 'Yok'],
            ['Son yayın', formatDate(domain.lastAppliedAt)],
          ]} />
        </Section>
        <Section title="Yayın ve uygulama ayrıntıları" actions={application ? <Link to={siteHref(domain.id, 'node')}>Uygulama yönetimi</Link> : <Link to={siteHref(domain.id, 'ssl')}>SSL/TLS sertifikaları</Link>}>
          <KeyValues items={[
            ['Yayın hedefi', domainTargetLabel(domain)],
            ['Uygulama', application?.name ?? (matches.length > 1 ? 'Uygulama bölümünden hedef seçin' : 'Bağlı uygulama yok')],
            ['Sistem kullanıcısı', website?.unixUser ?? '—'],
            ['SSL durumu', ssl.label],
          ]} />
        </Section>
      </div>
      {website && isOwner && <ProvisioningRecoveryPanel websiteId={website.id} canManage={canManage} onChanged={refreshAll} />}
      <Section title="Bu siteye ait son işlemler" actions={<Link to={siteHref(domain.id, 'logs')}>Tümünü gör</Link>}><CollectionNotice resource={jobs} label="İşlemler" />{['ready', 'stale'].includes(jobs.status) && <JobsTable jobs={scopedJobs} limit={5} />}</Section>
    </>}
    {tab === 'hosting' && <DomainHostingPanel domain={domain} />}
    {['resources', 'databases', 'mail'].includes(tab) && <SiteResourcesPanel domain={domain} website={website} application={application} server={server} activeTab={tab} />}
    {tab === 'php' && <SitePhpSettingsPanel domainId={domain.id} />}
    {tab === 'wordpress' && <SitePhpToolsPanel domainId={domain.id} />}
    {tab === 'access' && <SiteAccessPanel domain={domain} website={website} server={server} isOwner={isOwner} canManage={canManage} onChanged={refreshAll} />}
    {['node', 'deploy'].includes(tab) && <><ApplicationOperations domain={domain} application={application} website={website} deployOnly={tab === 'deploy'} disabled={domains.status !== 'ready'} />{application && tab === 'node' && ['node', 'python'].includes(application.type) && <EnvironmentPanel key={application.id} application={application} />}</>}
    {tab === 'cron' && <SiteCronPanel domainId={domain.id} />}
    {tab === 'backup' && <SiteBackupPanel domainId={domain.id} />}
    {tab === 'analytics' && <SiteAnalyticsPanel domainId={domain.id} />}
    {tab === 'domains' && <DomainOperations domain={domain} />}
    {tab === 'dns' && <DnsPanel key={domain.id} domain={domain} domains={domains.items} canManage={canManage} />}
    {tab === 'ssl' && <><CollectionNotice resource={certificates} label="Sertifikalar" /><SslOperations key={domain.id} domain={domain} /></>}
    {tab === 'logs' && <><LogsPanel application={application} domain={domain} server={server} /><Section title="Site işlem kayıtları"><CollectionNotice resource={jobs} label="İşlem kayıtları" />{['ready', 'stale'].includes(jobs.status) && <JobsTable jobs={scopedJobs} limit={50} />}</Section>{website?.id && !isSiteManager && <Section title="Site denetim kayıtları" description="Bu web sitesiyle ilişkili yapılandırma ve güvenlik denetim kayıtları." actions={<Link to={`/audit?resourceType=website&resourceId=${encodeURIComponent(website.id)}`}>Tümünü gör</Link>}><div className="ws-section-body"><LinkButton to={`/audit?resourceType=website&resourceId=${encodeURIComponent(website.id)}`} icon="shield">Site denetim geçmişini aç</LinkButton></div></Section>}</>}
    {tab === 'terminal' && (domain.websiteId ? <TerminalPanel title="Site terminali" description={`${domain.primaryDomain} · Bu siteye ait kullanıcıyla terminal oturumu.`} target={{ scope: 'site', websiteId: domain.websiteId }} /> : <LegacyWebsiteRepair domain={domain} canManage={isOwner && canManage} onChanged={refreshAll} />)}
    {tab === 'files' && <SiteFilesPanel domainId={domain.id} legacyRepair={legacyManagedTarget ? <LegacyWebsiteRepair domain={domain} canManage={isOwner && canManage} onChanged={refreshAll} /> : null} />}
    {tab === 'settings' && <>
      {website && <WebsiteSuspensionPanel domainId={domain.id} onChanged={refreshAll} />}
      <Section title="Barındırma bilgileri"><KeyValues items={[
        ['Alan adı', domain.primaryDomain],
        ['Üst alan adı', domains.items.find((item) => item.id === domain.parentDomainId)?.primaryDomain ?? 'Bağımsız kayıt'],
        ['Sunucu', server?.displayName ?? server?.hostname], ['Uygulama türü', runtimeLabel],
        ['Oluşturulma', formatDate(domain.createdAt)], ['Güncelleme', formatDate(domain.updatedAt)],
      ]} /></Section>
      {website && isOwner && <WebsiteRemovalPanel domainId={domain.id} onChanged={refreshAll} />}
      <details className="ws-section ws-disclosure"><summary>Teknik kayıt kimlikleri</summary><KeyValues items={[
        ['Alan adı kimliği', domain.id], ['Site kimliği', website?.id ?? 'Bağlı değil'], ['Hedef türü', domain.targetType],
      ]} />{isOwner && <div className="ws-section-body"><Link to="/domains">Gelişmiş alan adı araçları</Link></div>}</details>
    </>}
  </>;
}
