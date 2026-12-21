#!/bin/bash
# Setup para ambiente de desenvolvimento local.
# Ve o repositorio completo, sem restricoes.

set -e

if [ ! -d ".git" ]; then
    echo "Erro: corre este script dentro do repositorio clonado."
    exit 1
fi

echo "A configurar ambiente de desenvolvimento..."

git sparse-checkout disable
git pull

echo "Pronto. Tens acesso a todo o repositorio."
