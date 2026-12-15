# Plumo as a self-contained container: a tiny nginx serving the static game.
# Build from the game/ folder:  docker build -f deploy/Dockerfile -t plumo .
# Run:                          docker run -d --name plumo --restart unless-stopped -p 8090:80 plumo
FROM nginx:1.27-alpine
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY public /usr/share/nginx/html
