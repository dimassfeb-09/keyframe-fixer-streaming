# deps stage
FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev

# runtime stage
FROM node:20-alpine
RUN apk add --no-cache ffmpeg ca-certificates

WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY server.js ./
COPY public ./public

ENV PORT=7676
EXPOSE 7676
CMD ["node", "server.js"]
