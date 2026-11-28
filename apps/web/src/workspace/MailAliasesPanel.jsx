import { useRef, useState } from 'react';
import { createMailAlias, deleteMailAlias, updateMailAlias } from './mail-client.js';
import { useMailChange } from './useMailChange.js';
import { useUnsavedChanges } from './UnsavedChanges.jsx';
import { Badge, Button, ConfirmDialog, EmptyState, ErrorNotice, Modal, ModalCloseButton, Section, Table } from './PanelKit.jsx';

const ALIAS_COLUMNS = ['Kaynak', 'Hedefler', 'Durum', 'Revizyon', 'İşlemler'];

function parseDestinations(value) {
  return [...new Set(String(value ?? '').split(/[\n,]/).map((item) => item.trim()).filter(Boolean))];
}

function AliasEditor({ domain, alias = null, onClose, onChanged }) {
  const change = useMailChange(domain.id);
  const [source, setSource] = useState(alias?.source?.split('@')[0] ?? '');
  const [destinations, setDestinations] = useState(alias?.destinations?.join('\n') ?? '');
  const [enabled, setEnabled] = useState(alias?.enabled ?? true);
  const [busy, setBusy] = useState(false); const [error, setError] = useState(null); const pending = useRef(false);
  const dirty = alias
    ? source !== alias.source.split('@')[0] || enabled !== alias.enabled || destinations !== alias.destinations.join('\n')
    : Boolean(source || destinations);
  useUnsavedChanges(dirty);
  async function submit(event) {
    event.preventDefault(); if (pending.current) return;
    pending.current = true; setBusy(true); setError(null);
    try {
      const values = parseDestinations(destinations);
      await change(() => alias ? updateMailAlias(alias.id, { expectedRevision: alias.revision, destinations: values, enabled })
        : createMailAlias({ mailDomainId: domain.id, source: `${source}@${domain.domainName}`, destinations: values }));
      onChanged?.(); onClose();
    } catch (failure) { if (failure.name !== 'AbortError') setError(failure.message); }
    finally { pending.current = false; setBusy(false); }
  }
  return (
    <Modal title={alias ? 'Alias düzenle' : 'Alias oluştur'} onClose={onClose} busy={busy} dirty={dirty}>
      <form className="ws-form" onSubmit={submit}>
        <ErrorNotice error={error} />
        <fieldset disabled={busy}>
          <label>
            Kaynak adres
            <div className="ws-inline-input">
              <input
                value={source}
                required
                disabled={Boolean(alias) || change.pending}
                autoCapitalize="none"
                spellCheck={false}
                onChange={(event) => setSource(event.target.value)}
              />
              <span>@{domain.domainName}</span>
            </div>
          </label>
          <label>
            Hedefler
            <textarea
              disabled={change.pending}
              rows="5"
              value={destinations}
              onChange={(event) => setDestinations(event.target.value)}
              placeholder="team@example.com\narchive@example.net"
              required
            />
          </label>
          {alias && (
            <label>
              Durum
              <select
                disabled={change.pending}
                value={enabled ? 'enabled' : 'disabled'}
                onChange={(event) => setEnabled(event.target.value === 'enabled')}
              >
                <option value="enabled">Açık</option>
                <option value="disabled">Kapalı</option>
              </select>
            </label>
          )}
          <p className="ws-muted">Hedefleri satır veya virgülle ayırın. Kaydettiğinizde adres e-posta hizmetine uygulanır.</p>
          <footer className="ws-modal-footer">
            <ModalCloseButton disabled={busy}>Vazgeç</ModalCloseButton>
            <Button type="submit" variant="primary" disabled={busy || !source || parseDestinations(destinations).length === 0}>
              {busy ? 'Kaydediliyor…' : alias ? 'Aliası kaydet' : 'Alias oluştur'}
            </Button>
          </footer>
        </fieldset>
      </form>
    </Modal>
  );
}

export default function MailAliasesPanel({ domain, aliases, onChanged }) {
  const change = useMailChange(domain.id);
  const [editing, setEditing] = useState(null); const [creating, setCreating] = useState(false); const [removing, setRemoving] = useState(null);
  const [busy, setBusy] = useState(false); const [error, setError] = useState(null);
  async function remove() {
    if (!removing) return; setBusy(true); setError(null);
    try { await change(() => deleteMailAlias(removing.id, { expectedRevision: removing.revision, source: removing.source }), `remove:${removing.id}`); setRemoving(null); onChanged?.(); }
    catch (failure) { if (failure.name !== 'AbortError') setError(failure.message); }
    finally { setBusy(false); }
  }
  return (
    <>
      <Section title="E-posta takma adları" description="Bir adrese gelen postaları başka hesaplara iletin.">
        <div className="ws-section-body">
          <ErrorNotice error={error} />
          <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
            Alias oluştur
          </Button>
        </div>
        <Table
          label="E-posta takma adları"
          columns={ALIAS_COLUMNS}
          empty={
            <EmptyState
              icon="mail"
              title="Alias yok"
              detail="Bu yerel e-posta alan adı için yönlendirme takma adı oluşturabilirsiniz."
              action={
                <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
                  Alias oluştur
                </Button>
              }
            />
          }
        >
          {aliases.map((alias) => (
            <tr key={alias.id} role="row">
              <td role="cell">
                <strong>{alias.source}</strong>
              </td>
              <td role="cell">{alias.destinations.join(', ')}</td>
              <td role="cell">
                <Badge state={alias.enabled ? 'active' : 'offline'}>{alias.enabled ? 'Açık' : 'Kapalı'}</Badge>
              </td>
              <td role="cell">{alias.revision}</td>
              <td role="cell">
                <div className="ws-actions">
                  <Button onClick={() => setEditing(alias)}>Düzenle</Button>
                  <Button variant="danger" onClick={() => setRemoving(alias)}>
                    Sil
                  </Button>
                </div>
              </td>
            </tr>
          ))}
        </Table>
      </Section>
      {creating && <AliasEditor domain={domain} onClose={() => setCreating(false)} onChanged={onChanged} />}
      {editing && <AliasEditor domain={domain} alias={editing} onClose={() => setEditing(null)} onChanged={onChanged} />}
      {removing && (
        <ConfirmDialog
          title="E-posta takma adını sil"
          message={`${removing.source} adresi kaldırılacak ve e-posta hizmetine uygulanacak.`}
          confirmation={`delete-mail-alias:${removing.source}`}
          busy={busy}
          error={error}
          onCancel={() => setRemoving(null)}
          onConfirm={remove}
          confirmLabel="Aliası sil"
        />
      )}
    </>
  );
}

export const mailAliasesPanelInternals = Object.freeze({ parseDestinations });
