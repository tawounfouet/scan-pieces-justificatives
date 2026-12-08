import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { dateTime } from '@core/format';

import { ErrorBox, Icon, Loading, PageHead, Pill } from '@/components/ui';
import { type AfterSend, call, type DesktopInfo, IS_DESKTOP, sendPending, type WatchedFolder, type WatchEntry } from '@/desktop';
import { useFamilies } from '@/hooks';

const STATUS: Record<WatchEntry['status'], { label: string; tone: 'ok' | 'warn' | 'danger' | 'neutral' | 'info' }> = {
  pending: { label: 'En attente', tone: 'info' },
  sent: { label: 'Envoyée', tone: 'ok' },
  error: { label: 'Erreur', tone: 'danger' },
  skipped: { label: 'Déjà envoyée', tone: 'neutral' },
};

const AFTER: Record<AfterSend, string> = { keep: 'Laisser le fichier en place', move: 'Le déplacer dans « Envoyées »' };

export function Dossiers() {
  if (!IS_DESKTOP) {
    return (
      <>
        <PageHead title="Dossiers surveillés" />
        <div className="card card-pad">Cette fonction est disponible dans l’application de bureau Pièces justificatives (Windows, macOS).</div>
      </>
    );
  }
  return <DesktopFolders />;
}

