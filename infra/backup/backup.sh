#!/usr/bin/env bash
# Sauvegarde chiffrée de la base FasoRent (§14.4, REC-028).
#
#   DATABASE_URL=postgresql://… AGE_RECIPIENT=age1… BACKUP_DIR=/var/backups/fasorent ./backup.sh
#
# - pg_dump au format « custom » (restauration sélective, compression), sans propriétaires ni droits ;
# - chiffrement asymétrique avec age : le serveur n'a que la clé PUBLIQUE, la clé privée est gardée
#   hors ligne par le commanditaire (coffre, deux personnes) ;
# - empreinte SHA-256 à côté de l'archive ; rétention locale de RETENTION_DAYS jours ;
# - copie hors site si BACKUP_REMOTE est donné (ex. s3://bucket/fasorent, via aws-cli), sur un compte
#   distinct de la production (§14.4 « séparées de l'environnement principal »).
# Les médias (bucket S3) sont sauvegardés par la réplication et le versionnage du bucket (docs/maintenance.md).
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL manquant}"
: "${AGE_RECIPIENT:?AGE_RECIPIENT (clé publique age) manquant}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/fasorent}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"
# Prisma ajoute ?schema=public, que pg_dump ne connaît pas.
PG_URL="${DATABASE_URL%%\?*}"

mkdir -p "$BACKUP_DIR"
umask 077
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
out="$BACKUP_DIR/fasorent-$stamp.dump.age"

pg_dump --format=custom --compress=9 --no-owner --no-privileges "$PG_URL" | age --encrypt --recipient "$AGE_RECIPIENT" --output "$out.part"
mv "$out.part" "$out"
sha256sum "$out" | awk '{print $1}' > "$out.sha256"
echo "Sauvegarde : $out ($(du -h "$out" | cut -f1))"

if [[ -n "${BACKUP_REMOTE:-}" ]]; then
  aws s3 cp "$out" "$BACKUP_REMOTE/" --only-show-errors
  aws s3 cp "$out.sha256" "$BACKUP_REMOTE/" --only-show-errors
  echo "Copie hors site : $BACKUP_REMOTE/$(basename "$out")"
fi

find "$BACKUP_DIR" -name 'fasorent-*.dump.age*' -type f -mtime +"$RETENTION_DAYS" -delete
