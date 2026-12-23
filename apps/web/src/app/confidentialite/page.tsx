import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Confidentialité' };

export default function Privacy() {
  return (
    <article className="fr-panel">
      <h1>Politique de confidentialité</h1>
      <p className="fr-alert">
        Projet de texte, à valider par un juriste et à déclarer auprès de l’autorité de protection des données
        (CIL) avant la mise en production.
      </p>
      <h2>Données collectées</h2>
      <p>
        Téléphone, nom affiché, annonces, réservations, messages, pièces de vérification lorsque nécessaire,
        journaux de sécurité.
      </p>
      <h2>Finalités</h2>
      <p>
        Fournir le service, sécuriser les paiements, prévenir la fraude, régler les litiges, respecter nos
        obligations légales.
      </p>
      <h2>Conservation</h2>
      <p>
        Les pièces d’identité sont conservées le temps nécessaire puis supprimées automatiquement ; les
        écritures comptables le sont selon la loi.
      </p>
      <h2>Vos droits</h2>
      <p>
        Accès, rectification et suppression lorsque la loi le permet, depuis votre espace ou en écrivant au
        support.
      </p>
      <h2>Sécurité</h2>
      <p>
        Chiffrement des échanges, mots de passe hachés, documents privés jamais publics, accès du personnel
        journalisés.
      </p>
    </article>
  );
}
