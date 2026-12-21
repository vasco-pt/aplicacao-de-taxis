#!/bin/bash
# Setup sparse-checkout para a VM NGINX + Frontend.
# Corre este script logo apos o git clone.

set -e

if [ ! -d ".git" ]; then
    echo "Erro: corre este script dentro do repositorio clonado."
    exit 1
fi

echo "A configurar sparse-checkout para VM NGINX..."

git sparse-checkout init --no-cone

git sparse-checkout set \
    README.md \
    docker-compose.load-balancers.yml \
    docker-compose.nginx-vm.yml \
    docker-compose.vm-networks.yml \
    lb/nginx/ \
    lb/frontend/ \
    scripts/

git pull

echo "Pronto. Esta VM contem lb/nginx/, lb/frontend/ e os compose files do LB."
