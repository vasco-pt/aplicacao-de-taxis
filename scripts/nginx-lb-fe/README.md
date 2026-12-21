# scripts/nginx-lb-fe — Load Balancers e Frontend

Scripts para criar e gerir as VMs de load balancer no GCP.
Correm a partir do PC local via `gcloud`; não é necessário entrar manualmente nas VMs.

## Arquitectura

```
ptir-lb-1-w2  10.154.0.21  IP público: 203.0.113.10  →  ATIVO (taxi.example.com)
ptir-lb-2-w2  10.154.0.25  sem IP público             →  STANDBY
```

Configuração ativo-passivo: apenas o LB com IP estático serve tráfego externo.
O IP estático é único (`ptir-lb-1-static-ip`) e move-se entre VMs durante o failover.

---

## Scripts

### `create_lb.sh [N]`

Cria o load balancer ativo com IP público estático.

| Argumento | Default | Descrição |
|-----------|---------|-----------|
| `N` | `1` | Número do LB → cria `ptir-lb-N-w2` com IP estático `ptir-lb-N-static-ip` |

```bash
./scripts/nginx-lb-fe/create_lb.sh      # cria ptir-lb-1-w2 (taxi.example.com)
./scripts/nginx-lb-fe/create_lb.sh 1    # idem
```

Usa `--async` internamente: submete a criação sem bloquear e aguarda RUNNING via polling.

---

### `create_lb_backup.sh [N]`

Cria o load balancer em standby (sem IP público).

| Argumento | Default | Descrição |
|-----------|---------|-----------|
| `N` | próximo livre ≥ 2 | Número do LB standby → cria `ptir-lb-N-w2` sem IP público |

```bash
./scripts/nginx-lb-fe/create_lb_backup.sh      # próximo slot livre
./scripts/nginx-lb-fe/create_lb_backup.sh 2    # cria ptir-lb-2-w2
```

Erro se N corresponder ao LB ativo (já tem IP público).
Usa `--async` internamente: submete a criação sem bloquear e aguarda RUNNING via polling.

---

### `kill_lb_primary.sh [N]`

Para o nginx no LB ativo (a VM fica ligada).

| Argumento | Default | Descrição |
|-----------|---------|-----------|
| `N` | auto-deteta | Para nginx em `ptir-lb-N-w2`; sem N, detecta o LB com IP público |

```bash
./scripts/nginx-lb-fe/kill_lb_primary.sh      # detecta e para o LB ativo
./scripts/nginx-lb-fe/kill_lb_primary.sh 1    # para nginx em lb-1
```

A VM continua ligada — só o container nginx é parado.
Sem VMs LB a correr → sai imediatamente com erro.

---

### `promote_lb_backup.sh [N_ATIVO [N_STANDBY]]`

Promove o LB standby a ativo, reatribuindo o IP estático.

| Argumento | Default | Descrição |
|-----------|---------|-----------|
| `N_ATIVO` | `1` | LB que actualmente tem o IP público |
| `N_STANDBY` | `2` | LB standby a promover (tem de estar RUNNING) |

```bash
./scripts/nginx-lb-fe/promote_lb_backup.sh          # lb-2 assume IP de lb-1
./scripts/nginx-lb-fe/promote_lb_backup.sh 1 2      # idem
./scripts/nginx-lb-fe/promote_lb_backup.sh 1 3      # lb-3 assume IP de lb-1
```

O IP estático é detectado dinamicamente (por endereço ou por nome reservado),
pelo que funciona independentemente de qual VM tinha o IP antes.

Pré-requisito: `ptir-lb-N_STANDBY-w2` tem de estar no estado RUNNING.

---

## Sequência típica

```bash
./scripts/nginx-lb-fe/create_lb.sh           # criar LB ativo (lb-1)
./scripts/nginx-lb-fe/create_lb_backup.sh    # criar LB standby (lb-2)

# Demonstrar failover:
./scripts/nginx-lb-fe/kill_lb_primary.sh     # para nginx em lb-1
./scripts/nginx-lb-fe/promote_lb_backup.sh   # lb-2 assume IP → taxi.example.com online
```
