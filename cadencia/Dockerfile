FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --chown=node:node server ./server
COPY --chown=node:node migrations ./migrations
COPY --chown=node:node public ./public
COPY --chown=node:node docs/PRIVACIDADE.md ./docs/PRIVACIDADE.md
USER node
EXPOSE 3000
CMD ["node", "server/index.mjs"]
