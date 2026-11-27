# Automação de anexos Outlook → OneDrive

> Versão pública sanitizada: e-mails, nomes, IDs de tenant/fluxos/conexões/mensagens foram substituídos por valores fictícios. Pacotes .zip e exportações nativas não estão incluídos; os pacotes são gerados a partir de flow-artifacts/simple/*-definition.json (ver docs/15).

Dois fluxos do Power Automate (Cloud) salvam os anexos de e-mails da conta `usuario@exemplo.com.br` na pasta `email-automacao` do OneDrive for Business.

## Status

**CONCLUÍDO / em produção** (27/11/2026).

- **Fluxo histórico** `OUTLOOK_01_HISTORICO_ANEXOS_ONEDRIVE`: ligado. Executado manualmente com sucesso: `saved=5 failed=0`.
- **Fluxo contínuo** `OUTLOOK_02_CONTINUO_ANEXOS_ONEDRIVE`: ligado. Primeiro disparo real confirmado pelo usuário em 27/11/2026, com todos os anexos gravados no OneDrive. O ID da execução não foi registrado.
- Os dois fluxos só leem o Outlook (GET no Microsoft Graph). Nenhum e-mail é alterado.

## Documentação

- **[docs/15-DOCUMENTACAO-COMPLETA.md](docs/15-DOCUMENTACAO-COMPLETA.md)**: documento principal. Arquitetura, ação por ação, operação, reimplantação, evidências e pendências.
- [docs/11-STATUS-DA-EXECUCAO.md](docs/11-STATUS-DA-EXECUCAO.md): trilha cronológica de execução e evidências.
- [flow-artifacts/simple/README.md](flow-artifacts/simple/README.md): pacotes atuais, procedimento de importação e evidências.
- [tools/playwright-scripts/README.md](tools/playwright-scripts/README.md): scripts de operação do navegador.
- [docs/README.md](docs/README.md): índice dos documentos do plano original (00–14).

## Como re-executar o histórico

1. No Power Automate, abrir **Meus fluxos** e selecionar `OUTLOOK_01_HISTORICO_ANEXOS_ONEDRIVE`.
2. Clicar em **Executar** (Run).
3. Ao final, abrir a execução e ler `Compose_Resumo` (`saved=<n> failed=<n>`).

Cada execução percorre todas as mensagens com anexo. A segunda execução ainda não foi observada (ver pendências em doc 15, seção 12).

## Estrutura

| Pasta | Conteúdo |
|---|---|
| `docs/` | Documentação. O documento 15 é o principal. |
| `flow-artifacts/simple/` | Pacotes atuais (`history.zip`, `continuous.zip`) e definições legíveis. |
| `flow-artifacts/poc-observations/` | Evidências de runtime. |
| `mcp-playwright/` | Servidor MCP local para controlar o navegador (Playwright). |
| `tools/playwright-scripts/` | Scripts de operação reutilizáveis. |
| `flow-artifacts/generator/`, `flow-artifacts/package-adapter/` | Desenho anterior de 487 ações, abandonado. Mantido como histórico. |
