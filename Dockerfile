FROM node:22-alpine AS build
WORKDIR /build
COPY package*.json ./
RUN npm ci
COPY index.html vite.config.ts tsconfig*.json ./
COPY src ./src
COPY public ./public
COPY scripts/prepare-api.mjs ./scripts/prepare-api.mjs
RUN mkdir server && npm run build && npm run prepare:api

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3001 DB_AUTH=password
COPY server/package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server/*.mjs server/global-bundle.pem ./
COPY --from=build /build/server/products.json ./products.json
COPY --from=build /build/dist ./site
USER node
EXPOSE 3001
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 CMD node -e "fetch('http://127.0.0.1:3001/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "local.mjs"]
