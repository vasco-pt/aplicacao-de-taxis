# Scripts de Automação — PTIR Taxi System

Todos os scripts correm a partir da **raiz do repositório**, do PC local.
Não é necessário entrar manualmente em nenhuma VM — os scripts usam `gcloud` com IAP tunnel.

**Pré-requisito:**
```bash
gcloud auth login
gcloud config set project o-teu-projeto-gcp
```

---

## Chave Mestra — Setup e Destroy automáticos

| Script | Como correr | O que faz |
|--------|------------|-----------|
| `setup.sh` | `./scripts/chave-mestra/setup.sh [--clean]` | Cria toda a infraestrutura (BD + App + LB) de uma vez. `--clean` destrói tudo antes de recriar. |
| `setup-populate.sh` | `./scripts/chave-mestra/setup-populate.sh` | Igual ao `setup.sh` (sem bastion) + popula a BD com dados de demo no final. |
| `destroy.sh` | `./scripts/chave-mestra/destroy.sh [--yes]` | Apaga todas as VMs PTIR; preserva templates e IPs estáticos. `--yes` ignora confirmação. |

```bash
./scripts/chave-mestra/setup.sh           # infraestrutura completa (~8-10 min, warm)
./scripts/chave-mestra/setup.sh --clean   # destroy + setup numa linha
./scripts/chave-mestra/destroy.sh --yes   # limpa tudo
```

---

## Tabela Completa dos Scripts Principais

### Base de Dados (`scripts/db/`)

| Script | Como correr | O que faz | Argumentos | Sem args |
|--------|------------|-----------|------------|---------|
| `create_db_primary.sh` | `./scripts/db/create_db_primary.sh [N]` | Cria `ptir-db-N-w2` com MongoDB PRIMARY do replica set rs0 | `N` = número da VM (default: 1) | cria `ptir-db-1-w2` |
| `create_db_backup.sh` | `./scripts/db/create_db_backup.sh [N1 [N2]]` | Cria `ptir-db-N2-w2` com SECONDARY + ARBITER, junta ao replica set da PRIMARY em `ptir-db-N1-w2` | `N1` = PRIMARY (default: 1); `N2` = BACKUP (default: 2) | cria `ptir-db-2-w2` ligada a `ptir-db-1-w2` |
| `kill_db_primary.sh` | `./scripts/db/kill_db_primary.sh [N]` | Para a VM de BD (simula falha de hardware); MongoDB auto-elege novo PRIMARY em ~30s | `N` = número da VM a parar (opcional) | detecta e para a PRIMARY actual |
| `promote_db_backup.sh` | `./scripts/db/promote_db_backup.sh [N]` | Promove SECONDARY a PRIMARY (stepDown + stepUp via mongosh) | `N` = VM a promover (opcional) | promove menor SECONDARY se não há PRIMARY; se há PRIMARY não faz nada (exit 0) |
| `populate_db.sh` | `./scripts/db/populate_db.sh` | Seed da BD com dados de demo; modo interativo com confirmações antes de sobrescrever | nenhum | pede confirmação se BD já tiver dados; oferece promover PRIMARY se não existir |

### App Servers (`scripts/be/`)

| Script | Como correr | O que faz | Argumentos | Sem args |
|--------|------------|-----------|------------|---------|
| `create_app_server.sh` | `./scripts/be/create_app_server.sh [N]` | Cria `ptir-app-N-w2`; se for slot 1, faz seed automático da BD (se ainda não tiver dados) | `N` = slot ou `ptir-app-N-w2` (opcional) | auto-detecta próximo slot livre |
| `kill_app_server.sh` | `./scripts/be/kill_app_server.sh [N]` | Para `ptir-app-N-w2` e remove do pool do nginx (N≥3 → pool dinâmico) | `N` = slot ou `ptir-app-N-w2` (opcional) | para o servidor com N mais alto |

### Load Balancers (`scripts/nginx-lb-fe/`)

| Script | Como correr | O que faz | Argumentos | Sem args |
|--------|------------|-----------|------------|---------|
| `create_lb.sh` | `./scripts/nginx-lb-fe/create_lb.sh [N]` | Cria `ptir-lb-N-w2` com IP público estático; nginx serve taxi.example.com | `N` = número do LB (default: 1) | cria `ptir-lb-1-w2` com IP 203.0.113.10 |
| `create_lb_backup.sh` | `./scripts/nginx-lb-fe/create_lb_backup.sh [N]` | Cria `ptir-lb-N-w2` em standby sem IP público | `N` = número do LB standby (opcional) | próximo slot livre (começa em 2) |
| `kill_lb_primary.sh` | `./scripts/nginx-lb-fe/kill_lb_primary.sh [N]` | Para nginx em `ptir-lb-N-w2` (VM fica ligada); taxi.example.com fica inacessível | `N` = número do LB (opcional) | detecta o LB com IP público e para o nginx |
| `promote_lb_backup.sh` | `./scripts/nginx-lb-fe/promote_lb_backup.sh [N1 [N2]]` | Move IP estático de `lb-N1` para `lb-N2`; detecta IP dinamicamente; taxi.example.com passa para o novo LB | `N1` = LB ativo (default: 1); `N2` = LB standby (default: 2) | move IP de `lb-1` para `lb-2` |

