# Tâche de sauvegarde chiffrée (§14.4) : à lancer par l'ordonnanceur de l'hébergeur (cron, CronJob
# Kubernetes, tâche planifiée) avec DATABASE_URL, AGE_RECIPIENT et BACKUP_REMOTE.
#   docker build -f infra/backup.Dockerfile -t fasorent-backup .
# pg_dump doit être de la même version majeure que le serveur (PostgreSQL 16).
FROM postgres:16-bookworm
RUN apt-get update \
 && apt-get install -y --no-install-recommends age ca-certificates awscli \
 && rm -rf /var/lib/apt/lists/*
COPY infra/backup/backup.sh infra/backup/restore.sh /usr/local/bin/
RUN useradd --system --uid 10001 fasorent-backup && mkdir -p /var/backups/fasorent && chown fasorent-backup /var/backups/fasorent
USER fasorent-backup
ENTRYPOINT ["/usr/local/bin/backup.sh"]
