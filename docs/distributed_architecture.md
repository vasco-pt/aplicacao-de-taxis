# Arquitetura Distribuida

## Estado real

Esta pagina descreve a arquitetura alvo e a configuracao disponivel no repositorio.

Resumo honesto:
- a arquitetura Docker local esta configurada com load balancers, backends, redes separadas e MongoDB replica set;
- o modo ativo-passivo dos load balancers e local/scripted, nao VRRP/Keepalived nem VIP automatico;
- HTTPS local usa certificado self-signed;
- Google Cloud e bastion estao preparados por scripts, mas nao devem ser apresentados como runtime comprovado sem validacao no ambiente cloud real.

## Objetivo

Esta configuracao fecha a base da arquitetura distribuida para PTIR com:
- `lb-1` como load balancer principal
- `lb-2` como standby local
- `backend-1` e `backend-2` como servidores aplicacionais
- `mongo-primary` e `mongo-backup` em replica set `rs0`
- redes `external_net` e `internal_net`
- exposicao de portas limitada ao host local

## Servicos

- `lb-1`: load balancer principal, exposto apenas no host local em `http://localhost` e `https://localhost`
- `lb-2`: standby local, exposto apenas em `http://127.0.0.1:8080` e `https://127.0.0.1:8443`
- `backend-1`: servidor aplicacional 1
- `backend-2`: servidor aplicacional 2
- `mongo-primary`: base de dados principal
- `mongo-backup`: replica secundaria
- `mongo-init`: inicializacao do replica set Mongo

## Redes

- `external_net`: rede de entrada do cliente para os load balancers
- `internal_net`: rede privada entre load balancers, backends e base de dados

Para o cenario entre VMs, a rede interna deixa de ser apenas a bridge Docker local e passa a corresponder tambem a rede privada/VPC da cloud. Nesse modo, o Nginx deve apontar para os IPs privados das VMs aplicacionais.

## Fluxo

```text
cliente -> HTTPS lb-1 (frontend estatico + proxy /api) -> HTTP interno backend-1/backend-2 -> mongo-primary/mongo-backup
```

## Diagrama final de componentes e redes

```text
Internet / cliente
  |
  | HTTPS 443 / HTTP 80
  v
external_net / IP publico do load balancer
  |
  +--> lb-1 (ativo)
  |      - Nginx
  |      - serve frontend estatico
  |      - encaminha /api/* para backend_pool
  |
  +--> lb-2 (standby local ou promovido por script)
         - Nginx
         - assume 80/443 quando promovido

Rede administrativa
  |
  +--> bastion / maquina de administracao
         - acesso SSH as VMs
         - origem unica de SSH para VMs geridas
         - execucao de scripts gcloud/deploy/testes
         - nao faz parte do trafego normal da aplicacao

internal_net / VPC privada
  |
  +--> app-vm-1
  |      +--> backend-1
  |      +--> backend-2
  |
  +--> app-vm-2
  |      +--> backend-1
  |      +--> backend-2
  |
  +--> db-vm
         +--> mongo-primary
         +--> mongo-backup
         +--> mongo-arbiter
```

### Comunicacoes principais

| Origem | Destino | Porta/protocolo | Objetivo |
|---|---|---|---|
| Cliente | `lb-1` ou `lb-2` promovido | TCP 80/443 | Entrada publica HTTP/HTTPS |
| Load balancer | Backends | TCP 5000 local ou 5001-5002 entre VMs | Proxy de `/api/*` para servidores aplicacionais |
| Backends | MongoDB replica set | TCP 27017-27019 entre VMs | Leitura/escrita na base de dados |
| Admin | `ptir-bastion` | TCP 22 SSH | Entrada administrativa |
| `ptir-bastion` | VMs geridas | TCP 22 SSH | Administracao, deploy e diagnostico |
| Scripts locais/admin | Google Cloud API | HTTPS | Criacao de VMs, metadata, firewall e deploy |

### Nota sobre bastion

