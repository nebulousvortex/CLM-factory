FROM node:22-slim AS frontend
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json vite.config.ts ./
COPY web ./web
COPY app/player/navigation.js ./app/player/navigation.js
RUN npm run build

FROM python:3.14-slim
WORKDIR /app
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 CLM_DATA_DIR=/app/storage
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg inkscape && rm -rf /var/lib/apt/lists/*
COPY requirements.txt ./
RUN pip install --no-cache-dir --require-hashes -r requirements.txt
COPY server.py LICENSE LICENSING.md THIRD_PARTY_NOTICES.md ./
COPY backend ./backend
COPY app ./app
COPY assets ./assets
COPY vendor ./vendor
COPY docs ./docs
COPY --from=frontend /src/dist ./dist
RUN useradd --uid 10001 --create-home studio && mkdir -p /app/storage && chown -R studio:studio /app
USER studio
EXPOSE 8000
VOLUME ["/app/storage"]
CMD ["python","server.py","serve","--host","0.0.0.0"]
