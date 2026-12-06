# Core only (web UI + API + database). The agent always runs natively on each PC (packaging/linux/install.sh --agent-only),
# because it needs the real hardware, the user's shell and the desktop.
# Build: docker build -t pc-dashboard-core .   Run: see compose.yaml
FROM node:26-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts          # node-pty (agent only) is not built here
COPY . .
RUN npm run build && npx tsc -p tsconfig.build.json && npm prune --omit=dev --ignore-scripts

FROM node:26-slim
WORKDIR /app
COPY --from=build /src/package.json ./
COPY --from=build /src/node_modules ./node_modules
COPY --from=build /src/build/apps ./apps
COPY --from=build /src/apps/web/dist ./apps/web/dist
ENV DB_PATH=/data/pc-dashboard.db NODE_ENV=production
VOLUME /data
USER node
CMD ["node", "apps/core/src/main.js"]
