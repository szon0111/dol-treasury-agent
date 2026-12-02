FROM oven/bun:1.3.6 AS web
WORKDIR /app/web
ARG VITE_CHAIN_ID=133
ARG VITE_RPC_URL=https://testnet.hsk.xyz
COPY web/package.json web/bun.lock ./
RUN bun install --frozen-lockfile
COPY web/ ./
RUN VITE_CHAIN_ID=$VITE_CHAIN_ID VITE_RPC_URL=$VITE_RPC_URL bun run build

FROM oven/bun:1.3.6
WORKDIR /app/server
COPY server/package.json server/bun.lock ./
RUN bun install --frozen-lockfile --production
COPY server/ ./
COPY agents/ /app/agents/
COPY --from=web /app/web/dist /app/web/dist
ENV NODE_ENV=production
ENV WEB_DIST=/app/web/dist
EXPOSE 8080
CMD ["bun", "run", "src/main.ts"]
