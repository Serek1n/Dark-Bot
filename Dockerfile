# The prebuilt sqlite3 binary for Linux x64 needs glibc >= 2.38.
FROM node:26-trixie-slim

# ffmpeg and yt-dlp (needs python3) are required for music.
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates curl python3 \
  && curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/yt-dlp -o /usr/local/bin/yt-dlp \
  && echo '64dc23fcd1838b1c085d20b4e60c63add7d8847f93348f58f28dc91ddf9a07cf  /usr/local/bin/yt-dlp' | sha256sum -c - \
  && chmod 0755 /usr/local/bin/yt-dlp \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package*.json ./
COPY scripts/tar-compat/ ./scripts/tar-compat/
# the lock file pins the exact versions; the native opus package is optional (opusscript is the fallback)
# onnxruntime-node: only its CPU part is used — no CUDA download during the install
# node-llama-cpp («ИИ-собеседник»): its prebuilt CPU binary is used, nothing is built or downloaded during the install
ENV ONNXRUNTIME_NODE_INSTALL=skip NODE_LLAMA_CPP_SKIP_DOWNLOAD=true
RUN npm ci --omit=dev && node -e "require('sqlite3')"
COPY . .

RUN npm install -g pm2@5 && mkdir -p /app/data && chown -R node:node /app

# not root
USER node
VOLUME ["/app/data"]

CMD ["pm2-runtime", "start", "ecosystem.config.js"]
