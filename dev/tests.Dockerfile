# syntax=docker/dockerfile:1
#
# The `tests` image: the official Playwright image (browsers and their system libraries) plus
# Node 24, the version the app runs on. Its tag must match test/package.json's @playwright/test
# (scripts/playwright-pin.test.mjs checks it).

FROM node:24.22.3-bookworm-slim@sha256:dc26ae92c9fb15cf6b1d63e20f0944b2efe0f115b20e00be48fb23fceb061c54 AS node

FROM mcr.microsoft.com/playwright:v1.65.1-noble@sha256:1507cbfc550a63a6b7396791ca4f00df17beb56342d2447b3f106c306f525579

# The Playwright image ships a newer Node. /usr/local/bin comes first on PATH, so Node 24 and
# its npm win.
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
RUN ln -sf /usr/local/lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
  && ln -sf /usr/local/lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
  && node --version | grep -q '^v24\.'

# The tests run as the host user (`--user`), so the files they write in the repo stay the
# user's. A new node_modules volume copies this directory's mode, so any user can fill it.
RUN mkdir -p /repo/node_modules && chmod 1777 /repo/node_modules

COPY --chmod=0755 tests-entrypoint.sh /usr/local/bin/wpu-tests-entrypoint
ENTRYPOINT ["/usr/local/bin/wpu-tests-entrypoint"]
CMD ["bash"]
