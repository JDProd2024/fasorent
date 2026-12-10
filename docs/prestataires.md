# Comparatif des prestataires externes

Aucun prestataire ne peut être choisi sur dossier. Le critère décisif est l'agrément BCEAO et la capacité à reverser les fonds aux propriétaires au Burkina Faso sans que FasoRent les détienne (A-13). Seule une réponse écrite de chaque prestataire peut l'établir. Ce comparatif fixe la liste courte, les critères et les questions à leur envoyer.

Chiffres tirés de résultats de recherche du 10 décembre 2026. Les pages n'ont pas pu être relues depuis l'environnement de travail : tout montant est à confirmer par devis (§13.2).

## Critères éliminatoires

1. Agrément BCEAO comme établissement de paiement (Instruction n° 001-01-2024), ou adossement écrit à un établissement agréé.
2. Reversement par API vers Orange Money et Moov Money au Burkina Faso.
3. Webhooks signés, API de statut, remboursement partiel par API, sandbox séparée de la production.

Critères de classement ensuite : frais, délai de règlement, rapport de rapprochement, historique d'incidents, support local, couverture UEMOA pour l'expansion.

## Paiement : encaissement et reversement

| Prestataire | Encaissement au Burkina | Reversement au Burkina | Frais annoncés | Point d'attention |
| --- | --- | --- | --- | --- |
| CinetPay | Orange Money, Moov Money, Visa et Mastercard | API de transfert annoncée, non confirmée pour le Burkina | 3 % Mobile Money (page tarifaire) | Fraude de septembre 2025 en Côte d'Ivoire, au Togo et au Burkina ; plus de 1 M$ encore dus aux clients en février 2026 selon TechCabal |
| Ligdicash | Orange Money, Moov Africa (passerelle locale) | Non documenté dans les résultats | 2 à 3,5 %, règlement J+1 à J+3 (article tiers) | Burkina seul : ne couvre pas l'expansion |
| PayDunya | Orange Money, Moov Money | API de décaissement documentée pour le Sénégal et le Bénin seulement | 2 à 3,5 % selon pays (article tiers) | « DUNYA Digital Payment » citée parmi les agréés BCEAO en mai 2025 : lien avec PayDunya à confirmer |
| pawaPay | Tous les portefeuilles du Burkina annoncés | Décaissements Orange en cours d'activation | Non trouvé | Agrégateur panafricain, utile pour l'expansion |
| dLocal | Non étudié | Reversements vers Orange et Moov documentés | Non trouvé | Option de reversement si l'encaisseur n'en fait pas |

Proposition : envoyer le questionnaire à CinetPay, Ligdicash, PayDunya et pawaPay ; retenir un prestataire principal et un de secours. L'interface `PaymentProvider` permet d'en changer sans toucher au métier. CinetPay ne peut être retenu qu'avec une preuve écrite de la remédiation de l'incident de 2025.

## Questionnaire à envoyer aux prestataires de paiement

1. Numéro et date d'agrément BCEAO, ou nom de l'établissement agréé auquel vous êtes adossé.
2. Reversement par API vers Orange Money et Moov Money au Burkina Faso : disponibilité, frais, plafonds, délai.
3. Paiement fractionné ou reversement programmé pour une place de marché : FasoRent peut-il ne jamais détenir les fonds des locataires (A-13) ?
4. Blocage ou préautorisation d'un montant de caution (A-14).
5. Webhooks : signature, rejeu, ordre de livraison ; API de consultation de statut.
6. Remboursements partiels par API et délais.
7. Frais par moyen de paiement, délai de règlement, rapport de rapprochement quotidien.
8. Incidents de sécurité des 24 derniers mois et mesures prises ; conformité PCI DSS pour les cartes.

## SMS, e-mail et notifications

