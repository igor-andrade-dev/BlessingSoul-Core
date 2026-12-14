FROM node:24.21.0-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --include=dev --ignore-scripts --no-audit --no-fund
COPY angular.json tsconfig.json ngsw-config.json ./
COPY src src
COPY public public
RUN npm run build

FROM nginx:stable-alpine AS web
COPY infra/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist/blessingsoul/browser /usr/share/nginx/html
EXPOSE 8080

FROM node:24.21.0-bookworm-slim AS api
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates ffmpeg fonts-dejavu-core && \
    rm -rf /var/lib/apt/lists/* && install -d -m 0700 -o node -g node /data
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY server server
COPY broadcast broadcast
COPY public/horizonte.webp public/icone-192.png public/
ENV BIND_HOST=0.0.0.0 DATA_DIR=/data PORT=3000
USER node
EXPOSE 3000
CMD ["node", "server/index.mjs"]
