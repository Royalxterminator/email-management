FROM node:22-bookworm-slim

RUN apt-get update -y && apt-get install -y openssl ca-certificates && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json ./
COPY client/package.json client/package-lock.json ./client/
COPY server/package.json server/package-lock.json ./server/
COPY server/prisma ./server/prisma

RUN cd client && npm install --include=dev
RUN cd server && npm install --include=dev

COPY client ./client
COPY server ./server

RUN cd client && npm run build
RUN cd server && npx prisma generate

ENV NODE_ENV=production
EXPOSE 4000

CMD ["sh", "-c", "cd server && npx prisma migrate deploy && npm start"]
