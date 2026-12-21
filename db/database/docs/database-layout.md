# Database Component Layout

Este diretório contém a estrutura autónoma de Deployment para a persistência do sistema (MongoDB Replica Set).

## Separação de Responsabilidades (Seed)

Durante a migração para a estrutura distribuída, verificou-se que o script de seed (`seed.js`) utiliza lógica de negócio aplicacional (Imports do Mongoose Models e config de DB do Backend).
Para preservar a **separação de responsabilidades e evitar duplicação de lógica funcional**, o processo de Seed **não** faz parte deste componente isolado de base de dados. O Seed é gerido pela componente `backend`.

Este componente de base de dados assume estritamente as responsabilidades de:
- Instanciação de nós MongoDB (Primary, Backup, Arbiter)
- Configuração e validação do Replica Set
- Mecanismos de Failover

## Como testar este componente

A partir deste diretório `/database`:
1. Arranque do nó principal: `./scripts/create_db_primary.sh`
2. Arranque do Replica Set: `./scripts/create_db_backup.sh`