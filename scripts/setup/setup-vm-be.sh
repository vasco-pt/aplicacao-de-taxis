#!/bin/bash
# Setup sparse-checkout para a VM de Backend (vm-be-fe).
# Corre este script logo apos o git clone.

set -e

if [ ! -d ".git" ]; then
    echo "Erro: corre este script dentro do repositorio clonado."
    exit 1
fi

echo "A configurar sparse-checkout para VM Backend..."

git sparse-checkout init --no-cone

git sparse-checkout set \
    README.md \
    docker-compose.backends.yml \
    docker-compose.backend-vm.yml \
    docker-compose.networks.yml \
    docker-compose.vm-networks.yml \
    app/backend/ \
    scripts/setup/ \
    scripts/be/ \
    scripts/compose-local.sh

git pull origin "$(git branch --show-current)"

echo "------------------------------------------------------------"
echo "Pronto! Esta VM contem agora apenas os recursos de Backend."
echo "Ficheiros disponiveis:"
echo " - docker-compose.backends.yml (+ variant VM)"
echo " - app/backend/ (codigo da aplicacao)"
echo " - scripts/ (scripts de gestao de instancias)"
echo "------------------------------------------------------------"
echo ""
echo "Para arrancar o backend nesta VM:"
echo "  export BACKEND_BIND_IP=<IP_PRIVADO_DESTA_VM>"
echo "  docker compose -f docker-compose.vm-networks.yml \\"
echo "                 -f docker-compose.backends.yml \\"
echo "                 -f docker-compose.backend-vm.yml \\"
echo "                 up -d --build backend-1 backend-2"
