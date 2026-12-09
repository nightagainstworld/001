# 可选：自建服务器时用（$3–5/月 VPS）
# docker build -t eth-strategy . && docker run -p 8080:80 eth-strategy
FROM nginx:alpine
COPY index.html styles.css app.js config.js report.js data.js manifest.webmanifest sw.js icon.svg /usr/share/nginx/html/
COPY reports /usr/share/nginx/html/reports
EXPOSE 80
