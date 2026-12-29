# syntax=docker/dockerfile:1.7

# ---------- Stage 1: Build TypeScript + Vite SPA ----------
FROM node:22-alpine AS builder

WORKDIR /app

# Copy manifest(s) first for better layer caching.
# Uses npm ci when a lockfile is present, otherwise falls back to npm install.
COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then \
      npm ci --no-audit --no-fund; \
    else \
      npm install --no-audit --no-fund; \
    fi

COPY tsconfig.json vite.config.ts index.html ./
COPY src ./src

# Default to same-origin /api/v1 so Nginx reverse-proxies cleanly on any host/domain.
ARG VITE_API_BASE_URL=/api/v1
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}

RUN npm run build

# ---------- Stage 2: Serve static bundle via unprivileged Nginx ----------
FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime

COPY --chown=nginx:nginx nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder --chown=nginx:nginx /app/dist /usr/share/nginx/html

USER nginx

EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=5s --start-period=5s --retries=3 \
    CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1

CMD ["nginx", "-g", "daemon off;"]
