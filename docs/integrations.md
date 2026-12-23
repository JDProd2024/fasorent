# Intégrations avec les prestataires

Chaque prestataire est derrière une interface de l'API, avec un adaptateur de test. En `staging`/`production`, la configuration refuse les adaptateurs simulés. Choix et critères : `prestataires.md` ; contrats et clés à fournir : `validations-externes.md` §4.

| Domaine | Interface (apps/api/src) | Adaptateurs livrés | Variable | À brancher |
|---|---|---|---|---|
| Paiement Mobile Money / carte | `finance/provider.ts` (`PaymentProviderAdapter`) | `sandbox` (simulateur : USSD, webhook signé HMAC, échecs, délais) | `PAYMENT_PROVIDER` | adaptateur du prestataire retenu (A-13) |
| SMS (OTP, alertes) | `sms/sms.sender.ts` | `console` | `SMS_PROVIDER` | agrégateur avec nom d'expéditeur enregistré |
| Push | `notifications/senders.ts` | `console`, **`expo`** (service push d'Expo → FCM/APNs, retrait des appareils morts) | `PUSH_PROVIDER`, `EXPO_ACCESS_TOKEN` | projet Firebase + clé APNs dans le compte Expo |
| E-mail | `notifications/senders.ts` | `console` | `EMAIL_PROVIDER` | fournisseur transactionnel (SPF/DKIM/DMARC) |
| Stockage des médias | `media/storage.ts` (`ObjectStorage`) | `local` (URL signées imitant S3), **`s3`** (S3, R2, MinIO : URL présignées) | `STORAGE_DRIVER`, `S3_*` | compte et bucket |
| Antivirus | `media/scanner.ts` | `none`, **`clamav`** (clamd, INSTREAM) | `MEDIA_SCANNER`, `CLAMAV_*` | conteneur clamd à côté de l'API |
| Vérification d'identité | `trust/kyc.service.ts` | revue manuelle au back-office | — | Smile ID (ou autre) en complément |

## Paiement : contrat attendu d'un adaptateur

1. `initialize(input)` : crée le paiement chez le prestataire, renvoie la référence et les instructions (`ussd` ou `redirect`).
2. `parseWebhook(headers, rawBody)` sur `POST /api/v1/payments/webhooks/:provider` : signature vérifiée sur le corps brut **avant** toute lecture, idempotence par identifiant d'événement ; l'état final est relu chez le prestataire (`verify`) avant toute écriture au grand livre.
3. `refund`, `payout` (avec clé d'idempotence) : appelés seulement après approbation (agent financier sous MFA, jamais le demandeur).
4. `statement(from, to)` : relevé du prestataire pour le rapprochement (`reconciliation.manage`).
5. `supportsEscrow` : indique si le prestataire peut tenir les fonds jusqu'à la remise (schéma visé par A-13).

## Push : chaîne complète

Application mobile → autorisation de l'utilisateur → jeton Expo (`getExpoPushTokenAsync`, identifiant de projet EAS) → `POST /api/v1/push-devices` → l'API envoie par `https://exp.host/--/api/v2/push/send` (lots de 100) → Expo relaie vers FCM (Android) ou APNs (iOS). Un appareil désinstallé (`DeviceNotRegistered`) est retiré. Sans identifiant de projet, l'application n'enregistre rien et les messages importants partent par SMS.

## Client typé

`packages/api-client` est généré depuis le contrat OpenAPI de l'API (`openapi.json` → `schema.d.ts`) et partagé par le site, le back-office et l'application mobile : un chemin, un paramètre ou un corps qui n'existe plus dans l'API casse la compilation des clients. La CI régénère le client et refuse toute différence.
