# PBX MPP Config Manager
# Small Express app; no build step, so a single stage keeps it simple.
FROM node:24-alpine

# tini: correct signal handling so `docker stop` exits promptly rather than
#       waiting out the 10s kill timeout.
# openssl: used to generate a self-signed certificate when TLS_ENABLED=true.
RUN apk add --no-cache tini openssl

ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/data

WORKDIR /app

# Copy manifests first so `npm ci` is cached until dependencies actually change.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Baked in by the workflow so the footer can say which build is running. Placed after
# the dependency layer: an ENV changes the cache key of every later step, and these
# change on every commit.
ARG GIT_SHA=""
ARG BUILD_DATE=""
ENV APP_COMMIT=$GIT_SHA \
    APP_BUILD_DATE=$BUILD_DATE

COPY server.js auth.js auth-routes.js rate-limit.js json-store.js version.js tls-setup.js host-keys.js snapshots.js resync.js registration.js diagnostics.js audit-log.js ssh-key.js ./
COPY public ./public
# Bundled placeholder template; a real one mounted at /data takes precedence.
COPY examples ./examples

# Fail the build, not the first start, when a module the server needs was left out of the copy list above.
RUN node -e "require('./server.js')"

# The image ships no data; /data is a volume that outlives the container.
# node:alpine already provides an unprivileged `node` user (uid 1000). Only /data is
# handed to it: the code in /app stays root-owned, so the running app cannot rewrite
# itself or the scripts it serves to browsers.
RUN mkdir -p /data && chown -R node:node /data

USER node
EXPOSE 3000
VOLUME ["/data"]

# Probes /api/auth/me: it is the one endpoint that answers 200 whether or not
# anyone is signed in, so the check reflects "Express is serving", not "logged in".
# Follows the app's own scheme, and skips verification because a self-signed
# certificate is expected here.
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "const tls=(process.env.TLS_ENABLED||'').toLowerCase()==='true'||!!process.env.TLS_CERT;require(tls?'https':'http').get({host:'127.0.0.1',port:process.env.PORT||3000,path:'/api/auth/me',timeout:4000,rejectUnauthorized:false},r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "server.js"]
