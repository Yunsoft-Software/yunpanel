export const DNS_RECORD_TYPES = Object.freeze(['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'CAA', 'SRV', 'NS', 'SOA']);

export function rootDnsDomain(domain, domains) {
  if (!domain || typeof domain.id !== 'string') return null;
  const byId = new Map((Array.isArray(domains) ? domains : []).map((item) => [item.id, item]));
  let current = domain;
  const seen = new Set();
  while (current?.parentDomainId) {
    if (seen.has(current.id)) return null;
    seen.add(current.id);
    current = byId.get(current.parentDomainId) ?? null;
    if (!current) return null;
  }
  return current;
}

export async function resolveDnsZoneScope(domain, domains, getZone) {
  if (!domain?.id) return null;
  if (domain.parentDomainId) {
    try {
      const zone = await getZone(domain.id);
      if (zone?.domainId !== domain.id || zone.zoneName !== domain.primaryDomain) {
        throw new Error('DNS bölgesi seçili alan adıyla eşleşmiyor.');
      }
      return { root: domain, ownChild: true, zone };
    } catch (failure) {
      // Only this authored ownership rejection permits inherited-zone display.
      // Permission, transport and inspection failures must never select a parent.
      if (failure.code === 'dns_zone_not_found') return { root: domain, ownChild: true, zone: null };
      if (failure.code !== 'dns_zone_root_domain_required') throw failure;
    }
  }
  const root = rootDnsDomain(domain, domains);
  return root ? { root, ownChild: false, zone: null } : null;
}

export function dnsZoneContextKey(domain, domains) {
  const root = rootDnsDomain(domain, domains);
  return JSON.stringify([domain?.id, domain?.primaryDomain, domain?.parentDomainId ?? null, root?.id, root?.primaryDomain]);
}

export function relativeDnsOwner(owner, zoneName) {
  const normalizedOwner = String(owner ?? '').replace(/\.$/, '').toLowerCase();
  const normalizedZone = String(zoneName ?? '').replace(/\.$/, '').toLowerCase();
  if (!normalizedOwner || !normalizedZone) return '';
  if (normalizedOwner === normalizedZone) return '@';
  const suffix = `.${normalizedZone}`;
  return normalizedOwner.endsWith(suffix) ? normalizedOwner.slice(0, -suffix.length) : normalizedOwner;
}

export function dnsRrsetValues(rrset) {
  return Object.freeze((Array.isArray(rrset?.records) ? rrset.records : [])
    .filter((entry) => entry?.disabled !== true && typeof entry?.value === 'string')
    .map((entry) => entry.value));
}

export function dnsRecordEditable(rrset) {
  return rrset?.source === 'manual';
}

export function dnsRecordDraft(rrset, zoneName) {
  return Object.freeze({
    owner: rrset ? relativeDnsOwner(rrset.owner, zoneName) : '@',
    type: rrset?.type && DNS_RECORD_TYPES.includes(rrset.type) ? rrset.type : 'A',
    ttl: Number.isSafeInteger(rrset?.ttl) ? String(rrset.ttl) : '300',
    values: rrset ? dnsRrsetValues(rrset).join('\n') : '',
  });
}

export function dnsRecordPayload(draft, serial) {
  if (!draft || typeof draft !== 'object') throw new Error('DNS record form is invalid');
  const owner = typeof draft.owner === 'string' ? draft.owner.trim() : '';
  const type = typeof draft.type === 'string' ? draft.type.toUpperCase() : '';
  const ttl = Number.parseInt(String(draft.ttl ?? ''), 10);
  const values = String(draft.values ?? '').split(/\r?\n/).map((entry) => entry.trim()).filter(Boolean);
  if (!owner) throw new Error('Kayıt adı gerekli. Kök kayıt için @ kullanın.');
  if (!DNS_RECORD_TYPES.includes(type)) throw new Error('DNS kayıt türü desteklenmiyor.');
  if (!Number.isSafeInteger(ttl) || ttl < 60 || ttl > 86400) throw new Error('TTL 60 ile 86400 saniye arasında olmalı.');
  if (!Number.isSafeInteger(serial) || serial < 1) throw new Error('Güncel SOA serial alınmadan DNS kaydı değiştirilemez.');
  if (values.length < 1 || values.length > 16) throw new Error('En az bir, en fazla 16 kayıt değeri girin.');
  if ((type === 'CNAME' || type === 'SOA') && values.length !== 1) throw new Error(`${type} kaydı tam olarak bir değer içermeli.`);
  return Object.freeze({ owner, type, ttl, values: Object.freeze(values), expectedSerial: serial });
}

export function dnsRecordDeletePayload(rrset, zoneName, serial) {
  if (!rrset || !dnsRecordEditable(rrset)) throw new Error('Yalnız manual DNS kayıtları silinebilir.');
  if (!Number.isSafeInteger(serial) || serial < 1) throw new Error('Güncel SOA serial alınmadan DNS kaydı silinemez.');
  return Object.freeze({
    owner: relativeDnsOwner(rrset.owner, zoneName),
    type: rrset.type,
    expectedSerial: serial,
  });
}

export function dnsSourceLabel(source) {
  return ({ template: 'Bölge şablonu', runtime: 'Uygulama', mail: 'E-posta', manual: 'Elle eklenen' })[source] ?? 'Bilinmiyor';
}

export function dnssecPresentation(status) {
  const value = {
    secure_ready: ['active', 'Güvenli delegasyon'],
    pending_parent_ds: ['pending', 'Üst alan DS kaydı bekleniyor'],
    parent_ds_mismatch: ['error', 'Üst alan DS kaydı uyuşmuyor'],
    parent_ds_without_dnssec: ['error', 'İmza kapalı, üst alanda DS kaydı var'],
    parent_ds_unverifiable: ['warning', 'Üst alan DS kaydı doğrulanamıyor'],
    signing_material_incomplete: ['error', 'İmzalama anahtarları eksik'],
    insecure_parent_unverifiable: ['warning', 'DNSSEC kapalı · üst alan belirsiz'],
    insecure: ['off', 'DNSSEC kapalı'],
  }[status];
  return value ? Object.freeze({ state: value[0], label: value[1] }) : Object.freeze({ state: 'unknown', label: status || 'Bilinmiyor' });
}

export function dnsSecondaryPresentation(value) {
  const status = typeof value?.status === 'string' ? value.status : 'unknown';
  const presentation = {
    disabled: ['off', 'İkincil DNS kapalı'],
    synced: ['active', 'İkincil DNS uyumlu'],
    drift: ['warning', 'İkincil DNS seri farkı'],
    unverifiable: ['warning', 'İkincil DNS doğrulanamıyor'],
    primary_kind_required: ['error', 'Birincil bölge gerekli'],
  }[status] ?? ['unknown', status === 'unknown' ? 'İkincil DNS durumu bilinmiyor' : status];
  const stateAllowsReady = status === 'disabled' || status === 'synced';
  const policyGate = typeof value?.policy?.healthGate === 'string' ? value.policy.healthGate : null;
  const ready = stateAllowsReady && value?.ready === true && policyGate !== 'block';
  const fallbackBlocking = status === 'disabled' ? false : !ready;
  const blocking = policyGate === 'block' ? true : policyGate === 'pass' || policyGate === 'not_applicable' ? false : fallbackBlocking;
  const fallbackRecovery = ready || status === 'disabled' ? 'none' : 'observe_only';
  const recovery = typeof value?.policy?.recovery === 'string' ? value.policy.recovery : fallbackRecovery;
  const state = value?.policy?.severity === 'error' ? 'error' : presentation[0];
  return Object.freeze({ state, label: presentation[1], ready, blocking, recovery });
}

export function dnsSecondaryTargetPresentation(target) {
  const status = typeof target?.status === 'string' ? target.status : 'unknown';
  const presentation = {
    synced: ['active', 'Uyumlu'],
    stale: ['warning', 'Birincil serinin gerisinde'],
    ahead: ['error', 'Birincil serinin ilerisinde'],
    unverifiable: ['warning', 'Doğrulanamıyor'],
  }[status] ?? ['unknown', status === 'unknown' ? 'Bilinmiyor' : status];
  return Object.freeze({
    state: presentation[0],
    label: presentation[1],
    ready: status === 'synced' && target?.ready === true,
  });
}

export function operationPresentation(operation) {
  if (!operation) return Object.freeze({ state: 'unknown', label: 'İşlem yok' });
  if (operation.status === 'succeeded') return Object.freeze({ state: 'succeeded', label: 'Tamamlandı' });
  if (operation.status === 'failed') return Object.freeze({ state: 'failed', label: 'Başarısız' });
  if (operation.status === 'applying') return Object.freeze({ state: 'running', label: 'Uygulanıyor' });
  return Object.freeze({ state: 'pending', label: 'Bekliyor' });
}
