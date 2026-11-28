import { useCallback, useEffect, useRef, useState } from 'react';
import { usePanelSession } from '../panel-session.jsx';
import { sessionVersion } from '../session-client.js';
import { useMailChange } from './useMailChange.js';
import { formatQuotaBytes } from './format-bytes.js';
import MailboxRemovalPanel from './MailboxRemovalPanel.jsx';
import MailboxDeliveryPolicyPanel from './MailboxDeliveryPolicyPanel.jsx';
import {
  clearMailboxForwarding,
  clearMailboxQuota,
  createMailbox,
  getMailboxDeliveryDiagnostics,
  getMailboxForwarding,
  getMailboxQuota,
  rotateMailboxPassword,
  sendMailboxTestDelivery,
  setMailboxEnabled,
  setMailboxForwarding,
  setMailboxQuota,
} from './mail-client.js';
import { useUnsavedChanges } from './UnsavedChanges.jsx';
import { Badge, Button, ConfirmDialog, EmptyState, ErrorNotice, Field, KeyValues, Modal, ModalCloseButton, Section, Select, Table } from './PanelKit.jsx';
import { dmarcPolicy, mailDnsRequirementStatus } from './mail-dns-requirements.js';

function destinationList(value) {
  return [...new Set(String(value ?? '').split(/[\n,]/).map((item) => item.trim()).filter(Boolean))];
}

const FORWARDING_MODES = [
  { value: 'copy', label: 'Bir kopyasını ilet' },
  { value: 'redirect', label: 'Yalnız yönlendir' },
];
const MAILBOX_COLUMNS = ['Adres', 'Durum', 'Revizyon', 'İşlemler'];

function MailboxCreateModal({ domain, onClose, onChanged }) {
  const change = useMailChange(domain.id);
  const [localPart, setLocalPart] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const pending = useRef(false);
  useUnsavedChanges(Boolean(localPart || password));
  async function submit(event) {
    event.preventDefault(); if (pending.current) return;
    pending.current = true; setBusy(true); setError(null);
    try {
      await change(() => createMailbox({ mailDomainId: domain.id, address: `${localPart}@${domain.domainName}`, password }));
      onChanged?.(); onClose();
    } catch (failure) { if (failure.name !== 'AbortError') setError(failure.message); }
    finally { pending.current = false; setBusy(false); }
  }
  return (
    <Modal title="E-posta hesabı oluştur" onClose={onClose} busy={busy}>
      <form className="ws-form" onSubmit={submit}>
        <ErrorNotice error={error} />
        <fieldset disabled={busy}>
          <label>
            Adres
            <div className="ws-inline-input">
              <input
                aria-label="Adres"
                disabled={change.pending}
                value={localPart}
                required
                autoCapitalize="none"
                spellCheck={false}
                onChange={(event) => setLocalPart(event.target.value)}
              />
              <span>@{domain.domainName}</span>
            </div>
          </label>
          <label>
            İlk parola
            <input
              disabled={change.pending}
              type="password"
              value={password}
              required
              autoComplete="new-password"
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          <p className="ws-muted">Hesap oluşturulur ve e-posta hizmetine uygulanır. Sonuç bu pencerede doğrulanır.</p>
          <footer className="ws-modal-footer">
            <ModalCloseButton disabled={busy}>Vazgeç</ModalCloseButton>
            <Button type="submit" variant="primary" disabled={busy || !localPart || !password}>
              {busy ? 'Oluşturuluyor…' : 'E-posta hesabı oluştur'}
            </Button>
          </footer>
        </fieldset>
      </form>
    </Modal>
  );
}

function PasswordModal({ mailbox, onClose, onChanged }) {
  const change = useMailChange(mailbox.mailDomainId);
  const [password, setPassword] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState(null);
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError(null);
    try { await change(() => rotateMailboxPassword(mailbox.id, { expectedRevision: mailbox.revision, password })); onChanged?.(); onClose(); }
    catch (failure) { if (failure.name !== 'AbortError') setError(failure.message); }
    finally { setBusy(false); }
  }
  return <Modal title="E-posta parolasını değiştir" onClose={onClose} busy={busy}><form className="ws-form" onSubmit={submit}><ErrorNotice error={error} /><label>Yeni parola<input disabled={change.pending} type="password" value={password} required autoComplete="new-password" onChange={(event) => setPassword(event.target.value)} /></label><p className="ws-muted">Yeni parola e-posta hizmetine uygulanıp doğrulanır.</p><footer className="ws-modal-footer"><ModalCloseButton disabled={busy}>Vazgeç</ModalCloseButton><Button type="submit" variant="primary" disabled={busy || !password}>{busy ? 'Kaydediliyor…' : 'Parolayı değiştir'}</Button></footer></form></Modal>;
}

