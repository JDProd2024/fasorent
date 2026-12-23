# Lot 5 · Confiance — note de livraison

- Date : 23 décembre 2026
- Feu vert : « Bon termine tous » (23 décembre 2026), en conversation. **À confirmer par écrit.**

## Livré

| Élément | Où |
|---|---|
| Messagerie privée : conversation par annonce ou par réservation, membres seuls (403 sinon), non-lus, pièces jointes privées, blocage, anti-spam | `apps/api/src/messaging` |
| Masquage des numéros, courriels et liens WhatsApp/Telegram tant qu'aucune réservation ferme ne lie les deux personnes (A-23) ; l'original n'est pas conservé | `messaging/mask.ts` |
| Notifications : consommateur de l'outbox, 24 types d'événements, interne + push + SMS + e-mail selon les préférences, aucun doublon (unicité en base), auteur de l'action non notifié | `apps/api/src/notifications` |
| Avis : après location terminée, un par sens, double aveugle, publication en fin de délai (14 jours), notes publiques par utilisateur et par annonce | `trust/reviews.service.ts` |
| Signalements : annonces, comptes, messages, avis ; file triée, décisions motivées (classer, masquer, suspendre, avertir) avec action de modération et journal ; suspension de compte réservée à `users.suspend` | `trust/reports.service.ts` |
| Litiges : ouverture (réservation → DISPUTED), preuves avec empreinte et immuables, échanges, notes internes, agent assigné, demande d'information, décision motivée, remboursement et règlement de caution | `trust/disputes.service.ts` |
| Vérification : dépôt du dossier, file de revue, consultation journalisée, conservation et purge à échéance, expiration | `trust/kyc.service.ts` |
| Tâches périodiques : publication des avis, purge KYC, envoi des notifications | `bookings/jobs.service.ts` |

## Critères de réception

| Critère | Résultat |
|---|---|
| REC-016 Messagerie et notifications | `test/e2e/trust.e2e-spec.ts` : 403 non-membre, masquage puis levée, blocage, anti-spam ; notifications selon préférences, sans doublon après retraitement |
| REC-017 Avis | même fichier : avis avant la fin refusé, tiers, doublon, double aveugle, fin de délai, signalement et masquage |
| REC-018 Litiges | même fichier : preuves immuables (base), notes internes, demande d'information, décision motivée, remboursement |
| REC-001 (complément) | même fichier : dossier d'identité privé, revue journalisée, purge |

État des tests : 50 unitaires, 99 e2e (8 pour le lot 5), 9 tests de contraintes de base : tous verts.

## Écarts et points ouverts

- **Prestataires push et e-mail** : interface prête, envoi simulé ; FCM/APNs et un fournisseur d'e-mail à choisir. WhatsApp (intégration officielle) non branché.
- **Prestataire KYC** (Smile ID proposé) : la revue manuelle reste le secours.
- **Durées de conservation** (10 ans pour un dossier validé, 90 jours pour un refus) : hypothèses à faire valider (A-21, §14.2, CIL).
- **Droit de réponse aux avis** (A-24) : non prévu à ce stade.
- **Anti-spam** : limites simples par compte ; détection de contenus (liens, mots-clés) à ajouter si nécessaire.
