FROM node:24-bookworm-slim AS build
WORKDIR /srv
COPY package*.json ./
RUN npm ci
COPY client ./client
COPY vite.config.js ./
RUN npm run build
FROM node:24-bookworm-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 TZ=America/Bogota
WORKDIR /srv
COPY package*.json ./
RUN npm ci --omit=dev && mkdir -p /srv/data && chown node:node /srv/data
COPY --from=build /srv/dist ./dist
COPY server ./server
COPY scripts/init.js scripts/backup.js ./scripts/
USER node
EXPOSE 3000
CMD ["node","server/index.js"]