O bastion representa o ponto de administracao usado para SSH, deploy e diagnostico. O repositorio cria `ptir-bastion` por defeito no fluxo `gcloud-create-vms.ps1` e inclui scripts para distribuir a chave SSH do bastion pelas VMs geridas. A politica e: SSH externo entra no bastion; SSH para `ptir-lb-1`, `ptir-app-1`, `ptir-app-2` e `ptir-db-1` so e permitido a partir da tag `ptir-bastion`.


## Portas

- `lb-1`: `127.0.0.1:80:80` e `127.0.0.1:443:443`
- `lb-2`: `127.0.0.1:8080:80` e `127.0.0.1:8443:443`
- backends e Mongo: sem publicacao de portas no host

## Restricao de exposicao

- apenas os load balancers publicam portas no host
- a publicacao fica limitada ao loopback (`127.0.0.1`) para evitar acesso externo direto
- `backend-1`, `backend-2`, `mongo-primary`, `mongo-backup` e `mongo-init` ficam acessiveis apenas pela `internal_net`
- o acesso de cliente deve passar sempre pelo `lb-1` ou pelo `lb-2` promovido

Para validar isto de forma automatica, usar `scripts\test-service-exposure.ps1`.

## Separacao entre frontend e API

No modo distribuido:
- o `nginx` serve diretamente os ficheiros do frontend
- os pedidos `GET /`, `GET /consola`, `/css/*`, `/js/*` e `/images/*` ficam no proprio load balancer
- apenas os pedidos em `/api/*` seguem para a pool de `backend-1` e `backend-2`
- a pool de backends fica separada entre `backend_pool.static.conf` e `backend_pool.dynamic.conf`, permitindo usar DNS Docker local ou IPs privados de VMs

Isto reduz trafego desnecessario para os servidores aplicacionais e deixa a fronteira entre interface web e API mais clara.

## HTTPS/TLS

O TLS e terminado no Nginx dos load balancers. O trafego externo usa HTTPS nas portas `443` e `8443`; o trafego entre Nginx e servidores aplicacionais permanece HTTP dentro da `internal_net`.

Este HTTPS e local e depende da geracao previa de um certificado self-signed. Nao representa TLS de producao nem certificado emitido por CA valida.

Antes do primeiro arranque local, gerar o certificado self-signed:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\generate-local-tls-cert.ps1
```


## Modo ativo-passivo dos load balancers

Nesta fase o ativo-passivo foi implementado como standby local controlado por scripts PowerShell:
- `scripts\promote-lb2.ps1`: promove o `lb-2` para a porta `80`
- `scripts\restore-lb1.ps1`: devolve `lb-2` a standby e reativa `lb-1`
- `scripts\monitor-lb1.ps1`: monitoriza o estado/health do `lb-1` e promove o `lb-2` quando o threshold de falhas e atingido

Tambem existem scripts Bash para operacoes base de automacao:
- `scripts/create_lb.sh`: cria ou arranca o `lb-1`
- `scripts/create_lb_backup.sh`: cria ou restaura o `lb-2` em standby
- `scripts/kill_lb_primary.sh`: para o `lb-1` para simular falha
- `scripts/promote_lb_backup.sh`: promove o `lb-2` para as portas `80/443`

Isto nao e VRRP/Keepalived nem VIP automatico de producao. E uma implementacao local, demonstravel e coerente para a avaliacao.

## Extensao para Google Cloud

Esta seccao descreve a preparacao para Google Cloud. Os scripts criam VMs, metadata, startup script e regras de firewall quando executados com permissoes adequadas, mas a existencia destes scripts nao prova, por si so, runtime cloud validado.

A configuracao declarativa de network, subnet e firewall fica automatizada em `bastion/scripts/configure-gcloud-networking-firewall.ps1` (`US-00 AUTO.03`). O parametro `-EnsureFirewall` de `gcloud-create-vms.ps1` passa pelo mesmo script, para evitar configurar regras manualmente no painel Google Cloud.

Para operacao diaria, `bastion/scripts/invoke-gcloud-workflow.ps1` integra a CLI nos workflows Google Cloud (`US-00 OPS.02`): valida `gcloud` e encaminha tarefas como `networking`, `create-vms`, `deploy`, `test-networking` e `test-bastion`.

Quando o `lb-1` for colocado numa VM Compute Engine, o acesso externo nao deve depender de um IP efemero. Para esse cenario foi adicionado o script `scripts\assign_lb1_static_ip.ps1`, que:
- reserva o IP efemero atual como estatico, quando a VM ja tem endereco publico
- ou cria e associa um novo IP estatico regional, quando a VM ainda nao tem IP externo


## Arranque

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\compose-local.ps1 up -Build -Detach
```

