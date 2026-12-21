# Aplicação de táxis

Sistema para gerir uma empresa de táxis, feito para continuar a funcionar quando uma máquina falha. O passageiro pede uma viagem, o motorista aceita, inicia e termina, e a fatura é criada no fim. A administração acompanha tudo.

> Trabalho de grupo da licenciatura em Tecnologias de Informação, na Faculdade de Ciências da Universidade de Lisboa, publicado com o acordo do grupo. Esta é uma cópia preparada para leitura: o histórico, os relatórios e os dados internos ficaram de fora.

## A minha parte

- Estrutura inicial do projeto e do servidor.
- Contas e acessos de motoristas, passageiros e administração.
- Regras das viagens: estados, preço e atualização em tempo real.
- Faturas, turnos e abastecimentos.
- Boa parte dos testes automáticos.
- Parte dos scripts que criam o sistema na Google Cloud e das páginas.

## Arquitetura

```text
cliente -> HTTPS -> lb-1 (Nginx) -> backend-1 e backend-2 (Node) -> MongoDB (principal e cópia)
                    lb-2 de reserva
```

- Dois servidores atrás de um distribuidor de carga. Se um parar, o outro continua.
- Base de dados MongoDB em replica set.
- Servidores e base de dados numa rede interna: só a entrada fica exposta.
- As viagens seguem estados fixos, e o servidor recusa saltos.

Mais detalhe em [docs/distributed_architecture.md](docs/distributed_architecture.md). A API está descrita em [docs/openapi.yaml](docs/openapi.yaml).

| Pasta | Conteúdo |
|---|---|
| `app/backend/` | Servidor em Node e Express, com testes |
| `lb/` | Nginx e páginas |
| `db/` | Scripts da base de dados |
| `scripts/` | Arranque local, testes de falhas e operação na Google Cloud |
| `bastion/` | Criação das máquinas, rede e acesso de administração |
| `load-tests/` | Testes de carga com Locust |

## Arrancar no computador

Precisa de Docker com Compose. O script valida o Docker, gera um certificado local, arranca tudo e espera que o serviço responda (US-00 AUTO.02).

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\start-services.ps1
```

Em Linux ou macOS: `./scripts/start-services.sh`. Abre em https://localhost, com um certificado local que o browser não reconhece.

## Testes

```bash
cd app/backend
npm install
npm test
```

No estado em que o projeto foi entregue, passam 260 dos 272 testes. Os 12 que falham ficaram por atualizar ou corrigir.

## Notas

- As contas e palavras-passe criadas por `npm run seed` são de demonstração. Os valores por omissão, como `JWT_SECRET`, têm de ser mudados fora do computador local.
- Nos scripts da Google Cloud, `o-teu-projeto-gcp`, `taxi.example.com` e `203.0.113.10` são valores de exemplo.
