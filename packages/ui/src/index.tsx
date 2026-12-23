import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';

type Variant = 'primary' | 'secondary' | 'danger' | 'gold';

export function Button({
  variant = 'primary',
  className = '',
  ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  const v = variant === 'primary' ? '' : ` fr-btn--${variant}`;
  return <button className={`fr-btn${v} ${className}`.trim()} {...p} />;
}

interface FieldProps {
  label: string;
  name: string;
  hint?: string;
  error?: string;
}

export function Field({
  label,
  name,
  hint,
  error,
  ...p
}: FieldProps & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className={`fr-field${error ? ' fr-field--error' : ''}`}>
      <label htmlFor={name}>{label}</label>
      <input
        id={name}
        name={name}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${name}-err` : undefined}
        {...p}
      />
      {hint && <small>{hint}</small>}
      {error && (
        <span id={`${name}-err`} className="fr-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

export function SelectField({
  label,
  name,
  children,
  ...p
}: FieldProps & SelectHTMLAttributes<HTMLSelectElement> & { children: ReactNode }) {
  return (
    <div className="fr-field">
      <label htmlFor={name}>{label}</label>
      <select id={name} name={name} {...p}>
        {children}
      </select>
    </div>
  );
}

export function TextArea({ label, name, ...p }: FieldProps & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <div className="fr-field">
      <label htmlFor={name}>{label}</label>
      <textarea id={name} name={name} rows={4} {...p} />
    </div>
  );
}

export function Alert({ kind = 'info', children }: { kind?: 'info' | 'error' | 'ok'; children: ReactNode }) {
  return (
    <div
      className={`fr-alert${kind === 'info' ? '' : ` fr-alert--${kind}`}`}
      role={kind === 'error' ? 'alert' : 'status'}
    >
      {children}
    </div>
  );
}

export function Badge({
  tone,
  children,
}: {
  tone?: 'ok' | 'warn' | 'danger' | 'sponsored';
  children: ReactNode;
}) {
  return <span className={`fr-badge${tone ? ` fr-badge--${tone}` : ''}`}>{children}</span>;
}

export function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="fr-stat">
      <span className="fr-muted">{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

/** Couleur du badge selon le statut d'une réservation ou d'une annonce. */
export function statusTone(status: string): 'ok' | 'warn' | 'danger' | undefined {
  if (['CONFIRMED', 'ACTIVE', 'COMPLETED', 'PUBLISHED', 'PAID', 'SUCCEEDED', 'VERIFIED'].includes(status))
    return 'ok';
  if (['CANCELLED', 'REJECTED', 'EXPIRED', 'FAILED', 'SUSPENDED', 'DISPUTED'].includes(status))
    return 'danger';
  if (['AWAITING_PAYMENT', 'REQUESTED', 'PENDING', 'SUBMITTED', 'IN_REVIEW', 'DRAFT'].includes(status))
    return 'warn';
  return undefined;
}

export const STATUS_LABEL: Record<string, string> = {
  DRAFT: 'Brouillon',
  SUBMITTED: 'Soumise',
  IN_REVIEW: 'En revue',
  PUBLISHED: 'Publiée',
  SUSPENDED: 'Suspendue',
  ARCHIVED: 'Archivée',
  REJECTED: 'Refusée',
  REQUESTED: 'Demandée',
  AWAITING_PAYMENT: 'Paiement attendu',
  CONFIRMED: 'Confirmée',
  ACTIVE: 'En cours',
  COMPLETED: 'Terminée',
  CANCELLED: 'Annulée',
  EXPIRED: 'Expirée',
  DISPUTED: 'En litige',
  PENDING: 'En attente',
  PAID: 'Payée',
  ISSUED: 'Émise',
};
