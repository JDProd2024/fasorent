# Matrice de traçabilité — FasoRent V1.0

Source : `docs/tracabilite.csv` (Annexe A de FASORENT-SPEC-001). Statuts : **Testé** = test automatisé en place ; **Conçu** = structure de données prête, test à écrire ; **À faire** ; **Bloqué** = décision attendue.

| ID | Exigence | § | Modules | Lot | Test minimal | REC | Statut | Preuve |
|---|---|---|---|---|---|---|---|---|
| EX-01 | Inscription, connexion, OTP téléphone, sessions rotatives | §2, §8.1, §14.1 | Auth, Users, Verification | 1 | E2E inscription → OTP → connexion ; rejeu d'un jeton de rafraîchissement refusé | REC-001 | Testé | test/e2e/auth.e2e-spec.ts : parcours REC-001, OTP (essais, expiration, renvoi), rotation et rejeu du jeton, mot de passe oublié, verrouillage |
| EX-02 | MFA obligatoire pour les comptes sensibles | §14.1 | Auth, Permissions | 1 | Admin sans MFA refusé sur une route sensible | REC-026 | Testé | test/e2e/access.e2e-spec.ts : rôle admin sans MFA → MFA_ENROLLMENT_REQUIRED ; connexion TOTP ; code rejoué refusé |
| EX-03 | RBAC + organisation + propriété, contrôlés côté serveur | §2 | Permissions | 1 | Accès à la ressource d'un autre utilisateur → 403 sur chaque route | REC-002 | Testé | test/e2e/access.e2e-spec.ts : 401/403 par rôle, appartenance (non-membre → 404 pour ne pas révéler l'existence), propriété des sessions ; propriété des annonces et réservations aux lots 2-3 |
| EX-04 | Un même compte locataire et propriétaire | §2 | Users | 1 | Un compte publie une annonce et en loue une autre | REC-002 | Conçu | schema.prisma : bookings (renter/owner) |
| EX-05 | Rôles plateforme, dont Analyste | §9.3, A-05 | Permissions, Admin | 1 | Matrice rôle × permission testée de bout en bout | REC-002 | Testé | test/e2e/access.e2e-spec.ts : matrice des 7 rôles × permissions et MFA, depuis @fasorent/types |
| EX-06 | Catégories administrables sans redéploiement | §3.2 | Categories, Admin | 2 | Créer une catégorie puis publier une annonce sans redéploiement | REC-003 | Conçu | schema.prisma : categories |
| EX-07 | Attributs dynamiques typés | §3.3 | Attributes, Listings | 2 | Attribut obligatoire manquant → 422 ; filtre sur attribut filtrable | REC-003 | Conçu | schema.prisma : category_attributes |
| EX-08 | Catégories traduites | §3.2, §10.5 | Categories | 2 | Catégorie en fr et en ; repli sur fr | REC-025 | Conçu | schema.prisma : category_translations |
| EX-09 | Structure d'annonce et médias | §3.4, A-06 | Listings, Media | 2 | Publication avec photos ; limites de taille et de nombre | REC-004 | Conçu | schema.prisma : listings |
| EX-10 | Statuts et modération des annonces | §3.5 | Listings, Admin | 2 | Transitions interdites rejetées ; annonce suspendue non réservable | REC-004 | Conçu | schema.prisma : ListingStatus |
| EX-11 | Catégories interdites ou réglementées | §3.5, A-02 | Categories, Verification | 2 | Catégorie interdite non publiable ; réglementée exige une vérification | REC-004 | Conçu | schema.prisma : RegulationLevel |
| EX-12 | Unités physiques et inventaire | §3.6 | Inventory | 2 | Annonce à 3 unités : 3 réservations simultanées acceptées, la 4e refusée | REC-019 | Conçu | schema.prisma : assets |
| EX-13 | Maintenance des unités | §3.6 | Inventory, Availability | 2 | Unité en maintenance non réservable | REC-006 | Conçu | schema.prisma : maintenance_records |
| EX-14 | Recherche et filtres | §4.1 | Search, Geolocation | 2 | Mot-clé sans accents, rayon, prix, dates, attribut | REC-005 | Testé | test/db : recherche plein texte et géolocalisation (partiel) |
| EX-15 | Contenu sponsorisé signalé | §4.1 | Search, Promotions | 7 | Un résultat sponsorisé porte toujours son marqueur | REC-005 | Conçu | schema.prisma : sponsored_listings |
| EX-16 | Calendrier et disponibilités récurrentes | §4.2 | Availability | 3 | Réservation hors plage récurrente refusée ; délai de préparation appliqué | REC-006 | Conçu | schema.prisma : availability_rules |
| EX-17 | Aucune double réservation | §4.5 | Availability, Booking | 3 | 20 demandes concurrentes sur la même unité → 1 succès | REC-006 | Testé | test/db : REC-006 |
| EX-18 | Blocage temporaire avec expiration | §4.5, A-09 | Booking, Worker | 3 | Blocage expiré libéré ; une occupation libérée ne bloque plus | REC-006 | Testé | test/db : HOLD expiré (base) ; libération par le worker à tester |
| EX-19 | Tarifs horaires, saisonniers, dégressifs, personnalisés | §4.3, A-08 | Pricing | 3 | Jeu de cas chiffrés documentés selon la priorité A-08 | REC-007 | À faire |  |
| EX-20 | Prix calculé par le serveur et détaillé | §4.4 | Pricing, Booking | 3 | Prix envoyé par le client ignoré ; somme du détail = total | REC-007 | Conçu | schema.prisma : bookings.priceBreakdown |
| EX-21 | Caution hors chiffre d'affaires | §4.4 | Pricing, Ledger | 4 | Aucune caution dans les comptes de revenu | REC-012 | Conçu | schema.prisma : deposits |
| EX-22 | Cycle et statuts de réservation | §5.1, §5.2, A-10 | Booking | 3 | Chaque transition autorisée passe ; chaque transition interdite est rejetée | REC-008 | Conçu | schema.prisma : BookingStatus |
| EX-23 | Modes instantané, sur demande, vérifié | §5.2 | Booking | 3 | Chaque mode suit son parcours | REC-008 | Conçu | schema.prisma : BookingMode |
| EX-24 | Annulation et politiques versionnées | §5.3, A-11 | Booking, Payments | 3 | Remboursement selon la version acceptée même après changement de politique | REC-008 | Conçu | schema.prisma : cancellation_policy_versions (ajout seul) |
| EX-25 | Prolongation avec revérification | §5.3 | Booking, Availability | 3 | Prolongation en conflit refusée ; montant recalculé | REC-008 | Conçu | schema.prisma : booking_extensions |
| EX-26 | Mobile Money et cartes via une couche d'abstraction | §6.1, §6.2 | Payments, Providers | 4 | Adaptateur sandbox : initialize, verify, refund, status | REC-009 | À faire |  |
| EX-27 | Paiement direct déclaré | §6.1 | Payments | 4 | Paiement direct sans prestataire ; preuve et confirmation exigées | REC-009 | Testé | test/db : §6.1 (base) ; parcours preuve à tester |
| EX-28 | Confirmation côté serveur et webhooks authentifiés | §6.3 | Payments | 4 | Webhook valide, invalide, répété, retardé | REC-009 | Conçu | schema.prisma : payment_webhooks (eventId unique) |
| EX-29 | Idempotence, pas de double débit | §6.3 | Payments, API | 4 | Même Idempotency-Key envoyée deux fois → un seul paiement | REC-009 | Conçu | schema.prisma : idempotency_keys |
| EX-30 | Remboursements complets et partiels | §6.3 | Payments, Ledger | 4 | Partiel puis solde ; dépassement du montant payé refusé | REC-009 | Conçu | schema.prisma : refunds |
| EX-31 | Commission par catégorie, versionnée | §6.4 | Commission | 4 | Calcul avec deux catégories et deux versions ; modification d'une règle refusée | REC-010 | Testé | test/db : REC-010 |
| EX-32 | Grand livre en partie double, immuable | §6.5 | Ledger | 4 | Modification et suppression refusées ; contre-écriture exacte | REC-011 | Testé | test/db : REC-011 |
| EX-33 | Cautions suivies séparément | §6.6, A-14 | Deposits | 4 | Encaissement, retenue autorisée, restitution | REC-012 | Conçu | schema.prisma : deposits |
| EX-34 | Versements et soldes rapprochés | §6.6 | Payouts, Ledger | 4 | Versement = solde dû ; écart de rapprochement signalé | REC-011 | Conçu | schema.prisma : payouts |
| EX-35 | Pas de détention de fonds sans agrément | §6.6, §14.3, A-13 | Payments, juridique | 4 | Avis juridique et schéma de flux des fonds validés | — | Bloqué | Décision A-13 attendue |
| EX-36 | Contrats générés, versionnés, signés | §7.1 | Contracts | 3 | Générer, accepter avec OTP, archiver ; empreinte vérifiée | REC-013 | Conçu | schema.prisma : contract_versions |
| EX-37 | Remise et restitution avec preuves | §7.2 | Handover | 3 | Constats initial et final avec photos et validations | REC-014 | Conçu | schema.prisma : handovers |
| EX-38 | Livraison en trois modes | §7.3 | Delivery | 3 | Chaque mode de bout en bout avec preuve de remise | REC-015 | Conçu | schema.prisma : deliveries |
| EX-39 | Vérification d'identité et d'entreprise | §8.1 | Verification | 5 | Statuts §8.1 ; document jamais servi publiquement | REC-001 | Conçu | schema.prisma : verifications |
| EX-40 | Messagerie privée, signalement, blocage | §8.2, A-23 | Messaging | 5 | Non-membre → 403 ; numéro masqué avant confirmation | REC-016 | Conçu | schema.prisma : conversations |
| EX-41 | Notifications multicanal | §8.2 | Notifications | 5 | Un événement → canaux selon préférences ; aucun doublon | REC-016 | Conçu | schema.prisma : notifications (unique par événement et canal) |
| EX-42 | Avis liés à une location terminée | §8.3, A-24 | Reviews | 5 | Avis sur réservation non terminée refusé ; publication en double aveugle | REC-017 | Conçu | schema.prisma : reviews |
| EX-43 | Litiges avec preuves immuables | §8.4 | Disputes | 5 | Ouvrir, joindre une preuve, décider, notifier ; preuve non modifiable | REC-018 | Conçu | schema.prisma : dispute_evidence (ajout seul) |
| EX-44 | Espace pro : organisation, membres, agences | §9.1 | Organizations, Inventory | 6 | Membre restreint à son agence | REC-019 | Conçu | schema.prisma : organization_members |
| EX-45 | Import/export CSV, rapports PDF | §9.1 | Analytics, Listings | 6 | Import de 100 annonces avec erreurs signalées ligne par ligne | REC-019 | À faire |  |
| EX-46 | Abonnements et factures | §9.1, A-20 | Subscriptions | 6 | Prépaiement, expiration, facture numérotée | REC-019 | Conçu | schema.prisma : subscriptions |
| EX-47 | Back-office complet | §9.2 | Admin | 7 | Parcours de chaque rôle administratif | REC-020 | À faire |  |
| EX-48 | Journal d'administration | §9.4 | Audit | 7 | Chaque action admin journalisée et non modifiable | REC-020 | Conçu | admin_actions (ajout seul) écrit à chaque action admin du lot 1, avec justification ; écran back-office au lot 7 |
| EX-49 | Statistiques réconciliées | §9.1, §15.4 | Analytics | 7 | Indicateurs financiers égaux au grand livre | REC-021 | À faire |  |
| EX-50 | Site web responsive | §10.1 | apps/web | 8 | Parcours Playwright mobile et bureau | REC-022 | À faire |  |
| EX-51 | Applications Android et iOS | §10.1 | apps/mobile | 8 | Builds installables ; parcours E2E | REC-023 / REC-024 | À faire |  |
| EX-52 | Connexion instable | §10.1, A-26 | apps/mobile | 8 | Hors ligne : file d'envoi rejouée sans doublon | REC-023 | À faire |  |
| EX-53 | Multi-pays, devises, langues | §1.3, §10.5 | Localization | 1 | Créer un pays et une devise sans modifier les montants historiques | REC-025 | Conçu | schema.prisma : countries |
| EX-54 | Confidentialité et conservation | §14.2 | Verification, Media | 5 | Purge des documents d'identité à échéance | REC-026 | Conçu | schema.prisma : verification_documents.purgeAfter |
| EX-55 | Sécurité applicative | §14.1 | transverse | 9 | Audit sans vulnérabilité critique ouverte | REC-026 | À faire | Lot 1 : Argon2id, limites de débit, helmet, CORS restrictif, audit pnpm en CI ; audit externe au lot 9 |
| EX-56 | Performance | §15.1 | transverse | 9 | LCP ≤ 2,5 s ; API P95 ≤ 500 ms | REC-027 | À faire |  |
| EX-57 | Sauvegarde et restauration | §14.4 | infra | 9 | Restauration démontrée | REC-028 | À faire |  |
| EX-58 | Documentation et livrables | §16.1 | — | 9 | Livrables remis et vérifiés | REC-029 | À faire |  |
