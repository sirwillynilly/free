FROM node:18-alpine
WORKDIR /usr/src/app
COPY package.json package-lock.json* ./
RUN npm ci --production || npm i --production
COPY . .
EXPOSE 8080
CMD ["node", "server.js"]
