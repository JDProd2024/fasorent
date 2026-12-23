# Lot 3 · Location — note de livraison

- Date : 23 décembre 2026
- Feu vert : « Bon termine tous » (23 décembre 2026), en conversation. **À confirmer par écrit**, comme pour les lots précédents.

## Livré

| Élément | Où |
|---|---|
| Moteur de prix A-08 : personnalisé > saisonnier > base, puis la meilleure remise dégressive ou longue durée ; prorata par jour UTC, arrondi au franc par ligne | `apps/api/src/bookings/pricing.ts` |
| Devis et réservation : unités bloquées sous verrou (`FOR UPDATE SKIP LOCKED`) et contrainte d'exclusion, idempotence (`Idempotency-Key`), modes instantané, sur demande et vérifié, seuil d'identité A-21 | `bookings.service.ts`, `common/idempotency.service.ts` |
| Cycle partagé avec les clients (`BOOKING_TRANSITIONS`), journal `booking_events`, verrou optimiste, événements outbox | `packages/types/src/booking.ts` |
| Expirations A-09 et retards par tâche périodique (`JOBS_ENABLED`, une seule instance) | `bookings/jobs.service.ts` |
| Annulation selon la version de politique acceptée ; prolongation revérifiée et recalculée | `bookings.service.ts` |
| Numéros de téléphone masqués jusqu'à la confirmation (A-23) | `render()` |
| Contrat PDF déterministe, empreinte SHA-256, signature par code SMS des deux parties, altération détectée ; bandeau « modèle non validé » tant que le juriste n'a pas approuvé le modèle | `apps/api/src/contracts` |
| Constats de remise et de restitution avec photos privées (`EVIDENCE`), validation par l'autre partie, pénalité de retard (A-12, 7 jours maximum) | `bookings/handovers.service.ts` |
| Livraison : retrait, propriétaire, partenaire (rôle `delivery_partner`) ; preuve obligatoire ; zones de livraison | `handovers.service.ts`, `calendar.service.ts` |
| Calendrier : plages récurrentes, règles de prix, saisons, disponibilité publique par jour | `bookings/calendar.service.ts` |
| Référentiel créé s'il manque : 3 politiques (souple, modérée, stricte), commissions BF 10 % / 5 %, seuil KYC 500 000 F, modèle de contrat | `scripts/booking-seed.ts` |
| Migration `location` : pénalité de retard, message du locataire, `EVIDENCE` toujours privé (contrainte) | `apps/api/prisma/migrations` |

## Critères de réception

| Critère | Résultat |
|---|---|
| REC-006 Disponibilité | `test/e2e/booking.e2e-spec.ts` : 3 unités / 4 demandes simultanées, maintenance, annonce suspendue, plages et préparation, blocage expiré libéré ; `test/db` : 20 demandes concurrentes → 1 succès |
| REC-007 Prix serveur | `src/bookings/pricing.spec.ts` (11 cas chiffrés) ; e2e : montant client refusé, détail = total |
| REC-008 Cycle | e2e : sur demande, refus, vérifié, auto-réservation, annulation versionnée, prolongation |
| REC-013 Contrat | e2e : génération, signature OTP, empreinte, altération détectée |
| REC-014 Remise | e2e : constats avec photos, validations croisées, retard facturé |
| REC-015 Livraison | e2e : propriétaire, partenaire, retrait, preuve, réception |

## Écarts et points ouverts

- **Modèle de contrat** : texte provisoire en 10 articles, marqué non validé sur chaque PDF jusqu'à l'approbation du juriste (§7.1).
- **Politiques d'annulation, délais A-09, pénalité A-12** : valeurs proposées, à confirmer par le commanditaire (voir `validations-externes.md`).
- **Notifications** des étapes (acceptation, rappel, retard) : émises dans l'outbox, envoyées au lot 5.