| Besoin | Option | Constat | Proposition |
| --- | --- | --- | --- |
| OTP par SMS | API SMS Orange Burkina | Forfaits en FCFA, payables en crédit de communication ; une source la dit limitée aux abonnés Orange, à vérifier | Canal de secours |
| OTP par SMS | Agrégateur international (Twilio, Sinch, sms.to, D7) | Trois opérateurs à couvrir : Orange, Moov (Onatel), Telecel ; couverture non confirmée officiellement | Canal principal après test d'acheminement sur les trois opérateurs |
| Notifications push | FCM (Android) et APNs (iOS) via Expo | Services standard des plateformes | Retenu |
| E-mail | Service transactionnel de l'hébergeur ou spécialisé | Non étudié en détail | Choisir avec l'hébergeur |

## Vérification d'identité

Smile ID annonce pour le Burkina Faso la carte nationale d'identité (ONI), la carte d'électeur (CENI) et le passeport, vérifiés par photo du document et selfie. Une connexion à la base nationale n'est pas confirmée.

Proposition : Smile ID pour les catégories réglementées et au-delà des seuils A-21, avec revue manuelle dans le back-office en secours.

## Hébergement et résidence des données

- AWS Afrique (Le Cap) : seule région AWS du continent, trois zones de disponibilité.
- AWS Local Zone Lagos : annoncée en 2023 pour une faible latence en Afrique de l'Ouest ; statut en 2026 à confirmer.
- Données personnelles : loi n° 001-2021, contrôlée par la CIL. Une source unique signale une loi n° 037-2026 qui la remplacerait ; non vérifiée.

Proposition : mesurer la latence depuis Ouagadougou vers Le Cap, Lagos et une région européenne, et obtenir l'avis juridique sur la résidence des données avant de choisir.

## Sources

Résultats de recherche consultés le 10 décembre 2026 ; pages non relues.

- [CinetPay — tarifs](https://cinetpay.com/pricing)
- [TechCabal — incident CinetPay](https://techcabal.com/2026/02/01/cinetpay-cyberattack/)
- [Ligdicash — opérateurs supportés](https://developers.ligdicash.com/reference/operateurs-supportes)
- [Kolonell — Ligdicash au Burkina](https://kolonell.com/en/blog/ligdicash-burkina-faso-payment-orange-moov-ouagadougou-2026)
- [Comparatif CinetPay, PayDunya, FedaPay…](https://revenus-sur-internet-sans-visage.com/blog/quel-agregateur-de-paiement-choisir-pour-son-business-en-afrique/)
- [PayDunya — API de décaissement (fiche Jentic)](https://jentic.com/apis/paydunya.com/paydunya-disbursement)
- [pawaPay — lancement au Burkina Faso](https://pawapay.io/blog/pawapay-live-in-burkina-faso)
- [dLocal — reversements au Burkina Faso](https://docs.dlocal.com/docs/burkina-faso-payouts)
- [BCEAO — Instruction n° 001-01-2024](https://bceao.int/sites/default/files/inline-files/Instruction-No001-01-2024_relative_aux_services_de_paiement_dans_l-UMOA.pdf)
- [BCEAO — liste des établissements de paiement agréés au 15 septembre 2025](https://www.bceao.int/fr/communique-presse/liste-des-etablissements-de-paiement-agrees-dans-lumoa-au-15-septembre-2025)
- [Osiris — fintechs agréées par la BCEAO](https://www.osiris.sn/paiements-numeriques-dans-l-umoa-11-fintech-deja-agreees-par-la-bceao.html)
- [Orange Developer — API SMS Burkina Faso](https://developer.orange.com/apis/sms-bf/pricing)
- [D7 Networks — SMS au Burkina Faso](https://d7networks.com/sms/burkina-faso/)
- [Smile ID — Burkina Faso](https://usesmileid.com/countries/burkina-faso)
- [AWS — région Afrique (Le Cap)](https://aws.amazon.com/blogs/aws/now-open-aws-africa-cape-town-region)
- [Connecting Africa — Local Zone de Lagos](https://connectingafrica.com/cloud-networking/lagos-launches-first-aws-local-zone-in-africa)
- [DLA Piper — protection des données au Burkina Faso](https://www.dlapiperdataprotection.com/?c=BF&t=law)
