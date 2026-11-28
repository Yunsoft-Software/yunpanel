import { useId, useState } from 'react';
import { Link } from 'react-router';
import { Badge, Button, Icon, LinkButton } from './PanelKit.jsx';
import { certificateState, externalSiteUrl, siteHref } from './site-model.js';

function TaskLink({ tool, domainName, id }) {
  return <div className="ws-website-task" title={tool.reason ?? undefined}>
    {tool.href
      ? <LinkButton to={tool.href} icon={tool.icon} aria-label={`${domainName} · ${tool.label}`}>{tool.label}</LinkButton>
      : <Button disabled icon={tool.icon} aria-label={`${domainName} · ${tool.label}`} aria-describedby={`${id}-${tool.key}`}>{tool.label}</Button>}
    {tool.reason && <small id={`${id}-${tool.key}`}>{tool.reason}</small>}
  </div>;
}

const quickToolKeys = ['files', 'databases', 'ssl', 'dns', 'wordpress'];
const expiryFormat = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });

/** List badge wording only; certificateState() stays the source of the SSL state. */
export function sslBadge(ssl) {
  const expiry = Date.parse(ssl?.certificate?.validTo);
  const title = Number.isFinite(expiry) ? `Sertifika bitiş tarihi: ${expiryFormat.format(expiry)}` : undefined;
  if (!['active', 'warning'].includes(ssl?.state) || !Number.isFinite(ssl.days)) return { state: ssl?.state ?? 'unknown', label: ssl?.label, title };
  return { state: ssl.days < 7 ? 'error' : ssl.days < 30 ? 'warning' : 'active', label: `SSL · ${ssl.days} gün`, title };
}

