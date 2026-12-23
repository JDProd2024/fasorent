'use client';

import { useState } from 'react';
import { Button } from '@fasorent/ui';

/** Toute décision du back-office porte une justification (10 caractères au moins, §9.4). */
export function JustifiedAction({
  label,
  variant,
  onConfirm,
  min = 10,
}: {
  label: string;
  variant?: 'primary' | 'secondary' | 'danger';
  onConfirm: (reason: string) => Promise<void>;
  min?: number;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  if (!open)
    return (
      <Button variant={variant} type="button" onClick={() => setOpen(true)}>
        {label}
      </Button>
    );
  return (
    <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
      <input
        className="fr-input"
        style={{ width: 260 }}
        aria-label={`Motif : ${label}`}
        placeholder="Motif (10 caractères au moins)"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      <Button
        variant={variant}
        type="button"
        disabled={reason.trim().length < min}
        onClick={() => void onConfirm(reason.trim()).then(() => setOpen(false))}
      >
        Confirmer
      </Button>
      <Button variant="secondary" type="button" onClick={() => setOpen(false)}>
        Annuler
      </Button>
    </span>
  );
}
