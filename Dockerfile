# ==============================================================================
# DI Test — Production Multi-Stage Dockerfile (v0.4.0)
# Hardened, lightweight image for Next.js CBT platform.
# ==============================================================================

# Stage 1: Dependencies
FROM node:20-alpine AS deps
RUN apk add --no-cache libc6-compat
WORKDIR /app

# Copy root workspace and package files
COPY package.json package-lock.json ./
COPY web/package.json ./web/
RUN npm ci --workspace=web && mkdir -p web/node_modules

# Stage 2: Builder
FROM node:20-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/web/node_modules ./web/node_modules
COPY . .

ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production
RUN mkdir -p web/public && npm --prefix web run build

# Stage 3: Production Runner
FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV NEXT_TELEMETRY_DISABLED=1

# Security: Run as dedicated non-privileged user
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs

# Copy built application and required production assets
COPY --from=builder --chown=nextjs:nodejs /app/web/.next ./web/.next
COPY --from=builder --chown=nextjs:nodejs /app/node_modules ./node_modules
COPY --from=builder --chown=nextjs:nodejs /app/web/node_modules ./web/node_modules
COPY --from=builder --chown=nextjs:nodejs /app/web/package.json ./web/package.json
COPY --from=builder --chown=nextjs:nodejs /app/web/server.js ./web/server.js
COPY --from=builder --chown=nextjs:nodejs /app/web/proctor-socket.mjs ./web/proctor-socket.mjs
COPY --from=builder --chown=nextjs:nodejs /app/web/redis.mjs ./web/redis.mjs
COPY --from=builder --chown=nextjs:nodejs /app/web/public ./web/public
COPY --from=builder --chown=nextjs:nodejs /app/package.json ./package.json

USER nextjs

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:3000/api/health/live || exit 1

CMD ["node", "web/server.js"]
