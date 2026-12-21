FROM nginx:1.25-alpine

# Remove a config default do nginx
RUN rm /etc/nginx/conf.d/default.conf

# Diretoria separada para includes parciais usados dentro de blocos especificos
RUN mkdir -p /etc/nginx/includes

# Copia a nossa config como template para permitir dominio publico por variavel
COPY nginx.docker.conf /etc/nginx/templates/app.conf.template
COPY backend_pool.docker.conf /etc/nginx/includes/backend_pool.static.conf
COPY backend_pool.dynamic.conf /etc/nginx/includes/backend_pool.dynamic.conf

EXPOSE 80 443
