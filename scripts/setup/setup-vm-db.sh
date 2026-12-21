#!/bin/bash
# Setup sparse-checkout para a VM de Base de Dados (MongoDB).
# Corre este script logo apos o git clone para isolar apenas os componentes da BD.

set -e

if [ ! -d ".git" ]; then
    echo "Erro: corre este script dentro do repositorio clonado."
    exit 1
fi

echo "A configurar sparse-checkout para VM de Base de Dados..."

# Inicializa o sparse-checkout em modo non-cone (permite ficheiros individuais)
git sparse-checkout init --no-cone

# Define os ficheiros e pastas necessarios para a VM de BD
git sparse-checkout set \
    README.md \
    docker-compose.database.yml \
    docker-compose.database-vm.yml \
    docker-compose.networks.yml \
    docker-compose.vm-networks.yml \
    mock_data/ \
    scripts/setup/ \
    scripts/db/ \
    scripts/compose-local.sh

# Atualiza a arvore de trabalho
git pull origin $(git branch --show-current)

echo "------------------------------------------------------------"
echo "Pronto! Esta VM contem agora apenas os recursos de Base de Dados."
echo "Ficheiros disponiveis:"
echo " - docker-compose.database.yml (+ variant VM)"
echo " - scripts/ (scripts de gestao de Replica Set e failover)"
echo "------------------------------------------------------------"