function DesktopFolders() {
  const qc = useQueryClient();
  const families = useFamilies();
  const info = useQuery({ queryKey: ['desktop', 'info'], queryFn: () => call<DesktopInfo>('desktop_info') });
  const folders = useQuery({ queryKey: ['desktop', 'folders'], queryFn: () => call<WatchedFolder[]>('list_folders') });
  const activity = useQuery({ queryKey: ['desktop', 'activity'], queryFn: () => call<WatchEntry[]>('activity', { limit: 100 }) });
  const [family, setFamily] = useState('auto');
  const [after, setAfter] = useState<AfterSend>('move');
  const [existing, setExisting] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  const refresh = () => qc.invalidateQueries({ queryKey: ['desktop'] });
  const act = useMutation({
    mutationFn: async (fn: () => Promise<unknown>) => fn(),
    onMutate: () => setError(null),
    onSuccess: async () => {
      await refresh();
      await sendPending().catch(() => {});
      await refresh();
    },
    onError: setError,
  });

  const famLabel = (id: string) => (id === 'auto' ? 'Détection automatique' : families.data?.find((f) => f.id === id)?.label ?? id);
  const folderName = (id: string) => folders.data?.find((f) => f.id === id)?.path.split(/[\\/]/).pop() ?? '—';
  const paused = info.data?.paused ?? false;

  return (
    <>
      <PageHead title="Dossiers surveillés"
        sub="Chaque PDF ou photo déposé dans ces dossiers part dans le circuit avec votre compte, même quand la fenêtre est fermée : l’app reste dans la zone de notification.">
        <button className="btn" onClick={() => act.mutate(() => call('set_paused', { paused: !paused }))}>
          <Icon name={paused ? 'play' : 'pause'} size={16} /> {paused ? 'Reprendre' : 'Tout mettre en pause'}
        </button>
      </PageHead>
      <ErrorBox error={error ?? folders.error ?? info.error} />
      {paused ? <div className="notice" style={{ marginBottom: 12 }}>Surveillance en pause : les nouveaux fichiers seront envoyés à la reprise.</div> : null}

      <div className="stack">
        {folders.isLoading ? <Loading /> : (folders.data ?? []).map((f) => (
          <div key={f.id} className="card card-pad stack" style={{ gap: 10 }}>
            <div className="row wrap">
              <span className="ico" style={{ color: 'var(--accent)' }}><Icon name="folder" /></span>
              <div className="grow">
                <div style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{f.path}</div>
                <div className="small muted">
                  {f.sent} envoyée{f.sent > 1 ? 's' : ''} · {f.pending} en attente · {f.errors} en erreur
                  {f.since ? ` · fichiers déposés depuis le ${dateTime(new Date(f.since * 1000).toISOString())}` : ' · y compris les fichiers déjà présents'}
                </div>
              </div>
              {!f.exists ? <Pill tone="danger">Dossier introuvable</Pill> : f.paused || paused ? <Pill tone="neutral">En pause</Pill> : <Pill tone="ok">Surveillé</Pill>}
            </div>
            <div className="row wrap">
              <label className="row small muted">
                Famille
                <select className="select" value={f.family} onChange={(e) => act.mutate(() => call('update_folder', { id: f.id, family: e.target.value }))}>
                  <option value="auto">Détection automatique</option>
                  {(families.data ?? []).filter((x) => x.accessible).map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                </select>
              </label>
              <label className="row small muted">
                Après l’envoi
                <select className="select" value={f.after_send} onChange={(e) => act.mutate(() => call('update_folder', { id: f.id, afterSend: e.target.value }))}>
                  {Object.entries(AFTER).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </label>
              <span className="grow" />
              <button className="btn sm" onClick={() => act.mutate(() => call('update_folder', { id: f.id, paused: !f.paused }))}>
                <Icon name={f.paused ? 'play' : 'pause'} size={14} /> {f.paused ? 'Reprendre' : 'Pause'}
              </button>
              {removing === f.id ? (
                <>
                  <span className="small">Ne plus surveiller ce dossier ?</span>
                  <button className="btn sm" onClick={() => setRemoving(null)}>Annuler</button>
                  <button className="btn sm danger" onClick={() => { setRemoving(null); act.mutate(() => call('remove_folder', { id: f.id })); }}>Retirer</button>
                </>
              ) : (
                <button className="btn ghost sm danger" onClick={() => setRemoving(f.id)}><Icon name="trash" size={14} /> Retirer</button>
              )}
            </div>
          </div>
        ))}

        <div className="card card-pad stack" style={{ gap: 10 }}>
          <h3>Ajouter un dossier</h3>
          <p className="small muted" style={{ margin: 0 }}>
            Par exemple le dossier réseau où le copieur dépose ses scans, votre dossier Téléchargements pour les factures des portails fournisseurs,
            ou un dossier où vous enregistrez les pièces jointes reçues par mail. Les sous-dossiers ne sont pas surveillés.
          </p>
          <div className="row wrap">
            <label className="row small muted">
              Famille
              <select className="select" value={family} onChange={(e) => setFamily(e.target.value)}>
                <option value="auto">Détection automatique</option>
                {(families.data ?? []).filter((x) => x.accessible).map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
              </select>
            </label>
            <label className="row small muted">
              Après l’envoi
              <select className="select" value={after} onChange={(e) => setAfter(e.target.value as AfterSend)}>
                {Object.entries(AFTER).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </label>
            <label className="row small" style={{ cursor: 'pointer' }}>
              <input type="checkbox" className="check" checked={existing} onChange={(e) => setExisting(e.target.checked)} />
              Envoyer aussi les fichiers déjà présents
            </label>
            <span className="grow" />
            <button className="btn primary" disabled={act.isPending}
              onClick={() => act.mutate(() => call('add_folder', { family, afterSend: after, includeExisting: existing }))}>
              <Icon name="plus" size={16} /> Choisir un dossier…
            </button>
          </div>
        </div>

        <div className="card card-pad row wrap">
          <div className="grow">
            <strong>Lancer au démarrage de la session</strong>
            <div className="small muted">L’app démarre réduite dans la zone de notification, pour que les dossiers soient surveillés dès l’ouverture de session.</div>
          </div>
          <label className="row" style={{ cursor: 'pointer' }}>
            <input type="checkbox" className="check" checked={info.data?.autostart ?? false}
              onChange={(e) => act.mutate(() => call('set_autostart', { enabled: e.target.checked }))} />
            Activé
          </label>
        </div>

        <div className="card">
          <div className="row" style={{ padding: '10px 12px', borderBottom: '1px solid var(--border)' }}>
            <h3 className="grow">Derniers fichiers</h3>
            <button className="btn ghost sm" onClick={() => act.mutate(() => call('rescan'))} title="Relire les dossiers maintenant"><Icon name="refresh" size={16} /></button>
          </div>
          {activity.isLoading ? <Loading /> : !activity.data?.length ? (
            <div className="empty">Aucun fichier détecté pour l’instant. Déposez un PDF dans un dossier surveillé : il apparaîtra ici en quelques secondes.</div>
          ) : (
            <table className="table">
              <thead><tr><th>Fichier</th><th className="opt">Dossier</th><th className="opt">Famille</th><th>Statut</th><th className="opt">Mis à jour</th><th /></tr></thead>
              <tbody>
                {activity.data.map((e) => (
                  <tr key={`${e.path}-${e.detected_at}`} style={{ cursor: 'default' }}>
                    <td>
                      <div className="cell-title">{e.name}</div>
                      {e.error ? <div className="cell-sub" style={{ color: e.status === 'error' ? 'var(--danger)' : undefined }}>{e.error}</div> : null}
                      {e.moved_to ? <div className="cell-sub">Déplacé dans Envoyées</div> : null}
                    </td>
                    <td className="opt muted">{folderName(e.folder_id)}</td>
                    <td className="opt muted">{famLabel(e.family)}</td>
                    <td><Pill tone={STATUS[e.status].tone}>{STATUS[e.status].label}</Pill></td>
                    <td className="opt muted num">{dateTime(new Date(e.updated_at * 1000).toISOString())}</td>
                    <td className="right">
                      {e.document_id ? <Link to={`/pieces/${e.document_id}`}>Ouvrir</Link>
                        : e.status === 'error' ? <button className="btn sm" onClick={() => act.mutate(() => call('retry', { path: e.path }))}>Réessayer</button> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        {info.data ? <div className="small muted">Application de bureau {info.data.version} · {info.data.app_url}</div> : null}
      </div>
    </>
  );
}