---

## Sequências de Demo (Avaliação)

### Setup Completo
```bash
# Método rápido (recomendado):
./scripts/chave-mestra/setup.sh

# OU equivalente manual:
./scripts/db/create_db_primary.sh           # 1. BD primária (PRIMARY)
./scripts/db/create_db_backup.sh            # 2. BD secundária (SECONDARY + ARBITER)
./scripts/be/create_app_server.sh           # 3. app-1  ← faz seed automático
./scripts/be/create_app_server.sh           # 4. app-2
./scripts/nginx-lb-fe/create_lb.sh          # 5. LB ativo (IP público)
./scripts/nginx-lb-fe/create_lb_backup.sh   # 6. LB standby
```

### Failover da Base de Dados
```bash
./scripts/db/kill_db_primary.sh             # para db-1 → db-2 auto-elege PRIMARY (~30s)
./scripts/db/promote_db_backup.sh           # confirma/força db-2 como PRIMARY
```

### Failover do Load Balancer
```bash
./scripts/nginx-lb-fe/kill_lb_primary.sh    # para nginx em lb-1
./scripts/nginx-lb-fe/promote_lb_backup.sh  # lb-2 recebe IP → taxi.example.com online
```

### Escalabilidade Horizontal
```bash
./scripts/be/create_app_server.sh           # adiciona ptir-app-3-w2 ao LB
./scripts/be/kill_app_server.sh             # remove ptir-app-3-w2 do LB
```

---

## Arquitectura de Rede

```
            Internet
                │  TCP 80/443
                ▼
  ┌─────────────────────────────────┐
  │  Load Balancer  (nginx)         │
  │  ptir-lb-1-w2   10.154.0.21    │  ← activo (IP público 203.0.113.10)
  │  ptir-lb-2-w2   10.154.0.25    │  ← standby (sem IP público)
  └──────────────┬──────────────────┘
                 │  TCP 5001/5002
                 ▼
  ┌─────────────────────────────────┐
  │  App Servers  (Node.js)         │
  │  ptir-app-1-w2  10.154.0.22    │  ← pool estático nginx
  │  ptir-app-2-w2  10.154.0.23    │  ← pool estático nginx
  │  ptir-app-3-w2+ calculado      │  ← pool dinâmico nginx
  └──────────────┬──────────────────┘
                 │  TCP 27017-27019
                 ▼
  ┌─────────────────────────────────┐
  │  Base de Dados  (MongoDB rs0)   │
  │  ptir-db-1-w2  10.154.0.24     │  ← PRIMARY
  │  ptir-db-2-w2  10.154.0.29     │  ← SECONDARY + ARBITER
  └─────────────────────────────────┘
```

Tráfego só flui numa direcção: **Internet → LB → App → BD**.
Nenhuma camada inicia ligações para a camada acima.

---

## Credenciais de Demo (após `populate_db.sh` ou `setup.sh`)

| Tipo | NIF | Password | Roles |
|------|-----|----------|-------|
| Admin puro | 999999999 | admin123 | admin |
| Admin puro | 888888888 | admin456 | admin |
| **Gestor puro** | **200000001** | **gestor456** | gestor |
| **Motorista puro** | **100000010** | **joaquim123** | driver |
| Motorista puro | 100000011 | marta123 | driver |
| Todos os roles | 200000003 | luisa123 | admin + gestor + driver + passageiro |
| Passageiro | 100000002 | ana123 | passageiro |
| Passageiro | 100000003 | bruno123 | passageiro |

---

## Compatibilidade

| Sistema | Scripts `.sh` |
|---------|--------------|
| Linux / macOS | directamente no terminal |
| Windows (WSL) | dentro do WSL |
| Google Cloud Shell | recomendado para avaliação |

---

## Testes de Carga e Segurança

```bash
# Teste de carga (Locust) — requer Docker ou pip install
./scripts/run-locust-load-test.sh                         # 20 utilizadores, 2 min
./scripts/run-locust-load-test.sh --users 50 --run-time 5m

# Scan de vulnerabilidades (nmap) — requer nmap instalado
./scripts/run-nmap-vulnerability-test.sh                  # testa 203.0.113.10
```
