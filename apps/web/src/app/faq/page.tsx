import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Questions fréquentes' };

const QA: [string, string][] = [
  [
    'Comment réserver ?',
    'Choisissez vos dates sur l’annonce, consultez le prix détaillé calculé par FasoRent, puis réservez. Une réservation « sur demande » doit être acceptée par le propriétaire sous 24 h.',
  ],
  [
    'Comment payer ?',
    'Par Mobile Money ou carte via un prestataire agréé. Le paiement n’est validé qu’après confirmation du prestataire. Certaines catégories permettent un paiement direct au propriétaire, déclaré avec une preuve.',
  ],
  [
    'À quoi sert la caution ?',
    'Elle couvre d’éventuels dommages. Elle est suivie séparément et restituée après la restitution du bien, sauf retenue motivée par un constat.',
  ],
  [
    'Puis-je annuler ?',
    'Oui, selon la politique d’annulation affichée au moment de la réservation. Le remboursement est calculé automatiquement.',
  ],
  [
    'Comment se passe la remise du bien ?',
    'Un constat avec photos est fait à la remise et à la restitution, validé par les deux parties dans l’application.',
  ],
  [
    'Que faire en cas de problème ?',
    'Ouvrez un litige depuis la réservation, dans les 7 jours qui suivent la fin de la location, avec vos preuves. Une personne de l’équipe FasoRent tranche.',
  ],
  [
    'Mes données sont-elles protégées ?',
    'Votre numéro reste masqué jusqu’à la confirmation d’une réservation. Les pièces d’identité ne sont jamais publiques et sont supprimées à échéance.',
  ],
];

export default function Faq() {
  return (
    <>
      <h1>Questions fréquentes</h1>
      {QA.map(([q, a]) => (
        <details key={q} className="fr-panel" style={{ marginBottom: 8 }}>
          <summary style={{ fontWeight: 600, cursor: 'pointer', minHeight: 28 }}>{q}</summary>
          <p>{a}</p>
        </details>
      ))}
    </>
  );
}
