FROM node:18-alpine
WORKDIR /app

COPY package*.json ./

# Instala as dependências dentro do ambiente Linux do Docker
RUN npm install

#RUN npm ci --omit=dev

COPY . .

EXPOSE 5000

CMD ["npm", "start"]
