FROM node:20-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

ARG VITE_API_BASE_URL=/api
ARG VITE_AI_WS_URL=wss://drivelinker.online/ai/ws/detect
ARG VITE_AI_HTTP_URL=https://drivelinker.online/ai

ENV VITE_API_BASE_URL=$VITE_API_BASE_URL
ENV VITE_AI_WS_URL=$VITE_AI_WS_URL
ENV VITE_AI_HTTP_URL=$VITE_AI_HTTP_URL

COPY . .
RUN npm run build

FROM nginx:alpine AS runner
COPY --from=builder /app/dist /usr/share/nginx/html
RUN printf 'server {\n\
  listen 80;\n\
  root /usr/share/nginx/html;\n\
  index index.html;\n\
  location / {\n\
    try_files $uri $uri/ /index.html;\n\
  }\n\
}\n' > /etc/nginx/conf.d/default.conf

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
