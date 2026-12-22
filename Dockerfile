FROM node:22-slim AS builder
WORKDIR /app

COPY package.json package-lock.json tsconfig.json ./
RUN npm ci

COPY src ./src
COPY assets ./assets
COPY data/seed-catalog.json ./data/seed-catalog.json
RUN npm run build && npm prune --omit=dev

FROM node:22-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production
ENV TZ=Asia/Qostanay
ENV PDF_FONT_PATH=/app/assets/fonts/DejaVuSans.ttf
ENV DB_PATH=/app/data/kp_voice.sqlite
ENV TEMP_AUDIO_DIR=/tmp/kp-voice
ENV TEMP_PDF_DIR=/tmp/kp-pdf

RUN mkdir -p /app/data /app/assets/fonts /app/seed /tmp/kp-voice /tmp/kp-pdf \
  && apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*

COPY --from=builder /app/package.json /app/package-lock.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/assets/fonts ./assets/fonts
COPY --from=builder /app/data/seed-catalog.json ./seed/seed-catalog.json

# На случай первого запуска без тома: seed рядом с data
COPY --from=builder /app/data/seed-catalog.json ./data/seed-catalog.json

CMD ["node", "dist/index.js"]
