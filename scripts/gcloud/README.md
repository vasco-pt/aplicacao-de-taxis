# scripts/gcloud — Automação de redes em Google Cloud

Estes scripts cumprem os scripts pedidos na **secção 3 "Automação e Testes"** do
enunciado, atuando sobre **VMs Compute Engine reais** via `gcloud`. São a
automação principal para a avaliação de redes.

> O `scripts/*.sh` (Docker Compose) e os `promote-lb2.ps1`/`restore-lb1.ps1`
> continuam a existir **apenas para desenvolvimento/teste local**. Não são a
> automação de avaliação.

Quando há containers, eles correm **dentro das VMs cloud** e são manipulados por
SSH (`gcloud compute ssh --tunnel-through-iap`). O uso de containers dentro de
VMs é explicitamente permitido pelo enunciado (secção 5).

## Mapa enunciado → script

| Enunciado | Script | Ação real em GCloud |
|---|---|---|
| `create_app_server` | `create_app_server.ps1` | Cria VM `ptir-app-N`, arranca a app via startup script e regista os backends no `backend_pool.dynamic.conf` do LB + `nginx -s reload`. |
| `kill_app_server` | `kill_app_server.ps1` | Para a VM (`instances stop`), ou os containers, ou apaga (`-Mode DeleteVm -Force`); opcionalmente desregista do LB. |
| `create_db_primary` | `create_db_primary.ps1` | Arranca a VM de BD e garante o nó primário `rs0` gravável. |
| `create_db_backup` | `create_db_backup.ps1` | Garante o nó de reserva + árbitro no `rs0` e valida `rs.status()`. |
| `kill_db_primary` | `kill_db_primary.ps1` | Para o primário Mongo na VM (eleição), ou para a VM inteira. |
| `promote_db_backup` | `promote_db_backup.ps1` | `stepDown`/`stepUp` para promover o backup a primário gravável. |
| `create_lb` | `create_lb.ps1` | Arranca a VM LB1, garante o Nginx e o **IP público estático**. |
| `create_lb_backup` | `create_lb_backup.ps1` | Cria a VM LB2 em standby (sem IP público), com os mesmos backends. |
| `kill_lb_primary` | `kill_lb_primary.ps1` | Para o Nginx do LB1 sem desligar a VM (ou para a VM). |
| `promote_lb_backup` | `promote_lb_backup.ps1` | **Reatribui o IP público estático** de LB1 para LB2. |

## Parâmetros comuns

Todos aceitam `-ProjectId` e `-Zone` (obrigatórios) e nomes/IPs das VMs como
parâmetros com valores por omissão alinhados com a topologia validada:

```
ProjectId = o-teu-projeto-gcp
Zone      = europe-west2-b
LB1       = ptir-lb-1-w2   (10.154.0.21)
LB2       = ptir-lb-2-w2   (10.154.0.25)  [ja existe; create_lb_backup garante RUNNING]
App1/2    = ptir-app-1-w2 / ptir-app-2-w2 (10.154.0.22 / .23)
App3      = ptir-app-3-w2  (10.154.0.27)  [exemplo para create_app_server; .26/.27/.28 livres]
DB        = ptir-db-1-w2   (10.154.0.24)
```

## Segurança / confirmação

- Operações destrutivas/de failover (`kill_*`, `promote_*`, criar VM) pedem
  confirmação interativa ou exigem `-Force` em modo não interativo.
- `kill_*` por omissão **para** (stop), não apaga. Apagar VM só com
  `-Mode DeleteVm -Force`.
- O SSH usa IAP (`--tunnel-through-iap`); a firewall já permite IAP para as VMs.

## Pré-requisitos

```powershell
gcloud auth login
gcloud config set project o-teu-projeto-gcp
gcloud config set compute/zone europe-west2-b
```

A stack base tem de ter sido criada uma vez com
`bastion\scripts\deploy-gcloud.ps1 -CreateVms -EnsureFirewall ...`

