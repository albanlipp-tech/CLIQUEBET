# Cliquebet — image de production
FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server ./server
COPY public ./public
COPY scripts ./scripts
# La base SQLite vit dans /data : monte un disque persistant à cet endroit
ENV DATA_DIR=/data PORT=8080
RUN mkdir -p /data && chown node:node /data && chmod +x scripts/docker-entrypoint.sh
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Le script de démarrage prépare le dossier de données puis lance l'app sous l'utilisateur « node » (jamais root)
ENTRYPOINT ["scripts/docker-entrypoint.sh"]
CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.js"]
