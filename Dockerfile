FROM node:22-slim
ENV NODE_ENV=production TZ=Asia/Jakarta HOST=0.0.0.0 PORT=4777 DATA_DIR=/data
# Cukup CPU; pustaka CUDA tidak perlu diunduh.
ENV ONNXRUNTIME_NODE_INSTALL=skip ONNXRUNTIME_NODE_INSTALL_CUDA=skip
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY server.js ./
COPY src ./src
COPY public ./public
COPY model ./model
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 4777
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD ["node", "-e", "fetch('http://127.0.0.1:4777/masuk.html').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
