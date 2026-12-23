# Validations externes attendues

Ce que l'équipe technique ne peut pas trancher seule. Pour chaque point : qui doit le valider, ce que le code fait en attendant, et ce qui reste bloqué. Mis à jour le 23 décembre 2026 (lots 1 à 9).

Légende de l'état du code : **Prêt** = le code applique déjà la proposition par défaut, la décision ne change qu'un réglage ; **Garde-fou** = le code refuse la fonction tant que la décision n'est pas prise ; **Bloqué** = rien ne peut partir en production sans elle.

## 1. Juriste (droit burkinabè, OHADA, UEMOA)

| Réf. | Question à trancher | En attendant, le code… | État | Bloque |
|---|---|---|---|---|
| A-13 | FasoRent peut-il encaisser puis reverser l'argent des locataires ? Sans agrément d'établissement de paiement (BCEAO), non (§14.3). Valider le schéma « prestataire agréé + paiement fractionné, FasoRent ne touche que sa commission ». | n'a aucun compte de fonds de tiers ; le grand livre trace des flux tenus par le prestataire | Bloqué | Mise en production des paiements (lot 4), EX-35 |
| A-17 | Le terme « Wallet » peut-il être utilisé ? Risque de qualification en monnaie électronique. | affiche « Revenus », simple vue du grand livre, aucun solde dépensable | Prêt | — |
| A-14 | Régime de la caution : qui la détient, dans quel délai la restituer, retenues admises et preuves exigées. | trace la caution déclarée, sa retenue motivée et sa restitution ; aucun encaissement par FasoRent | Garde-fou | Encaissement de cautions en ligne |
| A-02 | Liste fermée des catégories interdites et réglementées (drones et autorisation ANAC, véhicules, produits sanitaires, armes…). | refuse les catégories interdites ; garde les réglementées fermées (drapeau `catalog.regulated_categories`) ; « Drones » marqué réglementé par précaution | Garde-fou | Ouverture des catégories réglementées |
| A-22 | Niveau de signature électronique exigé pour les contrats de location (loi n° 045-2009/AN sur les services et transactions électroniques). Une acceptation horodatée avec code OTP et empreinte du contrat suffit-elle ? | signe par OTP SMS, horodate, conserve l'empreinte SHA-256 du document | Prêt | Valeur probante des contrats |
| §7.1 | Modèles de contrat de location par famille de catégories, clauses de responsabilité, assurance, état des lieux. | génère le contrat depuis un modèle versionné, aux clauses neutres marquées « à valider » | Bloqué | Jalon « modèles de contrat validés » |
| A-11 | Textes des trois politiques d'annulation (souple, modérée, stricte) au regard du droit de la consommation. | applique les barèmes par défaut, versionnés et figés à la réservation | Prêt | Textes publics |
| A-12 | Pénalité de retard (clause pénale) : montant et plafond admissibles. | calcule tarif journalier × jours de retard, plafonné ; montant proposé, jamais prélevé sans accord ou décision de litige | Prêt | — |
| A-21 | Obligations KYC et LBC-FT (directive UEMOA, CENTIF) : seuils d'identification, conservation, déclarations. | exige le téléphone pour tous et l'identité pour publier ; seuil de montant réglable, fixé par défaut à 500 000 F CFA ; conserve les pièces d'un dossier validé 10 ans (hypothèse LBC-FT) et celles d'un dossier refusé 90 jours, puis les purge (réglages `kyc.document_retention_days`, `kyc.refused_document_retention_days`) | Prêt | Seuils et durées définitifs |
| A-23 | Masquage des numéros avant confirmation de la réservation. | masque numéros et courriels dans les messages avant confirmation | Prêt | — |
| A-24 | Avis : modération, droit de réponse, diffamation, retrait. | publie en double aveugle (délai de 14 jours après la location) ; avis signalables et masquables par la modération, avec motif ; pas encore de droit de réponse | Prêt | — |
| A-25 | Contrat avec les partenaires de livraison et responsabilité en cas de perte. | traite le partenaire comme un compte à rôle, preuves de remise photographiées | Prêt | Ouverture de la livraison partenaire |
| §14.2 | Données personnelles (loi n° 001-2021/AN) : déclaration ou autorisation auprès de la CIL, durées de conservation (pièces d'identité, messages, journaux), transfert hors du pays selon l'hébergeur. | purge les documents d'identité à échéance, chiffre les pièces, journalise les accès | Bloqué | Jalon « conformité CIL », choix de l'hébergeur |
| §16 | CGU, CGV, politique de confidentialité, charte de modération, mentions légales. | sert des textes versionnés ; l'acceptation est horodatée à l'inscription | Bloqué | Mise en production |
| — | Statut de FasoRent (intermédiaire, hébergeur de contenus) et sa responsabilité sur les annonces et les biens. | — | Bloqué | Mise en production |
| §16 (site) | Textes publiés sur le site et l'application : conditions d'utilisation, confidentialité, FAQ (paiement, caution, litiges). | sert des pages marquées « projet en attente de validation » | Bloqué | Mise en production |
| §14.2 (cookies) | Le site n'utilise qu'un cookie technique (session, httpOnly) et aucun traceur publicitaire ni mesure d'audience : un bandeau de consentement est-il requis ? | aucun bandeau, aucun traceur | Prêt | — |
| §7.4 | Consentement aux notifications push et aux SMS d'information. | demande l'autorisation du téléphone avant tout push ; chaque canal se coupe dans les préférences | Prêt | — |
| LIC-1 | Licences tierces : `thirty-two` (licence absente du paquet, MIT déclarée en amont), libvips (LGPL-3.0, chargée dynamiquement), lightningcss (MPL-2.0, outil de build). Mentions à reproduire dans l'application. | inventaire généré (`docs/dependances.md`) ; aucune licence GPL/AGPL | Prêt | Écran « licences » des applications |

## 2. Fiscaliste et expert-comptable

| Réf. | Question à trancher | En attendant, le code… | État | Bloque |
|---|---|---|---|---|
| A-18 | TVA et autres taxes : sur la commission, sur les frais de service, sur la location ; redevable ; retenues à la source éventuelles sur les loyers. | a un moteur de taxes désactivé (taux 0, aucune ligne de taxe émise) | Garde-fou | Facturation définitive |
| A-15, A-16 | Facturation de la commission : qui la paie, mentions obligatoires, numérotation, éventuelle facture certifiée ; commission en paiement direct facturée chaque mois. | émet des factures numérotées sans trou, par série, figées à l'émission | Prêt | Mentions légales des factures |
| §6.5 | Correspondance entre le grand livre et le plan SYSCOHADA ; exports attendus par le cabinet. | tient un grand livre en partie double, immuable, avec comptes nommés ; export CSV | Prêt | Plan de comptes définitif |
| A-20 | Facturation des abonnements professionnels prépayés et du sponsoring : mentions obligatoires, TVA, facture certifiée éventuelle (FNE/SECeF). | émet une facture PDF par période prépayée et par mise en avant, série « FR-année-000001 », sans trou, figée à l'émission ; TVA 0 en attendant A-18 | Prêt | Mentions légales des factures |

## 3. Commanditaire (décisions métier)

| Réf. | Décision | Valeur appliquée par défaut |
|---|---|---|
| Annexe B étape 7 | Feu vert écrit pour les lots livrés | donné en conversation le 23 décembre 2026, à confirmer par écrit |
| A-01 | Périmètre du lancement commercial | lots 1 à 5, web et Android ; iOS et espace pro complet en seconde vague |
| §18.1, A-15 | Taux de commission et de frais de service par catégorie | 10 % propriétaire, 5 % frais de service locataire, réglables par catégorie et versionnés |
| A-09 | Délais | blocage 15 min, acceptation 24 h, paiement 2 h ; réglables par catégorie |
| A-21 | Seuil de montant déclenchant la vérification d'identité du locataire | 500 000 F CFA |
| A-03, A-04, A-07, A-08, A-10, A-19 | Unités, panier, granularité, priorité des tarifs, états, devises | appliqués comme proposé dans le doc d'ambiguïtés |
| A-26, A-27 | Hors ligne, langues nationales | cache et file d'envoi ; français seul au lancement |
| §8.3, §8.4 | Délais d'avis et de litige | avis : 14 jours après la fin de la location ; litige : 7 jours après la fin |
| §8.2 | Limites anti-spam de la messagerie | 20 nouvelles conversations par jour, 20 messages par minute |
| §8.2 | Canaux par événement (SMS payants) | SMS pour ce qui demande une action rapide (nouvelle réservation, confirmation, annulation, retard, litige, remboursement, versement) ; chacun peut couper un canal |
| A-20 | Prix des abonnements | Pro mensuel 15 000 F, Pro annuel 150 000 F, Agence mensuel 40 000 F (seed, modifiables en base) |
| A-20 | Offre gratuite d'une organisation sans abonnement | 10 annonces actives ; au-delà, PLAN_LIMIT_REACHED |
| §4.1 | Tarif et règles du sponsoring | 1 000 F/jour en tête de recherche, 2 000 F accueil, 750 F catégorie ; au plus 3 annonces sponsorisées en tête de la première page, uniquement si elles répondent à la recherche, toujours marquées |
| §9.1 | Import CSV | 1 000 lignes par fichier, annonces créées en brouillon (la modération reste obligatoire) |
| A-28 | Disponibilité et reprise | 99,5 % par mois, RPO 1 h, RTO 4 h, à confirmer avec l'hébergeur |
| §14.4 | Sauvegardes : fréquence, rétention, garde de la clé de déchiffrement | sauvegarde chiffrée toutes les heures (RPO 1 h) avec journaux WAL de l'hébergeur, rétention 30 jours, copie hors site sur un compte distinct ; clé privée age gardée hors ligne par deux personnes du commanditaire |
| §15.2 | Noms de domaine et sous-domaines | fasorent.bf (site), api.fasorent.bf, admin.fasorent.bf (back-office, accès restreint par IP ou VPN recommandé) |
| §10 | Identité des applications mobiles | nom « FasoRent », identifiant `bf.fasorent.app` (Android et iOS), icônes provisoires à remplacer par la charte |
| §15.1 | Environnement de référence pour la mesure du LCP | profil mobile Lighthouse (4G lente simulée, processeur ralenti 4×) ; à compléter par une mesure sur téléphone d'entrée de gamme à Ouagadougou |

## 4. Prestataires : choix, contrats et clés d'accès

Aucun n'est branché en production : chaque intégration passe par une interface, avec un adaptateur de test. Staging et production refusent de démarrer avec un adaptateur simulé.

| Besoin | Proposition (voir `docs/prestataires.md`) | Ce qu'il faut fournir |
|---|---|---|
| Paiement Mobile Money et cartes | questionnaire à CinetPay, Ligdicash, PayDunya, pawaPay ; un principal, un de secours | contrat, compte marchand, clés sandbox puis production, secret de webhook |
| SMS | agrégateur local ou international avec identifiant d'expéditeur enregistré | contrat, clé, enregistrement du nom d'expéditeur auprès des opérateurs |
| Vérification d'identité | Smile ID, revue manuelle en secours | contrat, clés |
| Stockage des médias | Cloudflare R2 (pas de frais de sortie) | compte, bucket, clés, domaine du CDN |
| Antivirus | clamd auto-hébergé à côté de l'API | rien à contracter |
| Hébergement | à choisir après mesure de latence depuis Ouagadougou et avis sur la résidence des données | compte, région |
| Notifications push | service push d'Expo (adaptateur livré, `PUSH_PROVIDER=expo`), relais vers Firebase Cloud Messaging et APNs | projet Firebase (clé FCM) et clé APNs déposées dans le compte Expo ; jeton d'accès Expo |
| E-mail transactionnel | fournisseur à choisir (simulation refusée en production) | contrat, domaine d'envoi (SPF, DKIM, DMARC), clé |
| Stockage hors site des sauvegardes | second compte de stockage objet, distinct de la production | compte, bucket avec verrouillage (object lock), clés en écriture seule |
| Observabilité | collecte des journaux JSON de l'API, métriques et alertes (§15.4) | outil choisi avec l'hébergeur |

## 5. Comptes et autorisations administratives

| Démarche | Pour |
|---|---|
| Compte Apple Developer de l'entreprise (numéro D-U-N-S requis) | publication iOS |
| Compte Google Play Console | publication Android |
| Agrément BCEAO, ou contrat avec un établissement agréé (A-13) | paiements |
| Déclaration ou autorisation CIL | données personnelles |
| Enregistrement du nom d'expéditeur SMS | SMS de vérification |
| Compte Expo (EAS) de l'entreprise : identifiant de projet, builds signés, push | builds Android/iOS installables (REC-023, REC-024), notifications push |
| Clés de signature Android (keystore) et certificats iOS, gardés par le commanditaire | publication et mises à jour des applications |
| Audit de sécurité externe (§14.1, EX-55) : test d'intrusion sur l'API, le site, le back-office et les applications | réception du lot 9 (REC-026) |
| Recette sur téléphones réels (Android d'entrée de gamme, iPhone) par le commanditaire | REC-023, REC-024 |
