# scripts/be — Servidores Aplicacionais

Scripts para criar e remover VMs de backend no GCP.
Correm a partir do PC local via `gcloud`; não é necessário entrar manualmente nas VMs.

## Arquitectura

```
ptir-app-1-w2  10.154.0.22  →  pool estático nginx (sempre incluído)
ptir-app-2-w2  10.154.0.23  →  pool estático nginx (sempre incluído)
ptir-app-3-w2+ calculado    →  pool dinâmico nginx (adicionado/removido em runtime)
```

Sem IP público — acesso apenas via LB.

---

## Scripts

### `create_app_server.sh [N | ptir-app-N-w2]`

Cria uma VM de servidor aplicacional.

| Argumento | Default | Descrição |
|-----------|---------|-----------|
| `N` | próximo livre | Slot da VM → cria `ptir-app-N-w2` |
| `ptir-app-N-w2` | — | Nome completo (equivalente a passar N) |

```bash
./scripts/be/create_app_server.sh                # próximo slot livre
./scripts/be/create_app_server.sh 3              # cria ptir-app-3-w2
./scripts/be/create_app_server.sh ptir-app-3-w2  # idem
```

Usa `--async` internamente: submete a criação sem bloquear e aguarda RUNNING via polling.

Para N≥3: adiciona automaticamente o IP ao pool dinâmico do nginx e faz reload.

**Seed automático no slot 1:** ao criar `ptir-app-1-w2`, o script verifica se a BD já
tem dados — se não tiver, corre `populate_db.sh` em modo automático. Se não houver
PRIMARY disponível, tenta promover um SECONDARY; se não conseguir, avisa e continua
sem fazer seed.

---

### `kill_app_server.sh [N | ptir-app-N-w2]`

Termina uma VM de backend e remove-a do pool do nginx.

| Argumento | Default | Descrição |
|-----------|---------|-----------|
| `N` | N mais alto a correr | Para `ptir-app-N-w2` |
| `ptir-app-N-w2` | — | Nome completo (equivalente a passar N) |

```bash
./scripts/be/kill_app_server.sh                # para o de N mais alto
./scripts/be/kill_app_server.sh 3              # para ptir-app-3-w2
./scripts/be/kill_app_server.sh ptir-app-3-w2  # idem
```

Sem app VMs a correr → sai imediatamente com erro.

---

## Sequência típica

```bash
./scripts/be/create_app_server.sh    # cria app-1 (+ seed automático se BD vazia)
./scripts/be/create_app_server.sh    # cria app-2

# Demonstrar escalabilidade:
./scripts/be/create_app_server.sh    # adiciona app-3 ao pool do LB
./scripts/be/kill_app_server.sh      # remove app-3 do pool do LB
```
