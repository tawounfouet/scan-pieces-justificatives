import { forwardRef, useImperativeHandle, useState } from 'react';

import type { FieldView } from '@core/format';

type Props = {
  fields: FieldView[];
  flagged: Set<string>;
  editable: boolean;
  focus: string | null;
  onFocus: (path: string | null) => void;
};

export type FieldsPanelHandle = {
  /** Field path → API value for every edited field; empty when nothing changed. */
  edits: () => Record<string, unknown>;
  reset: () => void;
  /** Put the cursor in the first flagged field (shortcut E). */
  focusFirst: () => void;
};

/** API value for what the user typed. */
export function toApiValue(kind: FieldView['kind'], text: string): string | null {
  const t = text.trim();
  if (!t) return null;
  if (kind === 'amount') return t.replace(/[\s\u00a0\u202f€]/g, '').replace(',', '.');
  return t;
}

function initial(f: FieldView): string {
  if (f.value === null) return '';
  if (f.kind === 'amount') return f.value.replace('.', ',');
  if (f.kind === 'date') return f.value.slice(0, 10);
  return f.value;
}

export const FieldsPanel = forwardRef<FieldsPanelHandle, Props>(function FieldsPanel({ fields, flagged, editable, focus, onFocus }, ref) {
  const [draft, setDraft] = useState<Record<string, string>>({});

  useImperativeHandle(ref, () => ({
    edits() {
      const out: Record<string, unknown> = {};
      for (const f of fields) {
        if (!(f.path in draft) || draft[f.path] === initial(f)) continue;
        out[f.path] = toApiValue(f.kind, draft[f.path]);
      }
      return out;
    },
    reset: () => setDraft({}),
    focusFirst() {
      const target = fields.find((f) => flagged.has(f.path)) ?? fields[0];
      if (target) document.getElementById(`field-${target.path}`)?.focus();
    },
  }), [draft, fields, flagged]);

  if (!fields.length) return <div className="empty">Aucun champ extrait pour cette pièce.</div>;

  return (
    <div className="fields">
      {fields.map((f) => {
        const isFlag = flagged.has(f.path);
        const low = f.confidence !== null && f.confidence < 0.8 && f.source !== 'user';
        const cls = `field${isFlag ? ' flag' : ''}${focus === f.path ? ' focus' : ''}`;
        return (
          <div key={f.path} className={cls} onMouseEnter={() => onFocus(f.path)} onMouseLeave={() => onFocus(null)}>
            <label htmlFor={`field-${f.path}`}>{f.label}</label>
            {editable ? (
              <input
                id={`field-${f.path}`}
                className="input num"
                type={f.kind === 'date' ? 'date' : 'text'}
                inputMode={f.kind === 'amount' ? 'decimal' : undefined}
                value={draft[f.path] ?? initial(f)}
                onChange={(e) => setDraft((d) => ({ ...d, [f.path]: e.target.value }))}
                onFocus={() => onFocus(f.path)}
                onBlur={() => onFocus(null)}
                aria-invalid={isFlag || undefined}
              />
            ) : (
              <span className="value num">{f.display}</span>
            )}
            <span className={`conf${low ? ' low' : ''}`} title={f.source ? `Source : ${f.source}` : undefined}>
              {f.source === 'user' ? 'corrigé' : f.source === 'import' || f.source === 'facturx' ? f.source : f.confidence !== null ? `${Math.round(f.confidence * 100)} %` : ''}
            </span>
          </div>
        );
      })}
    </div>
  );
});
