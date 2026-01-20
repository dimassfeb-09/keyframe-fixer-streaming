FROM node:20-alpine

RUN apk add --no-cache ffmpeg ca-certificates

WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev

COPY server.js ./
COPY public ./public

ENV PORT=7676
EXPOSE 7676
CMD ["node", "server.js"]
