FROM node:22-bookworm-slim

ENV TZ=Asia/Shanghai \
    PORT=8080

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install --omit=dev --no-audit --no-fund

COPY . .

# 媒体目录由部署时挂载（compose 里映射 NAS 上的影音文件夹），数据（简介/笔记/续播/封面）放 /app/data
VOLUME ["/app/data"]
EXPOSE 8080

CMD ["node", "server/index.js"]
