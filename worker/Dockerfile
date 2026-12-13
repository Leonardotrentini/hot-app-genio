# Worker de compressão de vídeos (Node + ffmpeg). Contexto de build = raiz do repositório.
FROM node:22-bookworm-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates openssl \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
COPY worker ./worker
ENV NODE_ENV=production
CMD ["npx", "tsx", "worker/index.ts"]
