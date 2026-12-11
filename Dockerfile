FROM node:22-bookworm-slim

WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

ENV NODE_ENV=production
RUN chown -R node:node /app/.next
USER node

EXPOSE 3000
# Applies the schema, then runs the web server and the worker together.
CMD ["npm", "start"]
