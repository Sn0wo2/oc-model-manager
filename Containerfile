FROM docker.io/library/node:lts-alpine

ENV NODE_ENV=production

WORKDIR /app

COPY --chown=node:node package.json LICENSE ./
COPY --chown=node:node build/index.js build/index.js.map ./build/

USER node

ENTRYPOINT ["node", "--enable-source-maps", "build/index.js"]