function MailboxDiagnosticsModal({ mailbox, onClose }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(null);
  const [testRecipient, setTestRecipient] = useState(mailbox.address);
  const [sending, setSending] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [testError, setTestError] = useState(null);

  const refresh = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await getMailboxDeliveryDiagnostics(mailbox.id);
      setData(res);
    } catch (err) {
      if (err.name !== 'AbortError') setError(err.message);
    } finally {
      setBusy(false);
    }
  }, [mailbox.id]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function handleSendTest(e) {
    e.preventDefault();
    if (!testRecipient) return;
    setSending(true);
    setTestResult(null);
    setTestError(null);
    try {
      const result = await sendMailboxTestDelivery(mailbox.id, {
        recipient: testRecipient,
        subject: `YunPanel Test Mail - ${mailbox.address}`,
      });
      setTestResult(result);
    } catch (err) {
      if (err.name !== 'AbortError') setTestError(err.message);
    } finally {
      setSending(false);
    }
  }

  const conn = data?.connectionSettings;
  const dns = data?.dnsRequirements;
  const reception = data?.reception;

  return (
    <Modal title={`Bağlantı & Teslimat Tanılama · ${mailbox.address}`} onClose={onClose} busy={busy || sending}>
      <div className="ws-diagnostics-modal">
        <ErrorNotice error={error} />
        {busy && <div className="ws-loading"><span className="ws-spinner" />Tanılama bilgileri alınıyor…</div>}
        {data && (
          <>
            <Section title="İstemci Bağlantı Ayarları" description="E-posta istemcileri (Thunderbird, Outlook, Apple Mail) için bağlantı ve port gereksinimleri.">
              <KeyValues items={[
                ['Kullanıcı adı', conn?.username ?? mailbox.address],
                ['Gelen Sunucu (IMAP)', `${conn?.imap?.host ?? '—'} (Port ${conn?.imap?.ports?.join(', ') ?? '993, 143'})`],
                ['IMAP Güvenlik/TLS', `${conn?.imap?.tls ?? 'SSL/TLS (Port 993) / STARTTLS (Port 143)'}`],
                ['Giden Sunucu (SMTP)', `${conn?.smtp?.host ?? '—'} (Port ${conn?.smtp?.ports?.join(', ') ?? '465, 587, 25'})`],
                ['SMTP Güvenlik/TLS', `${conn?.smtp?.tls ?? 'SSL/TLS (Port 465) / STARTTLS (Port 587)'}`],
                ['Kimlik Doğrulama', conn?.authentication ?? 'Parola (PLAIN / LOGIN)'],
              ]} />
            </Section>

            <Section title="Posta Kutusu Durumu" description="Yerel teslimat ve posta kutusu kabul durumu.">
              <KeyValues items={[
                ['Kabul Durumu', <Badge key="reception" state={reception?.canReceive ? 'active' : 'error'}>{reception?.canReceive ? 'Teslimata Hazır' : 'Teslimat Engelli'}</Badge>],
                ['Yönlendirme Modu', <Badge key="routing" state={data?.routing === 'local' ? 'active' : 'warning'}>{data?.routing === 'local' ? 'Yerel Teslimat' : 'Dış Yönlendirme'}</Badge>],
                ['Kota Durumu', reception?.quota?.quotaBytes ? `${formatQuotaBytes(reception.quota.quotaBytes)} tanımlı` : 'Sınırsız'],
              ]} />
            </Section>

            <Section title="DNS ve Doğrulama Durumu" description="Alan adı SPF, DKIM, DMARC ve MX kayıtlarının canlı doğrulama durumu.">
              <KeyValues items={[
                ['MX Kaydı', <Badge key="mx" state={mailDnsRequirementStatus(dns?.mx) === 'valid' ? 'active' : 'error'}>{mailDnsRequirementStatus(dns?.mx) === 'valid' ? 'Doğrulandı' : 'Uyumsuz / Eksik'}</Badge>],
                ['SPF Kaydı', <Badge key="spf" state={mailDnsRequirementStatus(dns?.spf) === 'valid' ? 'active' : 'error'}>{mailDnsRequirementStatus(dns?.spf) === 'valid' ? 'Geçerli' : 'Hatalı / Eksik'}</Badge>],
                ['DKIM Kaydı', <Badge key="dkim" state={mailDnsRequirementStatus(dns?.dkim) === 'valid' ? 'active' : mailDnsRequirementStatus(dns?.dkim) === 'unconfigured' ? 'unknown' : 'error'}>{mailDnsRequirementStatus(dns?.dkim) === 'valid' ? 'Geçerli' : mailDnsRequirementStatus(dns?.dkim) === 'unconfigured' ? 'Yapılandırılmadı' : 'Hatalı'}</Badge>],
                ['DMARC Kaydı', <Badge key="dmarc" state={mailDnsRequirementStatus(dns?.dmarc) === 'valid' ? 'active' : 'warning'}>{mailDnsRequirementStatus(dns?.dmarc) === 'valid' ? `Geçerli (${dmarcPolicy(dns.dmarc) ?? 'none'})` : 'Eksik / Yapılandırılmadı'}</Badge>],
              ]} />
            </Section>

            <Section title="Teslimat Testi" description="Gerçek SMTP teslimatı ile test e-postası gönderimi.">
              <ErrorNotice error={testError} />
              {testResult && (
                <div className={`ws-notice ${testResult.delivered ? 'ws-notice-success' : 'ws-notice-warn'}`} role="status">
                  <strong>{testResult.delivered ? 'Test E-postası Başarıyla Gönderildi' : 'Gönderim Başarısız'}</strong>
                  <p>Gönderim e-posta sunucusu tarafından kabul edildi. Teslimatı alıcı hesabında kontrol edin.</p><p>Alıcı: {testResult.recipient} ({testResult.routing === 'local' ? 'Yerel Teslim' : 'Dış Teslim'})</p>
                  {testResult.messageId && <p>Mesaj ID: <code>{testResult.messageId}</code></p>}
                  {testResult.error && <p>Hata Nedeni: {testResult.error}</p>}
                </div>
              )}
              <form className="ws-form" onSubmit={handleSendTest}>
                <fieldset disabled={sending}>
                  <label>Test Alıcı Adresi
                    <input
                      type="email"
                      value={testRecipient}
                      required
                      onChange={(e) => setTestRecipient(e.target.value)}
                      placeholder="test@example.com"
                    />
                  </label>
                  <div className="ws-actions">
                    <Button type="submit" variant="primary" disabled={sending || !testRecipient}>
                      {sending ? 'Gönderiliyor…' : 'Test E-postası Gönder'}
                    </Button>
                    <Button type="button" icon="refresh" onClick={refresh} disabled={busy || sending}>
                      Yenile
                    </Button>
                  </div>
                </fieldset>
              </form>
            </Section>
          </>
        )}
        <footer className="ws-modal-footer">
          <ModalCloseButton disabled={busy || sending}>Kapat</ModalCloseButton>
        </footer>
      </div>
    </Modal>
  );
}

