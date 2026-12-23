# ADR 0004 — Catalogue : catégories dynamiques, médias, modération, recherche

- Statut : accepté (lot 2, 23 décembre 2026)
- Références : §3.1 à §3.6, §4.1, §11.2, §14.1, §14.2 ; A-02, A-06, A-21

## Décisions

### Catégories et attributs en données, pas en code

Catégories, traductions, attributs et options vivent en base et s'administrent par `/admin/categories` (permission `categories.manage`, MFA). Une sous-catégorie hérite des attributs de ses parents et du niveau de réglementation le plus strict de sa chaîne ; une catégorie n'est active que si tous ses parents le sont. La clé et le type d'un attribut sont immuables une fois créés : les valeurs saisies dans les annonces en dépendent ; on désactive et on en crée un autre. Une annonce se publie dans une feuille de l'arbre.

Le catalogue initial (§3.1) est créé par le seed **seulement s'il manque** : ensuite il appartient au back-office, et un redéploiement n'écrase jamais une modification faite à la main.

Valeurs d'attribut : une colonne par famille de type dans `listing_attributes` (texte, nombre, booléen, date, intervalle, options, média), plutôt qu'un JSON : les filtres de recherche restent indexables et typés. Les obligatoires se contrôlent à la soumission (un brouillon peut être incomplet), les types à chaque écriture (422 `ATTRIBUTE_INVALID`). Un attribut sensible n'est jamais renvoyé au public ni filtrable ; un attribut « soumis à validation » est validé par l'approbation du modérateur et perd sa validation s'il change.

### Catégories interdites et réglementées (A-02)

- `FORBIDDEN` : aucune création, modification vers, soumission ni approbation, même par la modération.
- `REINFORCED` : fermée tant que le drapeau `catalog.regulated_categories` est coupé (il l'est par défaut, en attendant la liste validée par un juriste). Une fois ouverte, l'approbation exige un passage préalable en vérification (`IN_REVIEW`) par un modérateur.
- Changer le niveau ou désactiver une catégorie exige une justification, écrite au journal d'administration.

### Machine à états des annonces

La table `LISTING_TRANSITIONS` (`packages/types`) est la seule source : action → acteur (propriétaire ou modérateur), statuts de départ, statut d'arrivée. Toute autre transition est refusée (409 `INVALID_TRANSITION`). Chaque transition est une mise à jour conditionnée au statut lu (`WHERE status = <lu>`) : deux actions concurrentes ne produisent jamais un état non prévu. Une modification de fond (titre, description, catégorie, attributs, médias) d'une annonce publiée la renvoie en modération ; prix, livraison et localisation non.

Publication : au moins une photo contrôlée, attributs obligatoires remplis, identité vérifiée du propriétaire ou vérification d'entreprise de l'organisation (A-21). En attendant le prestataire KYC, une revue manuelle (`POST /admin/verifications`, permission `verifications.review`, justifiée, auto-validation interdite) enregistre la décision. Un modérateur ne modère pas ses propres annonces. Chaque décision écrit une `moderation_actions` et un événement outbox (`listing.published`, `listing.refused`, `listing.suspended`…) pour les notifications du lot 5.

### Médias : envoi direct présigné, contrôle avant diffusion

1. `POST /media/uploads` : usage, type, taille, SHA-256 déclarés et contrôlés contre A-06 (photos jpeg/png/webp 10 Mo, 20 par annonce ; une vidéo mp4 de 60 s ; PDF 10 Mo). L'API renvoie une URL présignée qui impose taille, type et empreinte (`x-amz-checksum-sha256`).
2. Le client envoie directement au stockage : les octets ne transitent pas par l'API.
3. `POST /media/:id/complete` : taille et empreinte relues, **type réel** lu dans les premiers octets (un PDF ou un exécutable annoncé comme image est refusé et supprimé), antivirus (clamd, protocole INSTREAM), dimensions. Seul un média `CLEAN` est servi ou rattachable.

Les documents sont toujours privés (contrainte en base) et servis par URL signée de 5 minutes ; les médias publics par le CDN. Stockage derrière une interface : S3 et compatibles (R2, MinIO) en production, disque local en développement et tests. Comme pour les SMS, **la configuration refuse de démarrer en staging ou production avec le stockage local ou sans antivirus.**

### Recherche en SQL

Une seule requête paramétrée (`Prisma.sql`, jamais de concaténation) sur PostgreSQL :

- plein texte français sans accents (`fasorent_fr` + `unaccent`, colonne générée et index GIN) ; tolérance aux fautes par trigrammes (`<%`, index GIN) pour une saisie simple ; une requête avec opérateurs (`-exclusion`, `"expression"`) est appliquée telle quelle ;
- proximité PostGIS (`ST_DWithin` sur `geography`, index GiST) et tri par distance ;
- ville, commune, quartier insensibles à la casse et aux accents ; prix, état, modes de livraison, vérification du propriétaire ;
- attributs filtrables : `a.<clé>=v`, `a.<clé>.min=`, `a.<clé>.max=`, `a.<clé>=v1,v2` ; le catalogue décide de ce qui est filtrable ;
- dates et quantité : au moins N unités sans occupation chevauchante (réservations, blocages temporaires non expirés, maintenance, blocages manuels).

Seules les annonces publiées de catégories actives et ouvertes sont visibles. Le marqueur `sponsored` est déjà présent dans chaque résultat (toujours faux avant le lot 7).

## Conséquences

- Ajouter une catégorie, un attribut ou une traduction ne demande ni code ni déploiement.
- La recherche reste sur PostgreSQL tant que les volumes le permettent ; le jour où un moteur dédié (Meilisearch, OpenSearch) devient nécessaire, il s'alimentera par l'outbox sans changer l'API.
- Les tris « qualité » et « popularité » (§4.1) attendent les avis (lot 5) et les statistiques (lot 7).
- La durée réelle des vidéos est déclarée par le client ; sa vérification (ffprobe) et la génération de miniatures iront dans le worker de traitement des médias.
