# Inventaire des dépendances et licences

> Généré par `node scripts/docs-licenses.mjs` (dépendances de production, toutes applications). Ne pas modifier à la main.

## Licences (710 paquets)

| Licence | Paquets | Remarque |
|---|--:|---|
| MIT | 586 |  |
| Apache-2.0 | 61 |  |
| ISC | 26 |  |
| BSD-2-Clause | 9 |  |
| BSD-3-Clause | 8 |  |
| BlueOak-1.0.0 | 4 |  |
| MPL-2.0 | 3 | lightningcss (outil de compilation CSS) : copyleft au niveau du fichier, non modifié, non distribué dans le code de l’application. |
| LGPL-3.0-or-later | 2 | libvips, chargée dynamiquement par sharp (optimisation d’images de Next.js) : usage permis sans contaminer le code ; conserver la mention de licence. |
| Unlicense | 2 |  |
| 0BSD | 2 |  |
| Python-2.0 | 1 |  |
| PSF-2.0 | 1 |  |
| CC-BY-4.0 | 1 | caniuse-lite (données de compatibilité navigateurs, outil de build) : attribution. |
| (MIT OR Apache-2.0) | 1 |  |
| (BSD-3-Clause OR GPL-2.0) | 1 | node-forge : double licence, retenue sous BSD-3-Clause. |
| Unknown | 1 | thirty-two 1.0.2 (encodage base32 du TOTP, via otplib) : licence MIT déclarée dans le dépôt d’origine, absente du paquet. À confirmer par le juriste (docs/validations-externes.md, LIC-1). |
| (MIT OR CC0-1.0) | 1 |  |

Aucune licence GPL/AGPL imposant la publication du code de FasoRent n’est utilisée.

## Dépendances directes par application

### @fasorent/admin

Back-office FasoRent (Next.js), distinct du site public : modération, vérifications, litiges, finances, statistiques, journal

| Paquet | Version | Licence |
|---|---|---|
| next | ^16.0.0 | MIT |
| react | ^19.2.0 | MIT |
| react-dom | ^19.2.0 | MIT |
| server-only | ^0.0.1 | MIT |

### @fasorent/api

API FasoRent (NestJS) — /api/v1

| Paquet | Version | Licence |
|---|---|---|
| @aws-sdk/client-s3 | ^3.1196.0 | Apache-2.0 |
| @aws-sdk/s3-request-presigner | ^3.1196.0 | Apache-2.0 |
| @nestjs/common | ^11.1.6 | MIT |
| @nestjs/core | ^11.1.6 | MIT |
| @nestjs/platform-express | ^11.1.6 | MIT |
| @nestjs/swagger | ^11.2.0 | MIT |
| @nestjs/throttler | ^6.4.0 | MIT |
| @prisma/client | ^6.19.3 | Apache-2.0 |
| argon2 | ^0.44.0 | MIT |
| class-transformer | ^0.5.1 | MIT |
| class-validator | ^0.14.2 | MIT |
| helmet | ^8.1.0 | MIT |
| image-size | ^2.4.0 | MIT |
| jsonwebtoken | ^9.0.2 | MIT |
| libphonenumber-js | ^1.12.24 | MIT |
| otplib | ^12.0.1 | MIT |
| prisma | ^6.19.3 | Apache-2.0 |
| reflect-metadata | ^0.2.2 | Apache-2.0 |
| rxjs | ^7.8.2 | Apache-2.0 |
| sharp | 0.35.6 | Apache-2.0 |
| zod | ^4.1.12 | MIT |

### @fasorent/mobile

Application mobile FasoRent (Android et iOS, Expo) : recherche, réservation, messages avec envoi différé hors ligne

| Paquet | Version | Licence |
|---|---|---|
| @react-native-async-storage/async-storage | 2.2.0 | MIT |
| @react-native-community/netinfo | 12.0.1 | MIT |
| expo | ~58.1.5 | MIT |
| expo-constants | ~58.0.16 | MIT |
| expo-linking | ~58.0.18 | MIT |
| expo-notifications | ~58.1.12 | MIT |
| expo-router | ~58.1.2 | MIT |
| expo-secure-store | ~58.0.4 | MIT |
| expo-status-bar | ~58.0.6 | MIT |
| react | 19.3.0 | MIT |
| react-native | 0.88.2 | MIT |
| react-native-safe-area-context | ~5.11.1 | MIT |
| react-native-screens | ~4.31.0 | MIT |

### @fasorent/web

Site web responsive FasoRent (Next.js) : pages publiques, espace locataire, propriétaire et professionnel

| Paquet | Version | Licence |
|---|---|---|
| next | ^16.0.0 | MIT |
| react | ^19.2.0 | MIT |
| react-dom | ^19.2.0 | MIT |
| server-only | ^0.0.1 | MIT |

### @fasorent/api-client

Client HTTP typé de l'API FasoRent, généré depuis le contrat OpenAPI (web, back-office, mobile)

| Paquet | Version | Licence |
|---|---|---|
| openapi-fetch | ^0.14.0 | MIT |

### @fasorent/config



| Paquet | Version | Licence |
|---|---|---|
| @eslint/js | ^9.37.0 | MIT |
| typescript-eslint | ^8.46.0 | MIT |

## Suivi

- `pnpm audit --prod --audit-level high` bloque l’intégration continue ; exception documentée dans docs/securite.md.
- Mise à jour mensuelle des dépendances (docs/maintenance.md).