function PolicyPanel({ mailbox, onChanged }) {
  const change = useMailChange(mailbox.mailDomainId);
  const [quota, setQuota] = useState(undefined);
  const [forwarding, setForwarding] = useState(undefined);
  const [quotaMiB, setQuotaMiB] = useState('');
  const [mode, setMode] = useState('copy');
  const [destinations, setDestinations] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState(null); const [confirm, setConfirm] = useState(null);
  async function refresh() {
    setError(null);
    try {
      const [nextQuota, nextForwarding] = await Promise.all([getMailboxQuota(mailbox.id), getMailboxForwarding(mailbox.id)]);
      setQuota(nextQuota); setForwarding(nextForwarding);
      setQuotaMiB(nextQuota ? String(Math.round(nextQuota.quotaBytes / (1024 ** 2))) : '');
      setMode(nextForwarding?.mode ?? 'copy'); setDestinations(nextForwarding?.destinations?.join('\n') ?? '');
    } catch (failure) { if (failure.name !== 'AbortError') setError(failure.message); }
  }
  useEffect(() => { refresh(); }, [mailbox.id]);
  const loaded = quota !== undefined && forwarding !== undefined;
  const savedQuotaMiB = quota ? String(Math.round(quota.quotaBytes / (1024 ** 2))) : '';
  const savedMode = forwarding?.mode ?? 'copy';
  const savedDestinations = forwarding?.destinations?.join('\n') ?? '';
  useUnsavedChanges(loaded && (quotaMiB !== savedQuotaMiB || mode !== savedMode || destinations !== savedDestinations));
  async function mutate(callback, key) {
    setBusy(true); setError(null);
    try { await change(callback, key); setConfirm(null); await refresh(); onChanged?.(); }
    catch (failure) { if (failure.name !== 'AbortError') setError(failure.message); }
    finally { setBusy(false); }
  }
  async function saveQuota(event) {
    event.preventDefault();
    const bytes = Number.parseInt(quotaMiB, 10) * (1024 ** 2);
    await mutate(() => setMailboxQuota(mailbox.id, { expectedRevision: quota?.revision ?? 0, quotaBytes: bytes }), 'quota');
  }
  async function saveForwarding(event) {
    event.preventDefault();
    await mutate(() => setMailboxForwarding(mailbox.id, { expectedRevision: forwarding?.revision ?? 0, mode, destinations: destinationList(destinations), enabled: true }), 'forwarding');
  }
  return (
    <Section
      title={`Posta kutusu ayarları · ${mailbox.address}`}
      description="Kota ve yönlendirme değişiklikleri kaydettiğinizde e-posta hizmetine uygulanır."
    >
      <div className="ws-section-body">
        <ErrorNotice error={error} />
        <div className="ws-form-grid">
          <form className="ws-form" onSubmit={saveQuota}>
            <fieldset disabled={busy || quota === undefined}>
              <Field label="Kota (MiB)">
                <input
                  disabled={change.pending}
                  type="number"
                  min="1"
                  value={quotaMiB}
                  onChange={(event) => setQuotaMiB(event.target.value)}
                  placeholder="1024"
                  required
                />
              </Field>
              <p className="ws-muted">
                Mevcut: {quota ? `${formatQuotaBytes(quota.quotaBytes)} · rev ${quota.revision}` : 'Yapılandırılmadı'}
              </p>
              <div className="ws-actions">
                <Button type="submit" disabled={busy || !quotaMiB}>
                  Kotayı kaydet
                </Button>
                {quota && (
                  <Button variant="danger" type="button" disabled={busy} onClick={() => setConfirm('quota')}>
                    Kotayı kaldır
                  </Button>
                )}
              </div>
            </fieldset>
          </form>
          <form className="ws-form" onSubmit={saveForwarding}>
            <fieldset disabled={busy || forwarding === undefined}>
              <Field label="Yönlendirme biçimi">
                <Select
                  disabled={change.pending}
                  value={mode}
                  onChange={(event) => setMode(event.target.value)}
                  options={FORWARDING_MODES}
                />
              </Field>
              <Field label="Hedefler">
                <textarea
                  disabled={change.pending}
                  rows="4"
                  value={destinations}
                  onChange={(event) => setDestinations(event.target.value)}
                  placeholder="user@example.com"
                />
              </Field>
              <p className="ws-muted">
                Mevcut: {forwarding ? `${forwarding.destinations.join(', ')} · rev ${forwarding.revision}` : 'Yapılandırılmadı'}
              </p>
              <div className="ws-actions">
                <Button type="submit" disabled={busy || destinationList(destinations).length === 0}>
                  Yönlendirmeyi kaydet
                </Button>
                {forwarding && (
                  <Button variant="danger" type="button" disabled={busy} onClick={() => setConfirm('forwarding')}>
                    Yönlendirmeyi kaldır
                  </Button>
                )}
              </div>
            </fieldset>
          </form>
        </div>
      </div>
      {confirm === 'quota' && quota && (
        <ConfirmDialog
          title="Posta kutusu kotasını kaldır"
          message={`${mailbox.address} kota sınırı kaldırılacak ve e-posta hizmetine uygulanacak.`}
          confirmation={`clear-mailbox-quota:${mailbox.id}`}
          busy={busy}
          error={error}
          onCancel={() => setConfirm(null)}
          onConfirm={() =>
            mutate(async () => {
              await clearMailboxQuota(mailbox.id, { expectedRevision: quota.revision });
            }, 'quota')
          }
          confirmLabel="Kotayı kaldır"
        />
      )}
      {confirm === 'forwarding' && forwarding && (
        <ConfirmDialog
          title="Posta kutusu yönlendirmesini kaldır"
          message={`${mailbox.address} yönlendirmesi kaldırılacak ve e-posta hizmetine uygulanacak.`}
          confirmation={`clear-mailbox-forwarding:${mailbox.id}`}
          busy={busy}
          error={error}
          onCancel={() => setConfirm(null)}
          onConfirm={() =>
            mutate(async () => {
              await clearMailboxForwarding(mailbox.id, { expectedRevision: forwarding.revision });
            }, 'forwarding')
          }
          confirmLabel="Yönlendirmeyi kaldır"
        />
      )}
    </Section>
  );
}

