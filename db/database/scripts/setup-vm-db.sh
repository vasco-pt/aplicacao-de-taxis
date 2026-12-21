#!/bin/bash
# Setup sparse-checkout para a VM de Base de Dados (MongoDB).
# Corre este script logo apos o git clone para isolar apenas os componentes da BD.

set -e

if [ ! -d ".git" ]; then
    echo "Erro: corre este script dentro do repositorio clonado."
    exit 1
fi

echo "A configurar sparse-checkout para VM de Base de Dados..."

git sparse-checkout init --no-cone

git sparse-checkout set \
    README.md \
    db/database/

git pull origin $(git branch --show-current)

echo "------------------------------------------------------------"
echo "Pronto! Esta VM contem agora apenas os recursos de Base de Dados."
echo "O diretorio db/database/ contem o docker-compose e os scripts de Replica Set"
echo "e mecanismos de failover, prontos a usar."
echo "------------------------------------------------------------"
