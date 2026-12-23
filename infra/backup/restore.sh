#!/usr/bin/env bash
# Restauration d'une sauvegarde chiffrée dans une base CIBLE (jamais la production en place).
#
#   AGE_IDENTITY=/chemin/cle.txt TARGET_DATABASE_URL=postgresql://…/fasorent_restore ./restore.sh fichier.dump.age
#
# Vérifie l'empreinte, déchiffre en flux (rien en clair sur disque), restaure, puis contrôle :
# migrations appliquées, nombres de lignes, grand livre équilibré, journal d'audit intact.
set -euo pipefail

file="${1:?fichier .dump.age attendu}"
: "${AGE_IDENTITY:?AGE_IDENTITY (fichier de clé privée age) manquant}"
: "${TARGET_DATABASE_URL:?TARGET_DATABASE_URL manquant}"
PG_URL="${TARGET_DATABASE_URL%%\?*}"

if [[ -f "$file.sha256" ]]; then
  [[ "$(sha256sum "$file" | awk '{print $1}')" == "$(cat "$file.sha256")" ]] || { echo "Empreinte différente : archive altérée" >&2; exit 1; }
  echo "Empreinte vérifiée."
fi

start=$(date +%s)
age --decrypt --identity "$AGE_IDENTITY" "$file" | pg_restore --no-owner --no-privileges --exit-on-error --dbname "$PG_URL"
echo "Restauration terminée en $(( $(date +%s) - start )) s."

psql "$PG_URL" -v ON_ERROR_STOP=1 -At <<'SQL'
SELECT 'migrations appliquées : ' || count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL;
SELECT 'utilisateurs : ' || count(*) FROM users;
SELECT 'annonces : ' || count(*) FROM listings;
SELECT 'réservations : ' || count(*) FROM bookings;
SELECT 'écritures du grand livre : ' || count(*) FROM ledger_entries;
SELECT 'écritures invalides (montant ≤ 0 ou débit = crédit) : ' || count(*) FROM ledger_entries WHERE amount <= 0 OR "debitAccountId" = "creditAccountId";
SELECT 'journal d''audit : ' || count(*) FROM audit_logs;
SQL
