# The hosted server: one port with the API, the live stream, the web app and the AI engine (Railway). Settings come from the host, never from this image.
FROM node:22-bookworm-slim AS web
WORKDIR /repo
COPY package.json package-lock.json ./
COPY app/package.json app/
COPY backend/package.json backend/
RUN npm ci --no-audit --no-fund
COPY app app
COPY scripts scripts
RUN cd app && npx expo export -p web --output-dir dist \
 && cd .. && node -e "import('./scripts/seo.mjs').then((m)=>m.applySeo('app/dist'))" \
 && node scripts/offline-list.mjs app/dist

FROM python:3.14-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 && rm -rf /var/lib/apt/lists/*
COPY --from=web /usr/local/bin/node /usr/local/bin/node
WORKDIR /repo
COPY intel/requirements.txt intel/requirements.txt
RUN pip install --no-cache-dir -r intel/requirements.txt
COPY --from=web /repo/node_modules node_modules
COPY --from=web /repo/app/dist app/dist
COPY package.json ./
COPY backend backend
COPY scripts scripts
COPY intel intel
COPY docs/intel docs/intel
# Run the offline AI/data and spot-execution tests during the image build as a second gate.
RUN python intel/selftest.py && python intel/selftest_spot.py && DATABASE_URL=postgresql://test:test@127.0.0.1:5432/test node --test backend/test/spot-pipeline.test.mjs backend/test/auto-trade-rules.test.mjs
# Free Render has no persistent disk. Bake only the required BTC/ETH history into the image.
RUN LOCALAPPDATA=/tmp INTEL_LIVE_COINS=BTCUSDT,ETHUSDT HISTORY_YEARS=0.83 python intel/fetch_history.py \
 && LOCALAPPDATA=/tmp INTEL_LIVE_COINS=BTCUSDT,ETHUSDT python intel/fetch_spot_history.py \
 && mkdir -p /data/oliskey-alpha/updown-cache /data/oliskey-alpha \
 && cp -a /tmp/oliskey-alpha/updown-cache/all /data/oliskey-alpha/updown-cache/ \
 && cp -a /tmp/oliskey-alpha/spot /data/oliskey-alpha/spot
# The models trained and tested on the owner's PC. The server has no 4-year history until retraining is switched on.
COPY intel/seed-models intel/models
ENV LOCALAPPDATA=/data INTEL_PYTHON=/usr/local/bin/python NODE_ENV=production TRUST_PROXY=1 PYTHONUNBUFFERED=1
# /data is the permanent disk: price history and saved prices stay across deploys
CMD ["sh", "-c", "mkdir -p /data/oliskey-alpha/updown-cache/all && exec node scripts/run-server.mjs"]