export default function MailboxesPanel({ domain, mailboxes, onChanged }) {
  const change = useMailChange(domain.id);
  const { session, canManage, isOwner } = usePanelSession();
  const canManageDeliveryPolicy = isOwner && canManage && domain.managementMode === 'local';
  const removalScope = JSON.stringify([domain.id, session?.user?.id, session?.user?.role, sessionVersion(), canManage]);
  const [removing, setRemoving] = useState(null);
  const [creating, setCreating] = useState(false); const [passwordFor, setPasswordFor] = useState(null); const [selected, setSelected] = useState(null);
  const [diagnosticsFor, setDiagnosticsFor] = useState(null);
  const [busyId, setBusyId] = useState(null); const [error, setError] = useState(null);
  const selectedMailbox = mailboxes.find((mailbox) => mailbox.id === selected?.id);
  async function toggle(mailbox) {
    setBusyId(mailbox.id); setError(null);
    try { await change(() => setMailboxEnabled(mailbox.id, { expectedRevision: mailbox.revision, enabled: !mailbox.enabled }), `toggle:${mailbox.id}`); onChanged?.(); }
    catch (failure) { if (failure.name !== 'AbortError') setError(failure.message); }
    finally { setBusyId(null); }
  }
  return (
    <>
      <Section title="E-posta hesapları" description="E-posta hesapları, parolalar, kota ve yönlendirme.">
        <div className="ws-section-body">
          <ErrorNotice error={error} />
          <div className="ws-actions">
            <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
              E-posta hesabı oluştur
            </Button>
          </div>
        </div>
        <Table
          label="E-posta hesapları"
          columns={MAILBOX_COLUMNS}
          empty={
            <EmptyState
              icon="mail"
              title="E-posta hesabı yok"
              detail="Bu yerel e-posta alan adı için ilk posta kutusunu oluşturun."
              action={
                <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
                  E-posta hesabı oluştur
                </Button>
              }
            />
          }
        >
          {mailboxes.map((mailbox) => (
            <tr key={mailbox.id} role="row">
              <td role="cell">
                <strong>{mailbox.address}</strong>
                <small>Parola tanımlı</small>
              </td>
              <td role="cell">
                <Badge state={mailbox.enabled ? 'active' : 'offline'}>{mailbox.enabled ? 'Açık' : 'Kapalı'}</Badge>
              </td>
              <td role="cell">{mailbox.revision}</td>
              <td role="cell">
                <div className="ws-actions">
                  <Button disabled={busyId === mailbox.id} onClick={() => toggle(mailbox)}>
                    {mailbox.enabled ? 'Kapat' : 'Aç'}
                  </Button>
                  <Button onClick={() => setDiagnosticsFor(mailbox)}>Tanılama</Button>
                  <Button onClick={() => setPasswordFor(mailbox)}>Parola</Button>
                  <Button onClick={() => setSelected((current) => (current?.id === mailbox.id ? null : mailbox))}>
                    Kota ve yönlendirme
                  </Button>
                  {canManage && domain.managementMode === 'local' && (
                    <Button
                      variant="danger"
                      icon="trash"
                      disabled={busyId === mailbox.id || removing?.scope === removalScope}
                      onClick={() =>
                        setRemoving({ scope: removalScope, mailbox: { id: mailbox.id, address: mailbox.address, mailDomainId: domain.id } })
                      }
                    >
                      Sil…
                    </Button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </Table>
      </Section>
      {selectedMailbox && (
        <PolicyPanel key={`${selectedMailbox.id}:${selectedMailbox.revision}`} mailbox={selectedMailbox} onChanged={onChanged} />
      )}
      {canManageDeliveryPolicy && selectedMailbox && selectedMailbox.mailDomainId === domain.id && (
        <MailboxDeliveryPolicyPanel
          key={`${removalScope}:${selectedMailbox.id}`}
          mailbox={selectedMailbox}
          domainStatus={domain.status}
          onChanged={onChanged}
        />
      )}
      {removing?.scope === removalScope && (
        <MailboxRemovalPanel
          mailbox={removing.mailbox}
          domain={domain}
          onChanged={onChanged}
          onClose={() => setRemoving(null)}
          onPolicy={() => setSelected(mailboxes.find((item) => item.id === removing.mailbox.id) ?? null)}
        />
      )}
      {creating && <MailboxCreateModal domain={domain} onClose={() => setCreating(false)} onChanged={onChanged} />}
      {passwordFor && <PasswordModal mailbox={passwordFor} onClose={() => setPasswordFor(null)} onChanged={onChanged} />}
      {diagnosticsFor && <MailboxDiagnosticsModal mailbox={diagnosticsFor} onClose={() => setDiagnosticsFor(null)} />}
    </>
  );
}

export const mailboxesPanelInternals = Object.freeze({ destinationList });
