# Guide du back-office

Adresse : admin.fasorent.bf (application distincte du site, réservée à l'équipe). Chaque action est enregistrée dans un journal que personne, pas même un super administrateur, ne peut modifier.

## Se connecter

1. Téléphone et mot de passe.
2. **Rôles sensibles** (super administrateur, administrateur, agent financier) : à la première connexion, l'écran « Second facteur obligatoire » s'affiche. Installez une application d'authentification (Google Authenticator, Aegis, 2FAS…), cliquez « Générer mon code secret », ajoutez la clé dans l'application, saisissez le premier code. Ensuite, chaque connexion demande le code à 6 chiffres.
3. Le menu n'affiche que les écrans de votre rôle (docs/permissions.md). Un compte sans rôle d'équipe voit « Ce compte n'a aucun rôle d'administration ».

Téléphone perdu : un super administrateur réinitialise le second facteur du compte (action justifiée et journalisée) ; le compte le réactive à la connexion suivante.

## Écrans

| Écran | Rôles | Ce qu'on y fait |
|---|---|---|
| Tableau de bord | analyste, admin | revenus des 30 derniers jours lus au grand livre (commissions, frais de service, abonnements, sponsoring), flux, activité ; deux voyants : **grand livre équilibré**, **commissions rapprochées**. Un voyant rouge = prévenir l'équipe technique et l'agent financier |
| Modération | modérateur, admin | file des annonces soumises, la plus ancienne d'abord. **Publier**, ou **Refuser** avec un motif (10 caractères au moins) envoyé au propriétaire |
| Signalements | modérateur, admin | regroupés par contenu (« 3 signalements »). Décisions : classer, masquer le contenu, avertir, suspendre — toujours motivées |
| Vérifications | modérateur, admin | dossiers d'identité. « Consulter les pièces » ouvre des liens de courte durée ; **chaque consultation est journalisée**. Valider ou refuser (motif transmis) |
| Litiges | admin (décision) | la liste mène à la **fiche** : exposé, montants (location, caution), preuves avec leur empreinte, échanges. Prendre en charge, écrire aux parties ou laisser une note interne, demander des informations, puis **rendre la décision** : issue, remboursement au locataire (plafonné au montant payé), caution retenue (le reste est restitué), décision motivée de 30 caractères au moins, envoyée aux deux parties. Une partie à la location ne peut pas trancher son propre litige |
| Commissions | super admin | règles en vigueur et historique ; une nouvelle version (taux, catégorie, particuliers ou professionnels, plancher et plafond) clôt l'ancienne, justification obligatoire ; les réservations confirmées gardent leur taux |
| Comptes | modérateur, admin, super admin | recherche par téléphone, e-mail ou nom ; suspendre ou réactiver (sessions coupées) ; attribuer ou retirer un rôle ; réinitialiser le second facteur d'un agent qui a perdu son téléphone. Jamais sur son propre compte |
| Versements | agent financier | approuver ou rejeter les demandes de versement des propriétaires, avec justification. **On ne valide jamais sa propre demande** (refus automatique) |
| Catalogue | admin, super admin | arbre des catégories ; créer une catégorie (visible aussitôt) ; réglages : réglementation (justification obligatoire pour la changer), mode de réservation, délais de blocage, d'acceptation et de paiement, paiement direct, ordre ; traduction anglaise ; attributs (type, choix, unité, obligatoire, filtre, actif), hérités par les sous-catégories ; désactiver ou réactiver, avec motif |
| Pays et devises | super admin | pays ouverts ou fermés ; ajouter une devise ou un pays (fermé jusqu'à son ouverture) ; ouvrir ou fermer avec motif. Aucun montant existant ne change |
| Journal | admin, super admin | qui a fait quoi, quand, sur quelle ressource, avec quelle justification ; filtre par type |

## Bonnes pratiques

- Motifs clairs et factuels : ils sont lus par les utilisateurs et peuvent servir de preuve.
- Ne jamais copier une pièce d'identité hors du back-office.
- En cas de doute sur une annonce réglementée (A-02), refuser avec le motif « catégorie réglementée en attente d'autorisation ».
- Fin de poste : « Déconnexion » (la session est aussi coupée après inactivité).

Les mises en avant offertes se gèrent encore par l'API (`/admin/sponsored-listings`).
