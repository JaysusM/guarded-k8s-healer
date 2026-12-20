# syntax=docker/dockerfile:1

FROM oven/bun:1-alpine AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

FROM oven/bun:1-alpine AS runtime
RUN apk add --no-cache ca-certificates

WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.json ./
COPY src ./src

ENV GATEWAY_HOST=0.0.0.0 \
    GATEWAY_PORT=8787 \
    K8S_MODE=CLUSTER \
    K8S_IN_CLUSTER=true \
    REMEDIATION_MODE=GITOPS_PR

USER bun
EXPOSE 8787

HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD bun -e "const r = await fetch('http://127.0.0.1:8787/health'); process.exit(r.ok ? 0 : 1);"

ENTRYPOINT ["bun", "src/index.ts"]
