/** French labels shared by the mobile and web apps. */
export type Tone = 'ok' | 'warn' | 'info' | 'neutral' | 'danger' | 'restricted';

export const STATUS_LABELS: Record<string, { label: string; tone: Tone }> = {
  draft: { label: 'Brouillon', tone: 'neutral' },
  uploaded: { label: 'Envoyée', tone: 'info' },
  processing: { label: 'En cours', tone: 'info' },
  needs_review: { label: 'À valider', tone: 'warn' },
  ready: { label: 'Prête', tone: 'ok' },
  duplicate: { label: 'Doublon', tone: 'neutral' },
  failed: { label: 'Échec', tone: 'danger' },
};

export const CHANNEL_LABELS: Record<string, string> = {
  mobile_scan: 'Scan mobile',
  file_import: 'Import fichier',
  batch_import: 'Import de paie',
  watched_folder: 'Dossier surveillé',
};

export const DELIVERY_LABELS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: 'En attente', tone: 'info' },
  delivered: { label: 'Livrée', tone: 'ok' },
  linked: { label: 'Liée', tone: 'ok' },
  failed: { label: 'Échec', tone: 'danger' },
  not_applicable: { label: 'Non concerné', tone: 'neutral' },
  waiting_validation: { label: 'Attend la validation', tone: 'warn' },
};

export const SENSITIVITY_LABELS: Record<string, string> = {
  internal: 'Interne',
  personal: 'Personnel',
  confidential: 'Confidentiel',
  restricted: 'Restreint',
  highly_sensitive: 'Très sensible',
};

/** Statuses for which the pipeline is still running: screens poll while one is shown. */
export const IN_FLIGHT = new Set(['uploaded', 'processing']);
