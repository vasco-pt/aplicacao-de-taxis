# scripts/setup — Scripts de setup das VMs e ambiente de desenvolvimento

Esta pasta contém os scripts usados para configurar o ambiente nas VMs GCP (sparse-checkout, Docker) e para preparar o ambiente de desenvolvimento local.

Os scripts `setup-vm-*.sh` devem ser corridos **dentro da VM**, logo após o `git clone`, a partir da raiz do repositório clonado. O `gcloud-startup.sh` é executado automaticamente pelo GCP no arranque da VM — nunca deve ser corrido manualmente.

---

## Scripts disponíveis

| Script | Propósito | Como correr |
|--------|-----------|-------------|
| `gcloud-startup.sh` | Script de startup automático das VMs GCP. Lê metadata da instância, descarrega o artefacto do GCS, instala Docker e arranca o serviço (`db`, `app`, `lb` ou `all`). | Não correr manualmente — executado pelo GCP no boot. |
| `setup-vm-nginx.sh` | Configura o sparse-checkout na VM nginx/LB após o `git clone`, isolando apenas `lb/nginx/`, `lb/frontend/` e os compose files do LB. | `bash scripts/setup/setup-vm-nginx.sh` (dentro da VM, na raiz do repo) |
| `setup-vm-be.sh` | Configura o sparse-checkout na VM de backend após o `git clone`, isolando `app/backend/`, os compose files e os scripts de gestão de instâncias. | `bash scripts/setup/setup-vm-be.sh` (dentro da VM, na raiz do repo) |
| `setup-vm-db.sh` | Configura o sparse-checkout na VM de base de dados após o `git clone`, isolando os compose files e os scripts de gestão do replica set. | `bash scripts/setup/setup-vm-db.sh` (dentro da VM, na raiz do repo) |
| `setup-dev.sh` | Desativa o sparse-checkout e faz `git pull` completo — dá acesso a todo o repositório. Útil num ambiente de desenvolvimento local. | `bash scripts/setup/setup-dev.sh` (na raiz do repo) |

## Pré-requisitos

- `git` disponível no PATH.
- Para `setup-vm-*.sh`: já ter feito `git clone` do repositório na VM.
- Para `gcloud-startup.sh`: metadata `ptir-role`, `ptir-artifact-bucket` e `ptir-artifact-object` configurados na instância GCP.
