import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Conditions d’utilisation' };

export default function Terms() {
  return (
    <article className="fr-panel">
      <h1>Conditions générales d’utilisation</h1>
      <p className="fr-alert">
        Projet de texte, en attente de validation par un juriste (droit burkinabè, OHADA, UEMOA). Voir le
        registre des validations externes.
      </p>
      <h2>1. Objet</h2>
      <p>
        FasoRent met en relation des personnes qui proposent des biens à la location et des personnes qui
        souhaitent les louer, au Burkina Faso.
      </p>
      <h2>2. Comptes</h2>
      <p>
        Un compte est personnel et vérifié par téléphone. Certaines catégories ou montants exigent une
        vérification d’identité.
      </p>
      <h2>3. Réservations et paiements</h2>
      <p>
        Le prix est calculé par FasoRent et détaillé avant la réservation. Les paiements passent par des
        prestataires agréés ; FasoRent ne conserve pas de fonds pour compte de tiers sans cadre autorisé.
      </p>
      <h2>4. Caution, remise et restitution</h2>
      <p>
        La caution est suivie séparément. Les constats de remise et de restitution font foi entre les parties.
      </p>
      <h2>5. Annulation et litiges</h2>
      <p>
        La politique d’annulation acceptée à la réservation s’applique. Un litige peut être ouvert dans les 7
        jours suivant la fin de la location.
      </p>
      <h2>6. Contenus interdits</h2>
      <p>Les biens interdits ou réglementés sans autorisation ne peuvent pas être proposés.</p>
    </article>
  );
}
