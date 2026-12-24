FROM postgres:18

RUN apt-get update \
 && apt-get install -y --no-install-recommends pgbackrest ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && install -d -o postgres -g postgres -m 0750 /var/log/pgbackrest /var/spool/pgbackrest /var/lib/pgbackrest /tmp/pgbackrest

COPY --chmod=0755 entrypoint.sh /usr/local/bin/gamesmith-postgres-entrypoint
ENTRYPOINT ["gamesmith-postgres-entrypoint"]
CMD ["postgres"]
