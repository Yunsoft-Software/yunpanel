import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Icon } from '../PanelKit.jsx';
import { siteHref } from '../site-model.js';
import { SITE_MORE_LABEL, siteNavigationModel } from './ux-model.js';
import './plesk-navigation.css';

const ICONS = { overview: 'dashboard', hosting: 'settings', files: 'folder', databases: 'database', mail: 'mail', ssl: 'shield', node: 'code', deploy: 'git', domains: 'globe', dns: 'globe', logs: 'file', analytics: 'dashboard', cron: 'clock', backup: 'archive', terminal: 'terminal', php: 'code', wordpress: 'code', access: 'shield', settings: 'settings', resources: 'box' };

function MoreToolsMenu({ model, domainId, query }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const itemRefs = useRef([]);
  const focusTarget = useRef(null);
  const menuId = useId();
  const items = model.moreItems;
  const activeKey = model.moreActive?.key ?? null;

  useEffect(() => {
    if (!open) return undefined;
    const target = focusTarget.current;
    focusTarget.current = null;
    if (target !== null) itemRefs.current[target === 'last' ? items.length - 1 : target]?.focus();
    function outside(event) {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open, items.length]);
  useEffect(() => { setOpen(false); }, [activeKey, domainId]);

  function show(target) {
    focusTarget.current = target;
    setOpen(true);
  }
  function close(returnFocus) {
    setOpen(false);
    if (returnFocus) buttonRef.current?.focus();
  }
  function buttonKey(event) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const target = event.key === 'ArrowDown' ? 0 : 'last';
      if (open) itemRefs.current[target === 'last' ? items.length - 1 : 0]?.focus();
      else show(target);
    }
    else if (event.key === 'Escape' && open) { event.preventDefault(); close(true); }
    else if (event.key === 'Tab' && open) setOpen(false);
  }
  function menuKey(event) {
    const index = itemRefs.current.indexOf(document.activeElement);
    const last = items.length - 1;
    const next = { ArrowDown: index >= last ? 0 : index + 1, ArrowUp: index <= 0 ? last : index - 1, Home: 0, End: last }[event.key];
    if (next !== undefined) {
      event.preventDefault();
      itemRefs.current[next]?.focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
    } else if (event.key === 'Tab') {
      setOpen(false);
    }
  }
  let position = -1;
  return <div className="ws-site-nav-more" ref={rootRef} data-active={model.moreActive ? 'true' : undefined}>
    <button ref={buttonRef} type="button" className="ws-site-nav-more-button" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}
      onClick={() => (open ? close(false) : show(null))} onKeyDown={buttonKey}>
      <Icon name="menu" size={15} />
      <span className="ws-site-nav-more-label">{SITE_MORE_LABEL}</span>
      {model.moreActive && <span className="ws-site-nav-more-current">{model.moreActive.label}</span>}
      <span className="ws-site-nav-caret" aria-hidden="true"><Icon name="chevron" size={14} /></span>
    </button>
    {open && <div className="ws-site-nav-menu" id={menuId} role="menu" aria-label={SITE_MORE_LABEL} onKeyDown={menuKey}>
      {model.more.map((group) => <div key={group.id} className="ws-site-nav-menu-group" role="group" aria-label={group.label}>
        <span className="ws-site-nav-menu-heading" aria-hidden="true">{group.label}</span>
        {group.items.map((tab) => {
          position += 1;
          const index = position;
          return <Link key={tab.key} ref={(node) => { itemRefs.current[index] = node; }} role="menuitem" tabIndex={-1}
            to={`${siteHref(domainId, tab.key)}${query}`} aria-current={tab.active ? 'page' : undefined}
            onClick={() => setOpen(false)}>
            <Icon name={ICONS[tab.key] ?? 'box'} size={15} /><span>{tab.label}</span>
          </Link>;
        })}
      </div>)}
    </div>}
  </div>;
}

export default function SiteNavigation({ tabs, activeTab, domainId, query = '' }) {
  const model = siteNavigationModel(tabs, activeTab);
  return <>
    <nav className="ws-plesk-site-navigation" aria-label="Site araçları">
      <div className="ws-site-nav-tabs" data-site-primary-tabs={model.primary.length}>
        {model.primary.map((entry) => <Link key={entry.id} className="ws-site-nav-tab" to={`${siteHref(domainId, entry.key)}${query}`}
          aria-current={entry.active ? 'page' : undefined}>
          <Icon name={ICONS[entry.key] ?? 'box'} size={15} /><span>{entry.label}</span>
        </Link>)}
      </div>
      {model.moreItems.length > 0 && <MoreToolsMenu model={model} domainId={domainId} query={query} />}
    </nav>
    {model.subTabs && <nav className="ws-site-nav-subtabs" aria-label={model.subTabs.label}>
      {model.subTabs.items.map((tab) => <Link key={tab.key} to={`${siteHref(domainId, tab.key)}${query}`} aria-current={tab.active ? 'page' : undefined}>
        <Icon name={ICONS[tab.key] ?? 'box'} size={14} /><span>{tab.label}</span>
      </Link>)}
    </nav>}
  </>;
}
