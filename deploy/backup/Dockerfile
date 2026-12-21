# Zenith platform-database backup job: pg_dump | age, retention, optional offsite copy.
# See docs/hosted/BACKUP-RESTORE.md.
#
#   docker build -t zenith-backup deploy/backup
#   docker build -t zenith-backup --build-arg INSTALL_AWS_CLI=true deploy/backup   # + offsite S3 upload (~100 MB more)
#
# PostgreSQL 17 client tools: Supabase production runs major 17 (supabase/config.toml), and pg_dump must be at least
# the server's major. A pg_dump 17 archive must be restored with pg_restore 17 into a PostgreSQL 17 server.
# The base is pinned by digest (postgres:17.12-alpine3.25). A build behind a TLS-intercepting proxy can pass its CA
# as a BuildKit secret (`--secret id=build_ca,src=ca.pem`); it is used for apk only and never stored in a layer.
ARG BASE_IMAGE=postgres:17-alpine@sha256:cc4e2396139bef278ab10859a6c70354cdf388d845381a01ca0aadce12f104c0
FROM ${BASE_IMAGE}

ARG INSTALL_AWS_CLI=false
# age 1.x from Alpine 3.25 community (1.4.0 when this was written); bash and coreutils-compatible tools are in the base.
RUN --mount=type=secret,id=build_ca,required=false \
    set -eu; \
    if [ -s /run/secrets/build_ca ]; then cat /etc/ssl/certs/ca-certificates.crt /run/secrets/build_ca > /tmp/build-ca.pem; export SSL_CERT_FILE=/tmp/build-ca.pem; fi; \
    apk add --no-cache 'age~1' bash; \
    if [ "$INSTALL_AWS_CLI" = "true" ]; then apk add --no-cache aws-cli; fi; \
    rm -f /tmp/build-ca.pem; \
    addgroup -S -g 10001 zenith; \
    adduser -S -D -H -u 10001 -G zenith -h /tmp -s /sbin/nologin zenith; \
    mkdir -p /backups /opt/zenith-backup; \
    chown 10001:10001 /backups; \
    chmod 0700 /backups

COPY --chmod=0755 lib.sh backup.sh restore.sh /opt/zenith-backup/
RUN ln -s /opt/zenith-backup/backup.sh /usr/local/bin/zenith-backup \
 && ln -s /opt/zenith-backup/restore.sh /usr/local/bin/zenith-restore

ENV ZENITH_BACKUP_DIR=/backups \
    ZENITH_BACKUP_INTERVAL_SECONDS=600 \
    ZENITH_BACKUP_RETENTION_DAYS=14 \
    ZENITH_BACKUP_KEEP_MIN=3 \
    HOME=/tmp

USER 10001:10001
WORKDIR /tmp
VOLUME ["/backups"]

# Healthy while the last successful backup is younger than 2 x interval + 10 min.
HEALTHCHECK --interval=60s --timeout=10s --start-period=15m --retries=3 CMD ["/usr/local/bin/zenith-backup", "health"]

ENTRYPOINT ["/usr/local/bin/zenith-backup"]
# Long-lived loop for docker compose; a Kubernetes CronJob passes `once`.
CMD ["loop"]
