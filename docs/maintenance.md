# Exploitation et maintenance

## Sauvegardes et reprise (§14.4, REC-028)

| Élément | Dispositif | Objectif |
|---|---|---|
| Base PostgreSQL | sauvegarde continue de l'hébergeur (WAL, restauration à l'instant T) **et** `infra/backup/backup.sh` toutes les heures : `pg_dump` chiffré avec age, empreinte SHA-256, copie sur un compte de stockage distinct (verrouillage des objets), rétention 30 jours | RPO 1 h |
| Médias | bucket versionné, réplication vers une seconde région | RPO 24 h |
| Secrets | gestionnaire de secrets de l'hébergeur, export chiffré hors ligne | — |
| Reprise | `infra/backup/restore.sh` vers une base neuve, contrôles automatiques, bascule de `DATABASE_URL` | RTO 4 h |

La clé **privée** age ne se trouve jamais sur les serveurs : seule la clé publique (`AGE_RECIPIENT`) sert à chiffrer. Elle est gardée hors ligne par deux personnes du commanditaire.

### Restauration démontrée (23 décembre 2026)

```
$ AGE_RECIPIENT=age1… BACKUP_DIR=… infra/backup/backup.sh
Sauvegarde : fasorent-20261223T143220Z.dump.age (316K)
$ AGE_IDENTITY=key.txt TARGET_DATABASE_URL=…/fasorent_restore infra/backup/restore.sh fasorent-….dump.age
Empreinte vérifiée.
Restauration terminée en 1 s.
migrations appliquées : 8 · utilisateurs : 27 · annonces : 33 · réservations : 11
écritures invalides : 0 · journal d'audit : 210            (identique à la base source)
$ prisma migrate status  →  Database schema is up to date!
Archive altérée d'un octet → « Empreinte différente : archive altérée », restauration refusée.
```

**Test de restauration mensuel** : restaurer la dernière sauvegarde de production dans une base isolée, lancer `restore.sh` (contrôles), consigner durée et résultat.

## Tâches périodiques

Exécutées par l'instance où `JOBS_ENABLED=true` (toutes les `JOBS_INTERVAL_SEC` secondes), idempotentes :

| Tâche | Effet |
|---|---|
| Événements notifiés | envoie les notifications de la boîte d'envoi (push, SMS, e-mail) selon les préférences |
| Avis publiés en fin de délai | publie les avis à 14 jours (double aveugle) |
| Pièces KYC purgées | supprime les pièces arrivées à échéance (A-21) |
| Abonnements expirés | clôt les abonnements et mises en avant échus |
| Expirations de réservation | blocages de 15 min, acceptation 24 h, paiement 2 h (A-09) |

## Surveillance (§15.4)

L'API écrit ses journaux sur la sortie standard (collecte par l'hébergeur) ; chaque erreur renvoyée porte un `requestId` qui permet de retrouver la requête. Les corps de requête, jetons, mots de passe et codes ne sont jamais journalisés. Passer à des journaux JSON et à des traces (OpenTelemetry) fait partie du choix de l'outil d'observabilité (registre des validations, §4). À suivre et alerter :

| Signal | Seuil d'alerte proposé |
|---|---|
| `GET /api/v1/health` | 2 échecs consécutifs |
| Erreurs 5xx | > 1 % sur 5 min |
| Latence P95 des routes courantes | > 500 ms sur 10 min |
| Webhooks de paiement rejetés (signature) | ≥ 1 |
| Paiements en attente > 2 h, transactions non rapprochées | ≥ 1 |
| Contrôles du tableau de bord (grand livre, commissions) | « déséquilibré » |
| Boîte d'envoi (`outbox_events` non traités) | > 1 000 ou plus vieux que 10 min |
| Échecs de connexion par IP, 429 | pic inhabituel |

## Rotation des secrets

| Secret | Procédure |
|---|---|
| `JWT_ACCESS_SECRET` | changer la valeur : les jetons d'accès (15 min) expirent, les sessions se renouvellent par le jeton de rafraîchissement |
| `OTP_PEPPER` | changer : les codes en cours deviennent invalides (10 min) |
| `MFA_ENCRYPTION_KEY` | rechiffrer les secrets TOTP (script à lancer avec l'ancienne et la nouvelle clé) ou faire réenrôler les comptes d'équipe |
| Clés prestataires | double clé chez le prestataire, bascule, révocation |
| Clé age | nouvelle paire ; garder l'ancienne clé privée tant que des sauvegardes chiffrées avec elle sont conservées |

## Mises à jour

- Mensuel : `pnpm outdated`, mises à jour mineures, CI complète, déploiement staging.
- Sécurité : `pnpm audit` est bloquant en CI (niveau « high ») ; correctif sous 7 jours pour « high », 24 h pour « critical ».
- Expo : une version majeure du SDK par an environ (`npx expo install --fix`).
- Après toute modification de l'API : régénérer le client (`packages/api-client`), sinon la CI échoue.

## Incidents

1. Qualifier (périmètre, données touchées) et consigner dans le journal d'incidents.
2. Atténuer : retour à l'image précédente, coupure d'un prestataire (drapeau), suspension d'un compte.
3. Données personnelles touchées : informer le responsable de traitement ; notification CIL selon la loi n° 001-2021/AN (à préciser par le juriste).
4. Revue après incident sous 5 jours ouvrés.
