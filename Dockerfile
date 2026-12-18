FROM node:26-bookworm-slim

# ffmpeg and yt-dlp (needs python3) are required for music; build tools are for the optional native opus encoder
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates curl python3 \
  && curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp \
  && chmod 0755 /usr/local/bin/yt-dlp \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package*.json ./
# the lock file pins the exact versions; the native opus package is optional (opusscript is the fallback)
# onnxruntime-node: only its CPU part is used — no CUDA download during the install
# node-llama-cpp («ИИ-собеседник»): its prebuilt CPU binary is used, nothing is built or downloaded during the install
ENV ONNXRUNTIME_NODE_INSTALL=skip NODE_LLAMA_CPP_SKIP_DOWNLOAD=true
RUN npm ci --omit=dev
COPY . .

RUN npm install -g pm2@5 && mkdir -p /app/data && chown -R node:node /app

# not root
USER node
VOLUME ["/app/data"]

CMD ["pm2-runtime", "start", "ecosystem.config.js"]
