FROM docker:27-cli

RUN apk add --no-cache nodejs

WORKDIR /opt/installer
COPY server.js /opt/installer/server.js

ENV PORT=8099
EXPOSE 8099
ENTRYPOINT ["node", "/opt/installer/server.js"]
