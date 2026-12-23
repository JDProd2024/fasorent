# Flux financiers

> Montants en unités mineures (XOF : le franc), entiers `BigInt` ; aucun flottant. Le grand livre est en **partie double** : chaque écriture débite un compte et en crédite un autre du même montant, elle est **immuable** (trigger en base) ; une correction est une contre-écriture.

**Point juridique bloquant (A-13)** : FasoRent ne doit pas détenir les fonds des locataires sans agrément. Le schéma visé : un prestataire agréé encaisse, conserve et reverse ; FasoRent ne touche que sa commission. Le compte `provider:<clé>:clearing` représente les fonds **chez le prestataire**, pas chez FasoRent.

## Comptes

| Clé | Nature | Sens |
|---|---|---|
| `provider:<clé>:clearing` | actif | fonds tenus par le prestataire de paiement |
| `owner:<id>:payable` | passif | dû au propriétaire (personne ou organisation) |
| `owner:<id>:receivable` | actif | commission due par un propriétaire payé en direct |
| `deposits:held` | passif | cautions encaissées en attente de restitution |
| `platform:commission` | produit | commission propriétaire |
| `platform:service_fee` | produit | frais de service locataire |
| `platform:subscriptions` | produit | abonnements professionnels |
| `platform:sponsoring` | produit | mises en avant |

## Écritures par opération

Exemple : location à 20 000 F, commission 10 % (2 000 F), frais de service 5 % (1 000 F), caution 50 000 F.

| Opération | Débit | Crédit | Montant | Origine |
|---|---|---|--:|---|
| Paiement confirmé (webhook vérifié) | clearing | owner:payable | 18 000 | PAYMENT |
| | clearing | platform:commission | 2 000 | COMMISSION |
| | clearing | platform:service_fee | 1 000 | COMMISSION |
| Caution encaissée | clearing | deposits:held | 50 000 | DEPOSIT |
| Caution restituée (remboursement au locataire) | deposits:held | clearing | 50 000 − retenue | REFUND |
| Caution retenue (décision motivée ou litige) | deposits:held | owner:payable | retenue | DEPOSIT |
| Remboursement (annulation) | comptes crédités au paiement, au prorata | clearing | selon barème | REFUND |
| Versement au propriétaire (approuvé) | owner:payable | clearing | montant | PAYOUT |
| Paiement direct au propriétaire (hors plateforme) | owner:receivable | platform:commission | commission | COMMISSION |
| Facture d'abonnement payée | clearing | platform:subscriptions | prix | PAYMENT |
| Facture de mise en avant payée | clearing | platform:sponsoring | prix | PAYMENT |
| Correction | inverse de l'écriture corrigée | | même montant | REVERSAL |

Total payé par le locataire : 21 000 F (+ caution). Le propriétaire reçoit 18 000 F.

## Garanties

- **Idempotence** : chaque intention (réservation, paiement, remboursement, versement) porte une clé ; rejouer la requête ne crée rien de plus. La file hors ligne du mobile réutilise la même clé.
- **Webhooks** : signature vérifiée sur le corps brut, événement enregistré une seule fois, état relu chez le prestataire avant écriture.
- **Montants calculés par le serveur** (devis, commission, remboursement), figés à la réservation (barèmes versionnés) ; jamais transmis par le client.
- **Séparation des tâches** : un versement ou un remboursement est approuvé par un agent financier sous MFA, différent du demandeur ; justification obligatoire, journal immuable.
- **Contrôles visibles** au tableau de bord du back-office : équilibre du grand livre, rapprochement des commissions (écritures `COMMISSION` contre commissions enregistrées sur les réservations).
- **Factures** : numérotation `FR-AAAA-000001` sans trou (séquence en base), facture figée à l'émission (trigger), suppression interdite.

## Rapprochement

Quotidien : relevé du prestataire (`statement`) comparé aux transactions ; tout écart ouvre une anomalie traitée par un agent (`reconciliation.manage`). Mensuel : export du grand livre vers le cabinet comptable (correspondance SYSCOHADA à valider, registre §2).
