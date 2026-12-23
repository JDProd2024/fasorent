# Performance (§15.1, REC-027)

Mesures du 23 décembre 2026, version de ce dépôt, sur un poste de 4 processeurs : API (un seul processus Node 22), PostgreSQL 16 local, données de démonstration (33 annonces). Scripts reproductibles : `infra/perf/load.mjs`, `infra/perf/lighthouse.sh`.

## Objectifs et résultats

| Mesure | Objectif (§15.1) | Résultat | Verdict |
|---|---|---|---|
| LCP des pages publiques | ≤ 2,5 s (75e percentile) | 0,61 à 0,79 s (15 mesures, 5 pages) ; 75e percentile 0,77 s | atteint |
| API courantes, P95 | ≤ 500 ms hors dépendances externes | 41 ms à 5 clients, 132 ms à 20, 332 ms à 50 (route la plus lente : devis) | atteint |
| Images | compression, formats, miniatures, chargement différé | à l'envoi, après l'antivirus, chaque photo publique reçoit deux dérivés WebP (400 et 1200 px de large, qualité 78, sans agrandissement) servis par `srcset` sur le site et en vignette sur mobile ; orientation appliquée et métadonnées retirées (coordonnées GPS) ; chargement différé sauf les 2 premières cartes, image principale prioritaire, dimensions fixées (CLS 0), décodage asynchrone ; JPEG/PNG/WebP de 10 Mo au plus, type réel contrôlé. Les photos envoyées avant cette version restent servies dans leur format d'origine | conforme |
| Capacité | tests progressifs, capacité documentée | ≈ 335 requêtes/s par processus, saturé dès 20 clients ; mise à l'échelle horizontale (API sans état) | documenté |
| Disponibilité | selon budget et hébergeur | proposition 99,5 %/mois (A-28) | à valider |

## Pages publiques (Lighthouse 13, profil mobile)

Profil par défaut de Lighthouse : 4G lente simulée (150 ms de latence, 1,6 Mbit/s), processeur ralenti 4×, écran mobile. Trois passages par page.

| Page | LCP (3 passages) | TBT max | CLS | Performance | Accessibilité | Bonnes pratiques | SEO |
|---|---|--:|--:|--:|--:|--:|--:|
| Accueil | 636 · 765 · 761 ms | 276 ms | 0 | 94–100 | 100 | 100 | 100 |
| Recherche | 783 · 760 · 762 ms | 135 ms | 0 | 99–100 | 100 | 100 | 100 |
| Annonce | 613 · 761 · 760 ms | 222 ms | 0 | 96–99 | 100 | 100 | 100 |
| Profil propriétaire | 615 · 757 · 758 ms | 116 ms | 0 | 99–100 | 100 | 100 | 100 |
| Connexion | 760 · 760 · 759 ms | 148 ms | 0 | 99–100 | 100 | 100 | 100 |

Corrigés pendant la mesure : contraste du bouton « S'inscrire » de l'en-tête, ordre des titres de la recherche, erreur 401 affichée dans la console des visiteurs anonymes, icône manquante (404).

L'environnement de référence reste à confirmer par le commanditaire (registre, §3) : une mesure sur un téléphone Android d'entrée de gamme, en 3G/4G réelle depuis Ouagadougou, avec l'hébergement retenu, complètera ces chiffres (CDN et distance au serveur ajoutent de la latence).

## API (charge progressive)

`node infra/perf/load.mjs --duration 15 --steps 5,20,50` : 8 routes courantes, publiques et authentifiées, en tourniquet ; limites de débit désactivées (`NODE_ENV=test`) pour mesurer la capacité brute.

| Route | P95 à 5 clients | P95 à 20 | P95 à 50 | Erreurs |
|---|--:|--:|--:|--:|
| GET /search | 34 ms | 99 ms | 236 ms | 0 |
| GET /search (filtres, tri) | 36 ms | 102 ms | 240 ms | 0 |
| GET /listings/:id | 33 ms | 91 ms | 208 ms | 0 |
| GET /categories | 11 ms | 31 ms | 71 ms | 0 |
| GET /listings/:id/availability | 13 ms | 39 ms | 101 ms | 0 |
| POST /bookings/quote | 41 ms | 132 ms | 332 ms | 0 |
| GET /users/me | 20 ms | 56 ms | 135 ms | 0 |
| GET /bookings | 18 ms | 47 ms | 106 ms | 0 |
| **Débit** | 260 req/s | 334 req/s | 337 req/s | |

Lecture : le processus est saturé vers 335 req/s (la latence croît ensuite avec la file d'attente, sans erreur). Au-delà, ajouter des instances de l'API (sans état) ; le P95 de 500 ms est tenu jusqu'à environ 75 clients simultanés par instance. Le devis est la route la plus coûteuse (disponibilité, règles de prix, commission).

## À refaire avant la mise en production

Sur l'infrastructure retenue, avec un volume réaliste (10 000 annonces, 100 000 réservations) : même script, en montant jusqu'à la saturation, et recherche géographique (PostGIS) avec rayon.