export default function WebsiteTaskCard({ row, tasks, certificates, filtering, onToggle }) {
  const id = useId();
  const [toolsOpen, setToolsOpen] = useState(false);
  const { domain, depth, childCount, expanded, warning, contextOnly } = row;
  const ssl = sslBadge(certificateState(domain, tasks.domainReady && certificates?.status === 'ready' ? certificates.items : null));
  const url = tasks.domainReady && domain.state === 'active' ? externalSiteUrl(domain) : null;
  const isSubdomain = Boolean(domain.parentDomainId);
  const isSuspended = domain.state === 'suspended' || domain.status === 'suspended';
  const nextStep = !isSuspended ? tasks.nextStepAction ?? null : null;
  const cardClasses = [
    'ws-website-task-card',
    'yp-spotlight-card',
    !isSubdomain && childCount > 0 ? 'yp-domain-tree-card' : '',
    isSubdomain ? 'yp-subdomain-task-card' : '',
    toolsOpen ? 'ws-website-task-card-open' : '',
  ].filter(Boolean).join(' ');
  return <article className={cardClasses} aria-labelledby={`${id}-title`} style={{ '--ws-card-depth': Math.min(depth, 3) }}>
    <header className="ws-website-task-header">
      <div className="ws-website-task-title">
        <h3 id={`${id}-title`}>
          <Link to={siteHref(domain.id)}>{domain.primaryDomain}</Link>
        </h3>
        <p>{isSubdomain ? 'Alt alan adı' : 'Ana alan adı'} · {tasks.runtimeLabel}{!isSubdomain && childCount > 0 ? ` · ${childCount} alt alan adı` : ''}</p>
        {contextOnly && <small>Filtrelenen alt alan adının üst kaydı</small>}
      </div>
      <div className="ws-website-task-status" aria-label="Kayıt ve sertifika durumu">
        <Badge state={tasks.domainReady ? domain.state : 'unknown'} />
        <span className="ws-website-task-ssl" title={ssl.title}><Badge state={ssl.state}>{ssl.label}</Badge>{ssl.title && <span className="ws-sr-only">{ssl.title}</span>}</span>
        {isSuspended && <LinkButton to={`${siteHref(domain.id, 'settings')}?quickResume=1`} variant="primary" icon="check" aria-label={`${domain.primaryDomain} yayınını etkinleştir`}>Yayını etkinleştir</LinkButton>}
        {nextStep && <LinkButton to={nextStep.to} variant="primary" icon={nextStep.icon} aria-label={`${domain.primaryDomain} · ${nextStep.label}`}>{nextStep.label}</LinkButton>}
        {url && <a href={url} target="_blank" rel="noopener noreferrer" className="ws-button ws-icon-btn" aria-label={`${domain.primaryDomain} sitesini yeni sekmede aç`} title="Siteyi yeni sekmede aç"><Icon name="external" size={15} /></a>}
        <LinkButton to={siteHref(domain.id)} icon="arrow" aria-label={`${domain.primaryDomain} site genel bakışını aç`}>Yönet</LinkButton>
        <Button className="ws-website-task-toggle ws-accordion-toggle ws-accordion-icon-btn" aria-expanded={toolsOpen} aria-controls={`${id}-tools`} aria-label={`${domain.primaryDomain} · ${toolsOpen ? 'Araçları daralt' : 'Tüm araçları göster'}`} title={toolsOpen ? 'Araçları daralt' : 'Tüm araçları göster'} onClick={() => setToolsOpen(!toolsOpen)}><span className="ws-accordion-chevron" aria-hidden="true"><Icon name="chevron" size={17} /></span></Button>
        {!isSubdomain && childCount > 0 && (
          <div className="ws-subdomain-accordion-group">
            <span className="ws-subdomain-count-pill" aria-hidden="true">{childCount} alt alan</span>
            <Button className="ws-accordion-toggle ws-accordion-icon-btn ws-website-subdomains-toggle" disabled={filtering} aria-expanded={expanded} aria-label={`${domain.primaryDomain} · ${childCount} alt alan adını ${expanded ? 'daralt' : 'göster'}`} title={`${childCount} alt alan adını ${expanded ? 'daralt' : 'göster'}`} onClick={() => onToggle(domain.id)}><span className="ws-accordion-chevron" aria-hidden="true"><Icon name="chevron" size={17} /></span></Button>
          </div>
        )}
      </div>
    </header>
    {warning && <p className="ws-website-task-warning"><Icon name="alert" />Üst alan adı bağlantısını kontrol edin.</p>}
    {nextStep?.note && <p className="ws-website-task-warning" role="status"><Icon name="alert" />{nextStep.note}</p>}
    <div id={`${id}-tools`} className="yp-plesk-drawer" hidden={!toolsOpen}>
      <nav className="ws-website-task-quick" aria-label={`${domain.primaryDomain} hızlı araçlar`}>
        <div className="ws-website-task-quick-primary">
          {tasks.tools.filter((tool) => quickToolKeys.includes(tool.key)).map((tool) => <TaskLink key={tool.key} tool={tool} domainName={domain.primaryDomain} id={id} />)}
        </div>
        {!isSubdomain && tasks.createSubdomainHref && <div className="ws-actions"><LinkButton to={tasks.createSubdomainHref} icon="plus" aria-label={`${domain.primaryDomain} altında alan adı ekle`} title="Alt alan adı ekle">Alt alan adı</LinkButton></div>}
      </nav>
      <nav className="ws-website-task-grid" aria-label={`${domain.primaryDomain} site araçları`}>
        {tasks.tools.filter((tool) => !quickToolKeys.includes(tool.key)).map((tool) => <TaskLink key={tool.key} tool={tool} domainName={domain.primaryDomain} id={id} />)}
        {tasks.secondaryTools.map((tool) => <TaskLink key={tool.key} tool={tool} domainName={domain.primaryDomain} id={id} />)}
      </nav>
      <footer className="ws-website-task-footer">
        <div className="ws-actions">
          {isSubdomain && tasks.createSubdomainHref && <LinkButton to={tasks.createSubdomainHref} icon="plus" aria-label={`${domain.primaryDomain} altında alan adı ekle`}>Alt alan adı ekle</LinkButton>}
          {tasks.manageAliasesHref && <LinkButton to={tasks.manageAliasesHref} icon="plus" aria-label={`${domain.primaryDomain} için alias ekle veya yönet`}>Alias ekle</LinkButton>}
          {tasks.removeHref && <LinkButton to={tasks.removeHref} icon="trash" aria-label={`${domain.primaryDomain} sitesini sil`}>Siteyi sil</LinkButton>}
        </div>
        <details className="ws-website-task-details"><summary>Alan adı bilgileri</summary>
          <dl><div><dt>Aliaslar</dt><dd>{domain.aliases?.length ? domain.aliases.join(', ') : 'Yok'}{tasks.manageAliasesHref && <> · <Link to={tasks.manageAliasesHref}>Alias yönetimi</Link></>}</dd></div>
            {tasks.applicationName && <div><dt>Bağlı uygulama</dt><dd>{tasks.applicationName}</dd></div>}
          </dl>
        </details>
      </footer>
    </div>
  </article>;
}
