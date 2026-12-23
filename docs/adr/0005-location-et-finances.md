# ADR 0005 — Location et finances

- Statut : accepté (23 décembre 2026)

## Contexte

Les lots 3 et 4 doivent empêcher toute double réservation, calculer les prix côté serveur et suivre l'argent sans pouvoir le perdre ni le compter deux fois, alors qu'aucun prestataire de paiement n'est encore sous contrat (A-13).

## Décisions

1. **Occupation des unités** : une ligne `asset_occupancies` par unité et période ; la contrainte d'exclusion PostgreSQL est la garantie finale. Le choix des unités libres se fait sous `FOR UPDATE SKIP LOCKED` pour que les demandes concurrentes ne s'attendent pas ; un conflit restant est rejoué jusqu'à 4 fois.
2. **Cycle unique** : les transitions sont décrites une fois dans `@fasorent/types` et appliquées avec un verrou optimiste (`version`). Tout changement d'état écrit un `booking_event` et un événement outbox dans la même transaction.
3. **Prix** : fonction pure, testée sur des cas chiffrés ; le détail est figé dans la réservation (`priceBreakdown`), avec les identifiants des règles de commission appliquées.
4. **Prestataires** : une interface, un adaptateur par prestataire. Le simulé est refusé hors développement et test. Les fonds sont supposés détenus par le prestataire agréé : aucun « portefeuille » FasoRent (A-17).
5. **Confirmation** : seul le serveur confirme, après `verify` auprès du prestataire. Le passage à `SUCCEEDED` est un `UPDATE … WHERE status IN (…)` : un seul gagnant, donc une seule série d'écritures, quel que soit le nombre de webhooks.
6. **Grand livre** : une écriture = un débit et un crédit du même montant ; l'équilibre tient par construction. La base refuse modification et suppression ; on corrige par contre-écriture exacte.
7. **Remboursement** : verrou sur la transaction, plafond au payé ; les écritures inverses suivent les comptes crédités à l'encaissement, frais de service en dernier.
8. **Versements** : le solde vient du grand livre ; une demande prend un verrou consultatif par titulaire ; la validation exige le rôle finance avec MFA et un autre agent que le demandeur.

## Conséquences

- Brancher un prestataire réel revient à écrire un adaptateur et ses tests de contrat.
- Les montants de prolongation et de commission sur paiement direct reposent sur des hypothèses listées dans `validations-externes.md`.
