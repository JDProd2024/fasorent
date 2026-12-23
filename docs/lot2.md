# Lot 2 · Catalogue — note de livraison

- Date : 23 décembre 2026
- Feu vert : donné en conversation (« Go », le 23 décembre 2026), catégories réglementées fermées en attendant A-02. **À confirmer par écrit**, comme pour le lot 1.

## Livré

| Élément | Où |
|---|---|
| Catégories : arbre public traduit (`GET /categories`, `GET /categories/:slug`), administration avec justification et journal | `apps/api/src/categories` |
| Attributs dynamiques typés (13 types), hérités, sensibles, filtrables, soumis à validation | `categories`, `listings/attributes.ts` |
| Catalogue initial §3.1 (12 familles, sous-catégories, attributs d'exemple), créé seulement s'il manque | `apps/api/src/scripts/catalog-seed.ts` |
| Médias : envoi direct présigné, empreinte, type réel, antivirus clamd, URL publiques ou signées ; stockage S3 ou local | `apps/api/src/media` |
| Annonces : brouillon, attributs, médias, soumission, retrait, archivage, suppression logique, favoris, annonces d'organisation | `apps/api/src/listings` |
| Modération : file, vérification, approbation, refus, suspension, restauration, historique, événements outbox | `listings.controller.ts` (`/moderation/listings`) |
| Vérification d'identité et d'entreprise : revue manuelle en attendant le prestataire KYC | `listings/verifications.controller.ts` |
| Inventaire : unités, numéros, lieux de stockage, retrait, maintenance, blocages | `apps/api/src/inventory` |
| Recherche et suggestions | `apps/api/src/search` |
| Migration `catalogue` : usage des médias, contrôle de réception, file de modération ; documents toujours privés (contrainte) | `apps/api/prisma/migrations` |
| Décisions | ADR 0004 |

## Critères de réception

| Critère | Résultat |
|---|---|
| REC-003 Catégories dynamiques | `test/e2e/catalog.e2e-spec.ts` : catégorie et attributs créés par l'administration, visibles et utilisables aussitôt, annonce publiée dedans |
| REC-004 Annonces et médias | Même fichier : parcours de publication et de modération, transitions interdites, identité exigée, catégories interdites et réglementées, médias (limites, empreinte, type réel), unités et maintenance |
| REC-005 Recherche | Même fichier : mot-clé sans accents et avec faute, lieux, rayon, prix, état, livraison, attributs, vérification, dates et quantité, tri, pagination, suggestions |

État des tests au 23 décembre 2026 : 31 unitaires, 63 e2e (dont 26 pour le lot 2), 9 tests de contraintes de base : tous verts. Audit des dépendances de production : aucune vulnérabilité connue.

Matrice : 17 exigences testées (EX-06 à EX-11, EX-13 et EX-14 ajoutées), 28 conçues, 12 à faire, 1 bloquée.

## Corrigé au passage

- `TRUST_PROXY` : la valeur `false` était lue comme vraie (`z.coerce.boolean`). Les booléens d'environnement acceptent désormais `true`/`false`/`1`/`0` et refusent le reste.

## Écarts et points ouverts

- **A-02** : la liste des catégories interdites et réglementées reste à valider par un juriste. En attendant, « Drones » est marqué réglementé à titre conservatoire et le drapeau `catalog.regulated_categories` est coupé.
- **Réservation** : « annonce suspendue non réservable », « unité en maintenance non réservable » et « 3 unités : la 4e réservation refusée » (EX-10, EX-12, EX-13) se vérifient au lot 3. La base empêche déjà tout chevauchement d'occupation.
- **Hébergement des médias** : choisir le stockage S3 (R2 proposé pour l'absence de frais de sortie) et déployer clamd à côté de l'API ; sans eux, staging et production refusent de démarrer.
- **Vidéos** : durée déclarée par le client ; contrôle réel et miniatures dans le worker médias.
- **Tri qualité et popularité** : après les avis (lot 5) et les statistiques (lot 7).
- **Prestataire KYC** : la revue manuelle sert de secours une fois le prestataire branché (lot 5).
