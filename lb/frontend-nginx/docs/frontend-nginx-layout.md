# Frontend + Nginx Deployment Layout

## Objetivo

Esta pasta e a unidade autonoma de deployment responsavel pela exposicao publica da aplicacao.

O componente inclui:

- frontend estatico servido pelo Nginx;
- configuracao Nginx para HTTP, HTTPS/TLS e reverse proxy `/api`;
- ficheiros de pool de backends;
- diretorio local para certificados TLS;
- compose proprio para `lb-1` e `lb-2`;
- scripts de arranque e validacao especificos deste componente.

## Estrutura

```text
frontend-nginx/
  frontend/      HTML, CSS, JavaScript e imagens estaticas
  nginx/         Dockerfile, templates Nginx, backend pools e certs locais
  scripts/       automacao especifica do frontend/nginx
  docs/          documentacao especifica do componente
  tests/         validacoes especificas do componente
  docker-compose.yml
```

## Regras da Migracao

- A logica do frontend e do backend nao foi alterada.
- Os diretorios antigos `frontend/` e `nginx/` continuam no repositorio para preservar o deployment atual da raiz.
- O compose autonomo deste componente nao substitui `docker-compose.load-balancers.yml`; ele prepara uma unidade zipavel para VM/LB.
- O Nginx continua a servir o frontend, redirecionar HTTP para HTTPS, terminar TLS e encaminhar `/api/*` para a pool de backends.

## Backend Pool

Em ambiente Docker local, `nginx/backend_pool.docker.conf` contem:

```text
server backend-1:5000;
server backend-2:5000;
```

O Dockerfile copia esse ficheiro como pool inicial. O compose autonomo tambem monta:

- `nginx/backend_pool.static.conf`
- `nginx/backend_pool.dynamic.conf`

Por defeito, o compose autonomo liga-se a rede interna `ptir-taxi-system_internal_net`, criada pela stack distribuida da raiz, para conseguir resolver `backend-1` e `backend-2`.

Se a rede tiver outro nome, definir antes do arranque:

```powershell
$env:INTERNAL_NETWORK_NAME='nome_da_rede_interna'
```

Em VM, atualizar `nginx/backend_pool.static.conf` com os IPs privados reais dos backends. O ficheiro `nginx/backend_pool.vm.example.conf` serve de modelo.

## TLS Local

Gerar certificados self-signed deste componente:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\generate-local-tls-cert.ps1
```

Ou em Bash:

```bash
./scripts/generate-local-tls-cert.sh
```

Os certificados ficam em:

```text
frontend-nginx/nginx/certs/
```

## Arranque

```powershell
cd frontend-nginx
powershell -ExecutionPolicy Bypass -File .\scripts\start-frontend-nginx.ps1 -Build
```

Depois abrir:

```text
https://localhost
```

## Validacao

```powershell
cd frontend-nginx
powershell -ExecutionPolicy Bypass -File .\tests\validate-compose.ps1
```

Esta validacao confirma ficheiros obrigatorios e executa `docker compose config --quiet`.
