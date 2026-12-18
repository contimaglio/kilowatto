# syntax=docker/dockerfile:1
# kilowatto: collector + API + interfaccia + alert + backup, in un solo processo Node.js.
# Build multi-stage: si compila su Debian (glibc, binari nativi di Vite/TypeScript garantiti),
# poi nel runtime finiscono solo dist/, public/, migrazioni e le dipendenze di produzione.

ARG NODE_VERSION=24
# rclone ufficiale (binario statico, multi-arch): quello di Debian è fermo alla 1.60 (2022).
ARG RCLONE_VERSION=1.76

FROM rclone/rclone:${RCLONE_VERSION} AS rclone

# ---------- build: frontend + backend ----------
FROM node:${NODE_VERSION}-trixie-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY app/package.json app/
COPY web/package.json web/
RUN npm ci --no-audit --no-fund
COPY app app
COPY web web
RUN npm run build \
 && npm ci --omit=dev --workspace app --no-audit --no-fund \
 && date -u +%Y-%m-%dT%H:%M:%SZ > /src/BUILD_TIME

# ---------- runtime ----------
FROM node:${NODE_VERSION}-trixie-slim
# pg_dump deve avere la stessa major del server (pg16): il client arriva dal repository PGDG.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl gnupg tar \
 && install -d /usr/share/postgresql-common/pgdg \
 && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc \
      | gpg --dearmor -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.gpg \
 && . /etc/os-release \
 && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.gpg] https://apt.postgresql.org/pub/repos/apt ${VERSION_CODENAME}-pgdg main" \
      > /etc/apt/sources.list.d/pgdg.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends postgresql-client-16 \
 && apt-get purge -y curl gnupg && apt-get autoremove -y \
 && rm -rf /var/lib/apt/lists/*

COPY --from=rclone /usr/local/bin/rclone /usr/local/bin/rclone

WORKDIR /app
ENV NODE_ENV=production \
    RCLONE_CONFIG=/config/rclone/rclone.conf
COPY --from=build /src/node_modules ./node_modules
COPY --from=build /src/app/package.json ./package.json
COPY --from=build /src/app/dist ./dist
COPY --from=build /src/app/migrations ./migrations
COPY --from=build /src/app/public ./public
COPY --from=build /src/BUILD_TIME ./BUILD_TIME
COPY docker/entrypoint.sh /usr/local/bin/kilowatto-entrypoint
RUN chmod 0755 /usr/local/bin/kilowatto-entrypoint \
 && rm -rf node_modules/@kilowatto \
 && install -d -o node -g node /app/config /config/rclone

USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["kilowatto-entrypoint"]
CMD ["node", "dist/index.js"]
