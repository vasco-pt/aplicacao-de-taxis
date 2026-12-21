# scripts/db — Base de Dados MongoDB

Scripts para criar e gerir as VMs de base de dados no GCP.
Correm a partir do PC local via `gcloud`; não é necessário entrar manualmente nas VMs.

## Arquitectura

```
ptir-db-1-w2 (10.154.0.24)  →  mongo-primary  porta 27017  →  PRIMARY
ptir-db-2-w2 (10.154.0.29)  →  mongo-backup   porta 27018  →  SECONDARY
                             →  mongo-arbiter  porta 27019  →  ARBITER (garante quórum)
```

Se `ptir-db-1-w2` cair, `ptir-db-2-w2` elege `mongo-backup` como novo PRIMARY (~10–30s).

---

## Scripts

### `create_db_primary.sh [N]`

Cria a VM de BD primária com MongoDB PRIMARY do replica set `rs0`.

| Argumento | Default | Descrição |
|-----------|---------|-----------|
| `N` | `1` | Número da VM → cria `ptir-db-N-w2` |

```bash
./scripts/db/create_db_primary.sh        # cria ptir-db-1-w2
./scripts/db/create_db_primary.sh 1      # idem
./scripts/db/create_db_primary.sh 3      # cria ptir-db-3-w2
```

Usa `--async` internamente: submete a criação sem bloquear e aguarda RUNNING via polling.

---

### `create_db_backup.sh [N_PRIMARY [N_BACKUP]]`

Cria a VM de BD secundária e junta-a ao replica set da PRIMARY.

| Argumento | Default | Descrição |
|-----------|---------|-----------|
| `N_PRIMARY` | `1` | Número da VM já existente como PRIMARY |
| `N_BACKUP` | `2` | Número da nova VM de reserva a criar |

```bash
./scripts/db/create_db_backup.sh          # db-2 liga a db-1
./scripts/db/create_db_backup.sh 1 2      # idem
./scripts/db/create_db_backup.sh 1 3      # db-3 liga a db-1
```

Modo pós-failover: se `db-2` for PRIMARY quando este script é chamado,
restaura `db-1` como SECONDARY sem perder dados.

---

### `kill_db_primary.sh [N]`

Para a VM de BD primária, simulando falha de hardware.

| Argumento | Default | Descrição |
|-----------|---------|-----------|
| `N` | auto-deteta | Para `ptir-db-N-w2`; sem N, detecta a PRIMARY actual |

```bash
./scripts/db/kill_db_primary.sh      # detecta e para a PRIMARY
./scripts/db/kill_db_primary.sh 1    # para ptir-db-1-w2
```

Sem VMs a correr → sai imediatamente com erro.

---

### `promote_db_backup.sh [N]`

Promove um SECONDARY a PRIMARY do replica set.

| Argumento | Default | Descrição |
|-----------|---------|-----------|
| `N` | auto-deteta | Promove `ptir-db-N-w2`; sem N, promove menor SECONDARY se não há PRIMARY; se há PRIMARY, não faz nada (exit 0) |

```bash
./scripts/db/promote_db_backup.sh      # promove menor SECONDARY (se não há PRIMARY)
./scripts/db/promote_db_backup.sh 2    # força promoção de db-2
```

Sem VMs a correr → sai imediatamente com erro.

---

### `populate_db.sh`

Popula a base de dados com dados de demonstração.

```bash
./scripts/db/populate_db.sh
```

**Modo interativo** (chamado directamente):
- Se não há PRIMARY: pergunta se quer promover um SECONDARY
- Se a BD já tem dados: pergunta `"Queres limpar e repopular? (yes/N)"`
  - `yes` → apaga dados e faz seed de novo
  - `N` → sai sem alterar (exit 0)
- Aguarda backend conectado ao MongoDB (timeout 5 min); se expirar, oferece re-promover e tentar de novo

**Modo automático** (via `create_app_server.sh` para o slot 1):
- Só faz seed se a BD não tiver dados — nunca sobrescreve dados existentes

**Credenciais criadas após seed:**

| Tipo | NIF | Password |
|------|-----|----------|
| Admin puro | 999999999 | admin123 |
| Admin puro | 888888888 | admin456 |
| **Gestor puro** | **200000001** | **gestor456** |
| **Motorista puro** | **100000010** | **joaquim123** |
| Motorista puro | 100000011 | marta123 |
| Todos os roles | 200000003 | luisa123 |
| Passageiro | 100000002 | ana123 |
| Passageiro | 100000003 | bruno123 |

---

## Sequência típica

```bash
./scripts/db/create_db_primary.sh     # 1. criar PRIMARY
./scripts/db/create_db_backup.sh      # 2. criar SECONDARY + ARBITER
# (populate_db.sh é chamado automaticamente ao criar app-1)

# Demonstrar failover:
./scripts/db/kill_db_primary.sh       # para db-1
./scripts/db/promote_db_backup.sh     # db-2 assume PRIMARY
```
