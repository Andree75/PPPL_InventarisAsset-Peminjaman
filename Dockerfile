# CampusAsset development container — SPEC US-00 §3: Node 24 monolit + node:sqlite.
FROM node:24-slim

WORKDIR /app

# Install full deps (dev included) so npm test / npm run lint also work in the container.
COPY package.json package-lock.json ./
RUN npm ci

COPY backend backend
COPY frontend frontend
COPY eslint.config.js .

# SQLite file lives in /app/data (named volume); writable by the non-root user.
RUN mkdir -p data && chown -R node:node /app
USER node

ENV NODE_ENV=development
EXPOSE 3000

# server.js runs migrations then idempotent seed before listening.
CMD ["npm", "start"]