O projeto nao depende de `docker-compose.yml` monolitico. O wrapper acima executa os ficheiros Compose separados:

```powershell
docker compose `
  -f docker-compose.networks.yml `
  -f docker-compose.database.yml `
  -f docker-compose.backends.yml `
  -f docker-compose.load-balancers.yml `
  up --build -d
```


## Testes recomendados

### 1. Validar balanceamento aplicacional

```powershell
curl.exe -k https://localhost/api/health
```

Repetir varias vezes e observar o campo `instance` para ver `backend-1` e `backend-2`.

### 2. Validar falha de um backend

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\compose-local.ps1 stop backend-1
curl.exe -k https://localhost/api/health
powershell -ExecutionPolicy Bypass -File .\scripts\compose-local.ps1 start backend-1
```

### 2A. Validar falhas com multiplos servidores

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\test-multiple-backends-down.ps1 -AutoCreateMissingBackends
```

### 2B. Validar que o Nginx nao bloqueia com backends inativos

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\test-nginx-inactive-backends.ps1
```

### 2C. Validar distribuicao de carga

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\test-load-distribution.ps1
```

### 3. Validar standby do load balancer secundario

```powershell
curl.exe http://127.0.0.1:8080/nginx-health
curl.exe -k https://127.0.0.1:8443/nginx-health
curl.exe -k https://127.0.0.1:8443/api/health
```

### 3A. Validar restricao de exposicao de servicos

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\test-service-exposure.ps1
```

Este teste confirma que apenas `lb-1` e `lb-2` publicam portas no host e que os restantes servicos continuam isolados na `internal_net`.

### 3B. Validar restricoes de comunicacao entre VMs

```powershell
powershell -ExecutionPolicy Bypass -File .\bastion\scripts\test-vm-communication-restrictions.ps1 `
  -ProjectId "meu-projeto-gcp" `
  -Zone "europe-west2-b"
```

Este teste valida `US-00 TST.16` no Google Cloud: `lb -> app` e `app -> db` sao permitidos nas portas esperadas, enquanto caminhos como `lb -> db`, `app -> lb`, `db -> app` e `app -> app` ficam bloqueados.

### 4. Promover manualmente o lb-2

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\promote-lb2.ps1
```

Depois testar:

```powershell
curl.exe -k https://localhost/nginx-health
curl.exe -k https://localhost/api/health
```

### 5. Restaurar o lb-1

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\restore-lb1.ps1
```

### 6. Monitorizar falha do lb-1

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\monitor-lb1.ps1
```

Este script monitoriza o estado real do container `lb-1`, nao o `localhost`, para evitar loops falsos de recuperacao.

### 7. Validar falha do load balancer

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\test-lb-failover.ps1
```

Este teste:

- repoe o estado nominal dos load balancers
- arranca o monitor automatico do `lb-1`
- para o `lb-1` para simular falha real
- valida que o `lb-2` assume `https://localhost`
- restaura o ambiente no fim do cenario

### 8. Validar failover da base de dados

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\test-db-failover.ps1
```

Este teste:

- identifica automaticamente o no primario atual
- executa `db.adminCommand({ replSetStepDown: 60, force: true })` nesse no
- aguarda a promocao do no redundante
- confirma que a aplicacao continua a responder atraves de um endpoint suportado pela BD
