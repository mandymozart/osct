# One image for the whole site: the reader (static files from `npm run build` in client/, including the content
# build of this commit), the editor (editor/, served at /editor) and the user API (server/api, PHP) under /api –
# Apache + PHP on port 80. TLS and the public port belong to kamal-proxy in front of it (config/deploy.yml,
# docs/deploy.md).
#
#   docker build -t osct .                      (--build-arg VITE_DEBUG=true for the debug bar: staging;
#                                                --build-arg VITE_CONTENT_BASE_URL=<CDN> --build-arg VITE_EXPERIENCE=<id>
#                                                for content from the CDN)
#   docker run --rm -p 8080:80 -e OSCT_DB_SQLITE_PATH=/data/osct.sqlite -e OSCT_SECRET=$(openssl rand -hex 32) osct

# ---- 1. Build the content and the app -------------------------------------------------------------------
FROM node:22-bookworm-slim AS build
WORKDIR /src

# Dependencies first (cached while the lock files do not change)
COPY client/package.json client/package-lock.json client/
COPY scripts/package.json scripts/package-lock.json scripts/
COPY editor/package.json editor/package-lock.json editor/
COPY mcp/package.json mcp/package-lock.json mcp/
RUN cd client && npm ci --no-audit --no-fund && cd ../scripts && npm ci --no-audit --no-fund \
    && cd ../editor && npm ci --no-audit --no-fund --ignore-scripts \
    && cd ../mcp && npm ci --no-audit --no-fund --ignore-scripts

# Everything the build reads: the shared types, the engine, the reader-facing UI both apps show (ui/, #356), the content
# build, the reader and the editor (the book content is not in git – it comes from the CDN, VITE_CONTENT_BASE_URL)
COPY shared shared
COPY engine engine
COPY ui ui
COPY scripts scripts
COPY client client
COPY editor editor
COPY mcp mcp
COPY docs/plugins.md docs/plugins.md

# Build flags (client/.env lists them): the debug bar only where asked for (the API is always /api next to the app).
# VITE_CONTENT_BASE_URL (the environment's content CDN, docs/content-cdn.md): with it the app loads its content from
# the CDN at runtime and the build reads no content. It is required: the repository holds no book content (#5).
# It is the environment's URL (`<pull zone>/<title>/<env>`); VITE_EXPERIENCE names the experience the reader opens by
# default – its store is `<base>/<experience>/`, another one is opened with /x/<experience>/ (#87).
ARG VITE_DEBUG=
ARG VITE_CONTENT_BASE_URL=
ARG VITE_EXPERIENCE=
ENV VITE_DEBUG=$VITE_DEBUG VITE_CONTENT_BASE_URL=$VITE_CONTENT_BASE_URL VITE_EXPERIENCE=$VITE_EXPERIENCE
# build:image = prebuild (the content build unless the content comes from the CDN, and the translation check) + vite.
# Not `npm run build`: its type checks cover the tests too, which import fixtures/ and server/api/ – not in this stage.
# Checks (checks.yml) type-checks every commit before it can reach main.
RUN cd client && npm run build:image && find dist -name '*.map' -delete
# The editor: a SvelteKit single-page app at /editor (its API is the same /api)
RUN cd editor && npx svelte-kit sync && npm run build
# The MCP server as one file (#272, docs/mcp.md): served at /mcp/osct-mcp.mjs, the editor's AI guide links it
RUN cd mcp && node scripts/bundle.mjs /src/mcp-bundle/osct-mcp.mjs

# ---- 2. Serve it ------------------------------------------------------------------------------------------
FROM php:8.3-apache-bookworm

# GD with WebP, JPEG and PNG: the image rule converts every uploaded picture to WebP (#298, docs/server.md "The image
# rule at upload") – without it the API stores pictures as they come
RUN apt-get update && apt-get install -y --no-install-recommends libwebp-dev libjpeg62-turbo-dev libpng-dev zlib1g-dev \
    && docker-php-ext-configure gd --with-webp --with-jpeg \
    && docker-php-ext-install gd pdo_mysql \
    && rm -rf /var/lib/apt/lists/* \
    && a2enmod rewrite headers deflate remoteip \
    && mv "$PHP_INI_DIR/php.ini-production" "$PHP_INI_DIR/php.ini" \
    && echo "ServerName localhost" > /etc/apache2/conf-available/servername.conf && a2enconf servername

COPY server/docker/apache.conf /etc/apache2/sites-available/000-default.conf
COPY server/docker/entrypoint.sh /usr/local/bin/osct-entrypoint
COPY server/deploy/migrate.php server/deploy/mail-test.php /opt/osct/
RUN chmod +x /usr/local/bin/osct-entrypoint

# The API as /api next to the app (no config.local.php: every setting comes from OSCT_* environment variables)
COPY server/api /var/www/html/api
RUN rm -rf /var/www/html/api/config.local.php /var/www/html/api/config.local.php.example \
          /var/www/html/api/db/*.sqlite /var/www/html/api/db/*.log /var/www/html/api/db/content \
          /var/www/html/api/content-store /var/www/html/api/var

# The reader (index.html, assets/, the service worker, .htaccess with the SPA fallbacks) and the editor
COPY --from=build /src/client/dist /var/www/html
COPY --from=build /src/editor/build /var/www/html/editor
COPY --from=build /src/mcp-bundle /var/www/html/mcp
COPY client/public/.htaccess /var/www/html/.htaccess

ENV OSCT_API_DIR=/var/www/html/api
# The content store (docs/server.md "Content store and var"): published content and the Library's uploads wherever the
# directory store is the backend – a Kamal volume in a deploy (config/deploy.<destination>.yml), so a redeploy keeps it.
# Errors go to the container log; the mail log (MAIL_TRANSPORT=log, a test) stays in the container's temp folder.
ENV OSCT_CONTENT_STORE_DIR=/var/lib/osct/content-store OSCT_LOG_PATH=/dev/stderr OSCT_MAIL_LOG_PATH=/tmp/osct-mail.log
RUN mkdir -p /var/lib/osct/content-store && chown www-data:www-data /var/lib/osct/content-store
# Only for a local check with SQLite (docs/deploy.md); a deploy uses the MariaDB accessory
RUN mkdir -p /data
EXPOSE 80
# The entrypoint creates missing tables and columns, then hands over to Apache
ENTRYPOINT ["osct-entrypoint"]
CMD ["apache2-foreground"]
