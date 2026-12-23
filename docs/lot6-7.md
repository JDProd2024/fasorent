# Lots 6-7 · Espace professionnel et administration — note de livraison

- Date : 23 décembre 2026
- Feu vert : « Bon termine tous » (23 décembre 2026), en conversation. **À confirmer par écrit.**

## Livré

| Élément | Où |
|---|---|
| Agences : création, modification, suppression (refusée si des annonces y sont rattachées) ; rattachement d'un collaborateur à une agence | `organizations/organizations.service.ts` |
| Périmètre d'agence : un collaborateur rattaché ne crée, ne modifie et ne voit que les annonces et réservations de son agence (403 sinon) | `organizations`, `listings`, `bookings` |
| Import CSV d'annonces (`text/csv`, « ; » ou « , », BOM, guillemets) : simulation, erreurs ligne par ligne, brouillons, unités, agence, attributs `attr:<clé>` ; export CSV protégé contre l'injection de formules | `pro/csv.ts`, `pro/import.service.ts` |
| Rapport d'activité PDF et statistiques par organisation (revenus nets lus au grand livre) | `pro/stats.service.ts` |
| Abonnements prépayés (A-20) : offres, facture avant paiement, paiement par le prestataire, activation ou prolongation, expiration automatique, plafond d'annonces de l'offre gratuite | `pro/billing.service.ts`, `pro/limits.ts` |
| Factures : numérotation continue par année sous verrou (table `invoice_sequences`), PDF, facture émise figée (déclencheur), suppression interdite | migration `20261223132702_pro` |
| Sponsoring : facture, ouverture au paiement, au plus 3 annonces marquées `sponsored: true` en tête de recherche, jamais en double ni hors sujet ; mise en avant offerte ou arrêtée par l'administration avec justification | `pro/billing.service.ts`, `search/search.service.ts` |
| Back-office : statistiques de la plateforme (`analytics.read`), journal d'administration filtrable (`audit.read`), factures, sponsoring, pays et devises (EX-53, journalisés, pays inactif à la création) | `pro/pro.controller.ts` |
| Statistiques : revenus (commission, frais, abonnements, sponsoring) tirés du grand livre ; contrôles d'équilibre de la balance et de concordance commissions / écritures | `pro/stats.service.ts` |

## Critères de réception

| Critère | Résultat |
|---|---|
| REC-019 Espace pro | `test/e2e/pro.e2e-spec.ts` : périmètre d'agence (création, modification, liste), import de 100 lignes avec 5 erreurs localisées, simulation sans écriture, CSV piégé (guillemets, « ; » dans un champ), export, PDF |
| REC-020 Back-office | même fichier : parcours analyste, modérateur, support, agent financier sans MFA ; journal immuable en base ; pays et devises journalisés |
| REC-021 Statistiques et facturation | même fichier : contrôles au vert, revenus abonnement et sponsoring au grand livre ; abonnement payé, limite levée puis rétablie à l'expiration ; 5 factures concurrentes numérotées sans trou ; facture émise non modifiable |

État des tests : 53 unitaires, 112 e2e (13 pour les lots 6-7), 9 tests de contraintes de base : tous verts.

## Écarts et points ouverts

- **Mentions légales des factures, TVA et facture normalisée** (A-15, A-16, A-18, A-20) : à valider par le fiscaliste ; la TVA est à 0.
- **Facture mensuelle de commission en paiement direct** (A-16) : la numérotation est prête, l'émission groupée n'est pas encore programmée.
- **Prix des abonnements et du sponsoring** : valeurs proposées, à confirmer par le commanditaire.
- **Écrans** du back-office et de l'espace pro : l'API est complète ; les interfaces arrivent avec le lot 8.
