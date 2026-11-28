import { Link } from 'react-router';
import { useWorkspace } from './WorkspaceContext.jsx';
import { Badge, Button, CollectionNotice, EmptyState, Icon, LinkButton, PageHeading, Section } from './PanelKit.jsx';
import { certificateState, formatBytes, formatDate, siteHref } from './site-model.js';
import { knownCount } from './resource-model.js';
import { websiteCount } from './ui/ux-model.js';
import { readableItems, usagePercent } from './ui/console-model.js';
import { buildOwnerNextActions } from './next-actions-model.js';
import UsageHistory from './ui/UsageHistory.jsx';

export function UsageRing({ label, value, detail }) {
  const isError = value === 'error' || (typeof value === 'object' && value !== null && 'error' in value);
  const valid = !isError && Number.isFinite(value) && value >= 0 && value <= 100;
  const rounded = valid ? Math.round(value) : null;
  const isCritical = valid && value >= 90;
  const isHigh = valid && value >= 85;
  const ringState = isError ? 'is-error is-unknown' : !valid ? 'is-unknown' : isCritical ? 'is-critical is-high' : isHigh ? 'is-high' : '';
  const ariaState = isError
    ? `${label} kullanım verisinde hata`
    : !valid
    ? `${label} kullanım verisi bilinmiyor`
    : `%${rounded}${isCritical ? ' (Kritik doluluk)' : isHigh ? ' (Yüksek doluluk)' : ''}`;

  return <div className="ws-usage-metric">
    <div
      className={`ws-usage-ring ${ringState}`}
      style={{ '--usage': valid ? `${value}%` : '0%' }}
      role="progressbar"
      tabIndex={0}
      aria-label={`${label} kullanımı`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={rounded ?? undefined}
      aria-valuetext={ariaState}
    >
      <strong>{valid ? `%${rounded}` : '—'}</strong>
    </div>
    <span>{label}</span>
    <small>{detail}</small>
  </div>;
}
export function ServerSummary({ server }) {
  const inventory = server?.inventory ?? {};
  const memory = inventory.memory ?? {};
  const disk = inventory.filesystem ?? {};
  const cpuCount = inventory.cpu?.count;
  const cpuDetail = cpuCount != null ? `${cpuCount} çekirdek` : '—';
  const memoryUsage = usagePercent(memory.usedBytes, memory.totalBytes);
  const memoryDetail = Number.isFinite(memory.usedBytes) && Number.isFinite(memory.totalBytes)
    ? `${formatBytes(memory.usedBytes)} / ${formatBytes(memory.totalBytes)}`
    : '—';
  const diskUsage = usagePercent(disk.usedBytes, disk.totalBytes);
  const diskDetail = Number.isFinite(disk.usedBytes) && Number.isFinite(disk.totalBytes)
    ? `${formatBytes(disk.usedBytes)} / ${formatBytes(disk.totalBytes)}`
    : '—';
  const isServerError = server?.connectivity === 'error';
  const cpuValue = inventory.cpu?.usagePercent ?? (isServerError ? 'error' : null);
  const memoryValue = memoryUsage ?? (isServerError ? 'error' : null);
  const diskValue = diskUsage ?? (isServerError ? 'error' : null);

  return <article className="ws-mini-server"><header><div><h3>{server?.displayName ?? server?.name ?? server?.hostname ?? 'Sunucu'}</h3><small className="ws-muted">{inventory.operatingSystem?.prettyName ?? 'Sistem bilgisi bekleniyor'}</small></div><Badge state={server?.connectivity ?? 'unknown'} /></header>
    <div className="ws-server-metrics">
      <UsageRing label="CPU" value={cpuValue} detail={cpuDetail} />
      <UsageRing label="Bellek" value={memoryValue} detail={memoryDetail} />
      <UsageRing label="Disk" value={diskValue} detail={diskDetail} />
    </div><p className="ws-muted ws-server-timestamp">Son ölçüm · {formatDate(server?.lastSeenAt)}</p>
  </article>;
}
export default function DashboardPage() {
  const { domains, websites, applications, servers, certificates, jobs, refreshAll, isOwner, telemetryIntervalMs = 5000, setTelemetryIntervalMs } = useWorkspace();
  const certsReadable = ['ready', 'stale'].includes(certificates.status) && ['ready', 'stale'].includes(domains.status);
  const certItems = readableItems(certificates);
  const domainItems = readableItems(domains);
  const hasCerts = certsReadable && certItems.length > 0;
  const warnings = certsReadable ? domainItems.map((domain) => ({ domain, ssl: certificateState(domain, certItems) })).filter(({ ssl }) => ['warning', 'expired', 'error'].includes(ssl.state)) : [];
  const activeJobs = knownCount(jobs, (job) => ['queued', 'running'].includes(job.status));
  const failedJobs = knownCount(jobs, (job) => job.status === 'failed');
  const server = readableItems(servers)[0];
  const disk = server?.inventory?.filesystem;
  const diskUsage = usagePercent(disk?.usedBytes, disk?.totalBytes);
  const nextActions = isOwner ? buildOwnerNextActions({ domains, websites, certificates, servers, jobs }) : null;
  const metrics = [
    ['Web siteleri', websiteCount(websites) ?? knownCount(domains), 'Bağımsız çalışma alanı', 'globe', '/websites', 'Siteleri aç'],
    ['Uygulamalar', knownCount(applications), 'Kayıtlı yayın uygulaması', 'code', '/websites', 'Site yönetimi'],
    ['Aktif işlemler', activeJobs, 'Sıradaki ve çalışan işler', 'jobs', '/jobs', 'İşlemleri aç'],
    ['SSL uyarıları', certsReadable ? warnings.length : null, 'Süre veya sertifika hatası', 'shield', '/websites', 'Siteleri incele'],
  ];
  const quicklinks = [
    ['/websites/new', 'Site ekle', 'Yeni çalışma alanı', 'plus'],
    ['/databases', 'Veritabanları', 'phpMyAdmin ve erişim', 'database'],
    ['/mail', 'E-posta hesapları', 'Posta kutuları ve webmail', 'mail'],
    isOwner ? ['/servers', 'Sunucu', 'Servisler ve terminal', 'server'] : ['/websites', 'Sitelerim', 'Dosyalar ve uygulamalar', 'globe'],
  ];
  return <>
    <PageHeading title="Genel bakış" description="Sunucunuz, siteleriniz ve dikkat gerektiren işler." actions={<><Button className="ws-icon-btn" icon="refresh" aria-label="Yenile" title="Yenile" onClick={refreshAll} /><LinkButton to="/websites/new" variant="primary" icon="plus">Site ekle</LinkButton></>} />
    <CollectionNotice resource={websites} label="Web siteleri" />
    <CollectionNotice resource={applications} label="Uygulamalar" />
    <section className="ws-metrics ws-console-metrics" aria-label="Yönetim özeti">{metrics.map(([label, value, detail, icon, to, linkLabel]) => <article className="ws-metric" key={label}>
      <div className="ws-metric-label"><span>{label}</span><Icon name={icon} /></div><strong>{value ?? '—'}</strong><small>{detail}</small><br /><Link to={to} aria-label={`${label}: ${linkLabel}`}>{linkLabel}<Icon name="arrow" size={14} /></Link>
    </article>)}</section>
    {diskUsage !== null && diskUsage >= 90 ? (
      <div className="ws-notice ws-notice-error" role="alert" aria-live="assertive"><Icon name="alert" /><div><strong>Kritik disk doluluğu · %{Math.round(diskUsage)}</strong><p>Disk alanı kritik seviyede (%90 üzeri). Yeni dağıtımlar ve servisler etkilenebilir.</p></div>{isOwner && <LinkButton to="/servers">Sunucuyu incele</LinkButton>}</div>
    ) : diskUsage !== null && diskUsage >= 85 ? (
      <div className="ws-notice ws-notice-warn" role="alert" aria-live="polite"><Icon name="alert" /><div><strong>Disk alanı azalıyor · %{Math.round(diskUsage)}</strong><p>Yeni dağıtımlar ve yedekler için kullanılabilir alanı kontrol edin.</p></div>{isOwner && <LinkButton to="/servers">Sunucuyu incele</LinkButton>}</div>
    ) : null}
    {nextActions && nextActions.items.length > 0 && (
      <Section title="Öncelikli sonraki adımlar" description="Sunucu sağlığı, işlemler ve site uyarılarına göre önerilen eylemler">
        <div className="ws-section-body" data-next-actions="dashboard">
          <div className="ws-alert-list" aria-label="Genel bakış sonraki adımları">
            {nextActions.items.map((item) => (
              <div className="ws-alert-item" key={item.id}>
                <Icon name={item.severity === 'danger' || item.severity === 'warning' ? 'alert' : 'globe'} />
                <div>
                  <strong>{item.title}</strong>
                  <p>{item.detail}</p>
                </div>
                <LinkButton to={item.to} variant={item.severity === 'danger' ? 'primary' : 'secondary'}>{item.cta}</LinkButton>
              </div>
            ))}
          </div>
        </div>
      </Section>
    )}
    <div className="ws-console-grid">
      <Section title="Performans" description="Canlı sunucu kaynak kullanımı" actions={<div className="ws-actions" style={{ display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}><Badge state={telemetryIntervalMs > 0 ? 'active' : 'draft'}>{telemetryIntervalMs > 0 ? 'Canlı' : 'Duraklatıldı'}</Badge><select aria-label="Yenileme aralığı" style={{ width: 'auto', minWidth: '88px', height: '34px', minHeight: '34px', padding: '0 26px 0 10px' }} value={telemetryIntervalMs} onChange={(event) => setTelemetryIntervalMs?.(Number(event.target.value))}><option value={3000}>3 sn</option><option value={5000}>5 sn</option><option value={15000}>15 sn</option><option value={0}>Duraklat</option></select><Button className="ws-icon-btn" icon="refresh" aria-label="Şimdi ölç" title="Şimdi ölç" onClick={() => servers.refresh?.()} /></div>}>
        <CollectionNotice resource={servers} label="Sunucu" />
        <UsageHistory key={server?.id ?? 'unavailable'} server={['ready', 'stale'].includes(servers.status) ? server : null} />
      </Section>
      <Section title="Sunucu kaynakları" actions={isOwner && <Link to="/servers">Ayrıntılar</Link>}>
        {server ? <ServerSummary server={server} /> : <EmptyState title="Sunucu bilgisi yok" detail="Yerel envanter doğrulandığında kaynak kullanımı burada görünür." icon="server" />}
      </Section>
    </div>
    <div className="ws-console-bottom">
      <Section title="Hızlı işlemler"><div className="ws-console-quicklinks">{quicklinks.map(([to, label, detail, icon]) => <Link className="ws-console-quicklink" key={to} to={to}><Icon name={icon} size={22} /><span>{label}<small>{detail}</small></span></Link>)}</div></Section>
      <Section title="İşlem merkezi" actions={<Link to="/jobs">Geçmişi aç</Link>}>
        <CollectionNotice resource={jobs} label="İşlemler" />
        <div className="ws-section-body"><div className="ws-job-summary"><Badge state={activeJobs === null ? 'unknown' : activeJobs > 0 ? 'running' : 'succeeded'}>{activeJobs ?? '—'} devam eden</Badge><Badge state={failedJobs === null ? 'unknown' : failedJobs > 0 ? 'failed' : 'succeeded'}>{failedJobs ?? '—'} başarısız</Badge></div>
          <p className="ws-muted">Dağıtım, SSL ve servis işlemlerinin durumunu takip edin.</p><div className="ws-actions"><LinkButton to="/jobs">İşlemleri takip et</LinkButton>{failedJobs > 0 && <LinkButton to="/jobs?status=failed">Hataları incele</LinkButton>}</div>
        </div>
      </Section>
    </div>
    <Section title="Sertifika kontrolleri" actions={<Link to="/websites">Web siteleri</Link>}>
      <CollectionNotice resource={domains} label="Alan adları" /><CollectionNotice resource={certificates} label="Sertifikalar" />
      {warnings.length ? <div className="ws-alert-list" aria-label="SSL sertifika uyarıları">{warnings.slice(0, 5).map(({ domain, ssl }) => <div className="ws-alert-item" key={domain.id}><Icon name="shield" /><div><strong>{domain.primaryDomain}</strong><p>{ssl.label}</p></div><Link to={siteHref(domain.id, 'ssl')}>SSL’i incele</Link></div>)}</div> : hasCerts ? <div className="ws-section-body ws-health-clear"><Icon name="check" /><span>Sertifika kayıtlarında uyarı yok.</span></div> : certsReadable && <div className="ws-section-body"><p className="ws-muted">Sertifika kaydı henüz bulunmuyor.</p></div>}
    </Section>
  </>;
}
