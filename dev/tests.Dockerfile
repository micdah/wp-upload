# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
#
# The `tests` image: the official Playwright image (browsers and their system libraries) plus
# Node 26, the version the app runs on. Its tag must match test/package.json's @playwright/test
# (scripts/playwright-pin.test.mjs checks it).

FROM node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS node

FROM mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199

# The Playwright image ships its own Node. /usr/local/bin comes first on PATH, so this Node and
# its npm win.
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
RUN ln -sf /usr/local/lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
  && ln -sf /usr/local/lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
  && node --version | grep -q '^v26\.'

# The tests run as the host user (`--user`), so the files they write in the repo stay the
# user's. A new node_modules volume copies this directory's mode, so any user can fill it.
RUN mkdir -p /repo/node_modules && chmod 1777 /repo/node_modules

COPY --chmod=0755 tests-entrypoint.sh /usr/local/bin/wpu-tests-entrypoint
ENTRYPOINT ["/usr/local/bin/wpu-tests-entrypoint"]
CMD ["bash"]
