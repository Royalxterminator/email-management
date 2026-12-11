FROM node:22-bookworm-slim

RUN apt-get update -y && apt-get install -y openssl ca-certificates && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json ./
COPY client/package.json client/package-lock.json ./client/
COPY server/package.json server/package-lock.json ./server/
COPY server/prisma ./server/prisma

RUN npm --prefix client install --include=dev
RUN npm --prefix server install --include=dev

COPY client ./client
COPY server ./server

RUN npm --prefix client run build
RUN npm --prefix server exec prisma generate

ENV NODE_ENV=production
EXPOSE 4000

CMD ["sh", "-c", "npm --prefix server exec prisma migrate deploy && npm --prefix server start"]
