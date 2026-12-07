# Build context: repository root (the app imports packages/core).
#   docker build -f web/Dockerfile --build-arg VITE_API_URL=https://api.example.com .
FROM node:22-alpine AS build
WORKDIR /src
COPY web/package.json web/package-lock.json web/
RUN cd web && npm ci
COPY packages/core packages/core
COPY web web
ARG VITE_API_URL=http://localhost:8000
ARG VITE_ENTRA_TENANT_ID=
ARG VITE_ENTRA_CLIENT_ID=
ARG VITE_API_SCOPE=
ENV VITE_API_URL=$VITE_API_URL VITE_ENTRA_TENANT_ID=$VITE_ENTRA_TENANT_ID \
    VITE_ENTRA_CLIENT_ID=$VITE_ENTRA_CLIENT_ID VITE_API_SCOPE=$VITE_API_SCOPE
RUN cd web && npm run build

FROM nginx:1.27-alpine
COPY web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /src/web/dist /usr/share/nginx/html
EXPOSE 80
