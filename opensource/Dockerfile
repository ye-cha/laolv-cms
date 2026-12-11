FROM node:22-bookworm-slim

RUN mkdir -p /app/data /shell && chown -R 1000:1000 /app /shell

WORKDIR /app

CMD ["node", "server.js"]
