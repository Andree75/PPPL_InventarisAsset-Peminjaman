# Build frontend Vue + Vben, then run the existing Express/SQLite monolith.
FROM node:24-slim AS frontend-build
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY apps/web-ele/package.json apps/web-ele/package.json
COPY internal internal
COPY packages packages
RUN pnpm install --frozen-lockfile
COPY apps/web-ele apps/web-ele
COPY scripts scripts
COPY LICENSE LICENSE
RUN pnpm build

FROM node:24-slim
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
RUN pnpm install --prod --frozen-lockfile --ignore-workspace
COPY backend backend
COPY --from=frontend-build /app/frontend/dist frontend/dist
COPY eslint.config.js .
RUN mkdir -p data && chown -R node:node /app
USER node
ENV NODE_ENV=development
EXPOSE 3000
CMD ["pnpm", "start"]
