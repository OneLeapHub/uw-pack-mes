# uw-pack-mes 集成中心沙箱一体化镜像
# 单容器监听 3000：网关统一承载 hub-adapter（验票/own 实体/role-report）、MES Nest API、PC/H5 前端。
# MySQL 由 docker-compose.yml 的 mysql 服务提供（平台容器规范：app 容器固定名 ${HUB_SYSTEM_ID}、不写 ports）。
FROM node:22-bookworm-slim AS builder
WORKDIR /app
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
RUN corepack enable && corepack prepare pnpm@9.15.4 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json ./apps/api/package.json
COPY apps/web/package.json ./apps/web/package.json
RUN pnpm install --frozen-lockfile
COPY apps ./apps
RUN pnpm --filter @mes-v05/api prisma:generate \
  && pnpm --filter @mes-v05/api build \
  && pnpm --filter @mes-v05/web build

FROM node:22-bookworm-slim AS runner
WORKDIR /app
# MariaDB 作为内置数据库与 MES API 同容器运行（平台沙箱按单 app 容器拉起；数据落 ./data/mysql）
RUN printf '#!/bin/sh\nexit 101\n' > /usr/sbin/policy-rc.d \
  && chmod +x /usr/sbin/policy-rc.d \
  && apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates mariadb-server mariadb-client \
  && rm -rf /var/lib/mysql /var/log/mysql /var/lib/apt/lists/* /usr/sbin/policy-rc.d
ENV NODE_ENV=production \
    TZ=Asia/Shanghai \
    PORT=3000 \
    HOST=0.0.0.0 \
    HUB_ADAPTER_PORT=3101 \
    MES_API_PORT=3102 \
    EMBEDDED_DB=true \
    MYSQL_DATA_DIR=/app/data/mysql \
    DATABASE_URL=mysql://root@127.0.0.1:3306/mes_v05 \
    AUTH_MODE=mock \
    ALLOW_DEMO_SEED=true \
    APP_FAKE_NOW=2026-12-15T09:00:00+08:00 \
    STORAGE_DIR=/app/data/storage \
    HUB_STATE_FILE=/app/data/state.json

# 复用构建阶段的依赖与产物（保持 pnpm symlink 结构）
COPY --from=builder /app /app
# 非 workspace 的 Hub 适配器与一体化网关直接来自构建上下文
COPY apps/hub-adapter ./apps/hub-adapter
COPY apps/sandbox-gateway ./apps/sandbox-gateway
RUN mkdir -p /app/data/storage

EXPOSE 3000
CMD ["node", "apps/sandbox-gateway/server.mjs"]