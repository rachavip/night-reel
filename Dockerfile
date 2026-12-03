FROM node:22-bookworm-slim

ENV TZ=Asia/Shanghai \
    PORT=8080

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install --omit=dev --no-audit --no-fund

COPY . .

# 构建期混淆：server/ 与 public/js/ 就地换成混淆版本，镜像里的代码难以阅读。
# 仓库里保存的始终是可读源码；混淆器只在构建时用——安装、混淆、prune
# 放在同一个 RUN 里，它和它的依赖不会残留到镜像层，体积不受影响。
RUN npm install --no-save --no-package-lock --no-audit --no-fund javascript-obfuscator@5 \
 && node scripts/obfuscate.js \
 && npm prune --omit=dev --no-audit --no-fund

# 媒体目录由部署时挂载（compose 里映射 NAS 上的影音文件夹），数据（简介/笔记/续播/封面）放 /app/data
VOLUME ["/app/data"]
EXPOSE 8080

CMD ["node", "server/index.js"]
