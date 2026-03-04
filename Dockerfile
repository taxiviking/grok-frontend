# ── Development stage ──────────────────────────────────────────────────────────
FROM node:24-alpine AS dev
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
EXPOSE 5173
CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0"]

# ── Builder stage ──────────────────────────────────────────────────────────────
FROM node:24-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# ── Production stage ────────────────────────────────────────────────────────────
FROM node:24-alpine AS prod
WORKDIR /app
COPY --from=builder /app/dist ./dist
COPY server.mjs .
EXPOSE 3000
# GROK_API_KEY is read at runtime — pass it via docker-compose env_file or -e flag
CMD ["node", "server.mjs"]
