# syntax=docker/dockerfile:1
# Single Nootion image: Fastify API + built web interface. Data in /data.

FROM node:26-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5 AS build
WORKDIR /src
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
# Node 25+ no longer ships corepack: pnpm is installed with npm, at the version package.json names.
RUN npm install -g "$(node -p "require('./package.json').packageManager")"
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build \
 && pnpm --filter @nootion/server deploy --prod --legacy /out \
 && rm -rf /out/src /out/test /out/build.mjs /out/drizzle.config.ts /out/tsconfig.json /out/dist \
 && cp -r apps/server/dist apps/server/migrations CHANGELOG.md /out/ \
 && cp -r apps/web/dist /out/web \
 && sed 's/\r$//' docker/entrypoint.sh > /out/entrypoint.sh

# Temporary source build while Alpine stable has no fixed OCR package.
# Archive checksum independently recorded by Alpine aports, revision
# 8e409d95a97358028c0fc74e2668897a6b4683ec (community/tesseract-ocr/APKBUILD).
FROM node:26-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5 AS ocr-build
WORKDIR /ocr-src
RUN apk add --no-cache build-base autoconf automake libtool git curl \
      cairo-dev icu-dev leptonica-dev pango-dev \
      tesseract-ocr-data-fra tesseract-ocr-data-eng \
 && curl --fail --show-error --location --proto '=https' \
      https://github.com/tesseract-ocr/tesseract/archive/5.5.4.tar.gz -o tesseract-ocr-5.5.4.tar.gz \
 && echo 'c1dd838f8c9cbba585d969c1c5edba52d1aa77dac2057775271f5bb8e22c0550f723d1de362e15263e2c540ae1175b08bff36c5a545dd5f84906c468036b4556  tesseract-ocr-5.5.4.tar.gz' | sha512sum -c - \
 && tar -xzf tesseract-ocr-5.5.4.tar.gz \
 && cd tesseract-5.5.4 \
 && GIT_DIR=. ./autogen.sh \
 && ./configure --prefix=/usr/local --disable-static \
 && make -j2 \
 && make DESTDIR=/ocr install \
 && rm -rf /ocr/usr/local/include /ocr/usr/local/lib/pkgconfig /ocr/usr/local/share/man \
 && rm -f /ocr/usr/local/lib/*.la \
 && install -Dm644 LICENSE /ocr/usr/local/share/licenses/tesseract/LICENSE \
 && install -Dm644 /usr/share/tessdata/eng.traineddata /ocr/usr/local/share/tessdata/eng.traineddata \
 && install -Dm644 /usr/share/tessdata/fra.traineddata /ocr/usr/local/share/tessdata/fra.traineddata \
 && apk info -v | grep '^tesseract-ocr-data-' > /ocr/usr/local/share/licenses/tesseract/model-packages.txt

FROM node:26-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5
ARG VERSION=dev
LABEL org.opencontainers.image.title="Nootion" \
      org.opencontainers.image.description="Open-source, self-hosted Notion-like notes app with databases" \
      org.opencontainers.image.licenses="AGPL-3.0-only" \
      org.opencontainers.image.version="${VERSION}"
ENV NODE_ENV=production \
    NOOTION_VERSION=${VERSION} \
    PORT=3000 \
    DATA_DIR=/data \
    WEB_DIR=/app/web \
    TESSDATA_PREFIX=/usr/local/share/tessdata
WORKDIR /app
# Text of attached PDFs (poppler) and OCR of images and scans (tesseract, French and English), for search.
RUN apk upgrade --no-cache \
 && apk add --no-cache poppler-utils leptonica cairo icu-libs pango libgomp libstdc++ \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
COPY --from=ocr-build /ocr/usr/local/ /usr/local/
RUN tesseract --version | grep -E '^tesseract 5\.5\.4([[:space:]]|$)' \
 && ! apk info -e tesseract-ocr
COPY --from=build /out /app
COPY LICENSE /app/LICENSE
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["/bin/sh", "/app/entrypoint.sh"]
CMD ["node", "dist/index.js"]
