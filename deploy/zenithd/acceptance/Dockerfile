# Verifier supplies a platform-specific immutable Ubuntu 24.04 digest.
ARG SYSTEMD_BASE
FROM ${SYSTEMD_BASE}
ENV container=docker
# A missed package index is a failure, not a warning. Retry, then use Ubuntu's Azure mirror (amd64), which hosted
# runners reach when archive.ubuntu.com does not answer. Package signatures are verified from either.
RUN set -eu; \
    opts="-o APT::Update::Error-Mode=any -o Acquire::Retries=2 -o Acquire::http::Timeout=20"; \
    packages() { apt-get $opts update && DEBIAN_FRONTEND=noninteractive apt-get $opts install -y --no-install-recommends systemd systemd-sysv dbus util-linux ca-certificates; }; \
    packages || { sleep 5; packages; } || { \
      sed -i -E 's#http://(archive|security)\.ubuntu\.com/ubuntu#http://azure.archive.ubuntu.com/ubuntu#g' /etc/apt/sources.list.d/ubuntu.sources; \
      packages; }
RUN rm -rf /var/lib/apt/lists/* \
 && useradd --system --home-dir /var/lib/zenithd --shell /usr/sbin/nologin zenithd \
 && usermod -a -G systemd-journal zenithd
STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
