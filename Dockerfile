# syntax=docker/dockerfile:1
# KeepSafe – single image: API + built web client, PostgreSQL in production.

# ---------- 1. Build the React client ----------
FROM node:22-bookworm-slim AS client
WORKDIR /app/client
COPY client/package.json client/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY client/ ./
RUN npm run build

# ---------- 2. Install server dependencies (Prisma Client for PostgreSQL) ----------
FROM node:22-bookworm-slim AS server-deps
WORKDIR /app/server
# Only the provider matters at build time; no database connection is made.
ENV DATABASE_URL=postgresql://build:build@localhost:5432/build
COPY server/package.json server/package-lock.json server/prisma.config.js ./
COPY server/prisma ./prisma
COPY server/scripts ./scripts
RUN npm ci --omit=dev --no-audit --no-fund

# ---------- 3. Runtime ----------
FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    PORT=4000 \
    UPLOAD_DIR=/data/uploads
WORKDIR /app/server
COPY --from=server-deps /app/server/node_modules ./node_modules
COPY server/ ./
COPY --from=client /app/client/dist /app/client/dist
COPY scripts/docker-entrypoint.sh /usr/local/bin/keepsafe-entrypoint
RUN rm -f .env && chmod 755 /usr/local/bin/keepsafe-entrypoint \
 && mkdir -p /data/uploads && chown -R node:node /data /app/server/prisma
VOLUME ["/data"]
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# The entrypoint prepares the upload disk as root, then runs everything as "node".
ENTRYPOINT ["/usr/local/bin/keepsafe-entrypoint"]
# Apply pending migrations, then start.
CMD ["sh", "-c", "node scripts/db.js migrate && exec node src/server.js"]
