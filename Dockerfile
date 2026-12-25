FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
FROM base AS dependencies
RUN npm install --global pnpm@11.25.0 --ignore-scripts
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/providers/package.json packages/providers/package.json
FROM dependencies AS worker-deps
RUN --mount=type=cache,id=loropost-pnpm,target=/pnpm/store \
    pnpm --filter @loropost/worker install --frozen-lockfile --store-dir=/pnpm/store --prod && \
    pnpm --filter @loropost/worker deploy --prod --store-dir=/pnpm/store /standalone

FROM dependencies AS builder
RUN --mount=type=cache,id=loropost-pnpm,target=/pnpm/store pnpm install --frozen-lockfile --store-dir=/pnpm/store
COPY tsconfig.json ./
COPY apps/web apps/web
COPY packages packages
RUN LORO_STANDALONE=1 pnpm build

FROM base AS worker
ENV NODE_ENV=production WORKER_HEARTBEAT_PATH=/tmp/loropost-heartbeat
RUN apk add --no-cache ffmpeg
COPY --from=worker-deps /standalone/node_modules ./node_modules
COPY package.json tsconfig.json LICENSE ./
COPY packages packages
COPY scripts/migrate.ts scripts/rotate.ts scripts/doctor.ts scripts/owner-reset-password.ts scripts/
COPY apps/worker apps/worker
USER node
HEALTHCHECK --interval=20s --timeout=5s --start-period=10s --retries=3 \
    CMD node -e "process.exit(Date.now()-require('node:fs').statSync(process.env.WORKER_HEARTBEAT_PATH).mtimeMs < 45000 ? 0 : 1)"
CMD ["node","--import","tsx","apps/worker/main.ts"]

FROM base AS web
ENV NODE_ENV=production PORT=3410
COPY --from=builder /app/apps/web/.next/standalone ./
COPY --from=builder /app/apps/web/.next/static ./apps/web/.next/static
COPY apps/web/public apps/web/public
COPY LICENSE ./
USER node
EXPOSE 3410
CMD ["sh","-c","HOSTNAME=0.0.0.0 exec node apps/web/server.js"]
