# Lot 4 · Finances — note de livraison

- Date : 23 décembre 2026
- Feu vert : « Bon termine tous » (23 décembre 2026), en conversation. **À confirmer par écrit.**
- **Aucun prestataire réel n'est branché** : la décision A-13 (qui détient les fonds) et le contrat avec un prestataire agréé BCEAO sont attendus. Tout fonctionne avec un prestataire simulé, que staging et production refusent.

## Livré

| Élément | Où |
|---|---|
| Couche d'abstraction des prestataires (initialiser, vérifier, rembourser, verser, webhook, relevé) et adaptateur simulé | `apps/api/src/finance/provider.ts` |
| Paiement de la réservation, d'une prolongation ou de la caution : idempotent, confirmé seulement après vérification serveur ; chaque appel au prestataire journalisé | `finance/payments.service.ts` |
| Webhooks : corps brut signé (HMAC), enregistrés une fois par événement, rejeu ignoré, signature invalide → 401, montant divergent refusé, paiement tardif remboursé | idem |
| Paiement direct : déclaration avec preuve, confirmation par le propriétaire, commission due par lui (A-16) | idem |
| Remboursements partiels et complets, plafonnés au payé, automatiques à l'annulation ; frais de service remboursés en dernier | idem |
| Grand livre en partie double : prestataire (actif), dû propriétaire (passif), commission et frais (produits), cautions (passif) ; balance générale ; contre-écriture | `finance/ledger.service.ts` |
| Caution : séquestre chez le prestataire, retenue motivée (dommages ou retard), restitution du reste | `settleDeposit` |
| Revenus et versements : solde issu du grand livre, retenu jusqu'à la fin de la location, comptes masqués (numéro jamais stocké), demande sérialisée, validation finance avec MFA, auto-validation interdite | `finance/payouts.service.ts` |
| Rapprochement avec le relevé du prestataire : concordances et écarts enregistrés, résolution justifiée | idem |
| Règles de commission versionnées (l'ancienne est close, jamais modifiée) | `AdminFinanceController` |

## Critères de réception

| Critère | Résultat |
|---|---|
| REC-009 Paiements | `test/e2e/finance.e2e-spec.ts` : webhook valide, prématuré, invalide, rejoué ; idempotence ; montant divergent ; paiement tardif ; paiement direct ; remboursements plafonnés ; remboursement à l'annulation |
| REC-010 Commissions | e2e : versions de règle ; `test/db` : règles non modifiables |
| REC-011 Grand livre | e2e : répartition, immuabilité, contre-écriture, balance équilibrée, versement, rapprochement |
| REC-012 Caution | e2e : passif, retenue motivée, restitution |

État des tests : 42 unitaires, 91 e2e (12 pour le lot 4, 16 pour le lot 3), 9 tests de contraintes de base : tous verts.

## Écarts et points ouverts

- **A-13** (juriste, BCEAO) : bloque la mise en production des paiements. Le grand livre suppose que les fonds restent chez le prestataire agréé et que FasoRent n'en tient que la trace.
- **A-14** (caution) : séquestre si le prestataire le permet, sinon simple déclaration hors plateforme ; à valider.
- **A-15 / A-16 / A-18** (fiscal) : TVA à 0 en attendant l'avis ; commission sur paiement direct inscrite en créance, facturée au lot 6.
- **Commission et frais sur prolongation** : mêmes proportions que la réservation initiale.
- **Relevé du prestataire** : format réel à brancher avec le contrat.
