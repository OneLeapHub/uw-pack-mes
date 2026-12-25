# uw-pack-mes 集成中心适配器（零依赖 Node 22）
# 只包含 apps/hub-adapter，不依赖 MES 数据库与 MES 业务 API
# 平台容器规范：容器内固定监听 3000（由 docker-compose.yml 的 environment 锁定）
FROM node:22-alpine

WORKDIR /app/apps/hub-adapter
ENV NODE_ENV=production \
    PORT=3000

COPY apps/hub-adapter ./

# 仅文档性声明，不代表对外发布端口；对外由 Caddy 子域反代
EXPOSE 3000
CMD ["node", "server.mjs"]