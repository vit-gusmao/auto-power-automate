# Automação de anexos Outlook → OneDrive

Este diretório contém a solicitação original e o plano operacional para construir dois fluxos pelo designer web do Power Automate Cloud usando Playwright. O objetivo é salvar anexos acessíveis do Outlook da conta `usuario@exemplo.com.br` em `OneDrive for Business/Meus arquivos/email-automacao`:

- `OUTLOOK_01_HISTORICO_ANEXOS_ONEDRIVE`: leitura manual, completa e paginada das mensagens históricas acessíveis.
- `OUTLOOK_02_CONTINUO_ANEXOS_ONEDRIVE`: sincronização agendada para novas mensagens e reconciliação periódica de janelas sem cobertura.

## Documento principal

**[`15-DOCUMENTACAO-COMPLETA.md`](15-DOCUMENTACAO-COMPLETA.md)**: documentação completa do projeto concluído. Arquitetura, fluxo ação por ação, operação, reimplantação, ferramentas, evidências, histórico de decisões, índice dos documentos (com marcação de superados) e pendências. Comece por ele.

## Estado e escopo

**Status do projeto: CONCLUÍDO / em produção (atualizado em 27/11/2026).** Os dois fluxos estão ligados. O primeiro disparo real do contínuo foi confirmado pelo usuário em 27/11/2026. O texto abaixo, que começa em "Estado atual (~07:30 UTC-3)", é o snapshot daquele horário e foi mantido como histórico, exceto onde marcado.

**Estado de ~07:30 UTC-3 (histórico).** A arquitetura foi simplificada: o gerador de 487 ações e o package-adapter foram abandonados, e o projeto passou a usar dois fluxos pequenos, montados a partir de um export nativo real (donor) e empacotados em `flow-artifacts/simple/`. Detalhes em [`../flow-artifacts/simple/README.md`](../flow-artifacts/simple/README.md) e na seção de 27/11/2026 de [`11-STATUS-DA-EXECUCAO.md`](11-STATUS-DA-EXECUCAO.md).

- `OUTLOOK_01_HISTORICO_ANEXOS_ONEDRIVE` (ID `00000000-0000-0000-0000-000000000000`): importado em modo Update às 07:03 (local), Flow checker com 0 erros, ligado. Uma execução manual observada, `<RUN_ID>`, com status Succeeded e `Compose_Resumo` `saved=5 failed=0`. Cinco PDFs (`arte-da-guerra.pdf`, 4155860 bytes cada, começando com `%PDF`) foram gravados em `OneDrive for Business/Meus arquivos/email-automacao`. A reexecução ainda não foi observada.
- `OUTLOOK_02_CONTINUO_ANEXOS_ONEDRIVE` (ID `00000000-0000-0000-0000-000000000000`): criado como novo (Create as new), Flow checker com 0 erros e 0 avisos, ligado. **Primeiro disparo real confirmado pelo usuário em 27/11/2026**: e-mail de teste com anexo; todos os anexos foram para `email-automacao`. O ID da execução não foi registrado, porque a verificação automatizada (T10) foi interrompida a pedido do usuário antes de observar o novo run. Enquanto estiver ligado, qualquer e-mail novo com anexo na Caixa de Entrada é gravado em `email-automacao`.
- Origem dos 5 arquivos: **resolvida** por reconciliação read-only (T7, 27/11/2026). A saída bruta do `Get_Page` do run (Graph, todas as pastas) lista 5 mensagens distintas com assunto "RE: teste", entre 01:56:59Z e 01:58:43Z, sem `@odata.nextLink`. Cada iteração de `Get_Attachments` mostrou exatamente 1 `fileAttachment` `arte-da-guerra.pdf` (não inline, 4156184 de `size`). A lista do Outlook web mostra "teste" como assunto e "tththjyjk"/"Teste" como prévia do corpo; o chip "+4" agrega os anexos da conversa, com a opção "Agrupar mensagens por conversa" ativa. Integridade (T8): os 5 arquivos têm 4155860 bytes, cabeçalho `%PDF-1.5`, `%%EOF` e o mesmo SHA-256 (`bdff8c16f97641e0a17e9f29cc28d6ad18b8e6c03bcddb2f7a5541c7c45b6544`), porque o mesmo PDF está anexado às 5 respostas. Evidências: `flow-artifacts/poc-observations/t7-full-2026-11-27T1030.json`, `t7-iter4-2026-11-27T1050.json` e `t8-pdf-integrity-2026-11-27T1059.json`. Ver `flow-artifacts/simple/README.md`.

**SUPERADO em 27/11/2026** (texto anterior, mantido como histórico):

O pacote passou da fase somente documental. Em 27/11/2026, o MCP Playwright local foi construído; o relatório mais recente do implementador registra 17 ferramentas e `npm test` 21/21. O login Microsoft e as conexões Outlook/OneDrive da conta solicitada foram confirmados pelo operador. Uma fixture OneDrive de 75 bytes passou por gravação, leitura e comparação exata; o sentinel de caminho ausente foi observado como 404. Isso valida o transporte MCP local e essas operações de PoC, mas não prova a leitura e cópia de anexos reais do mailbox.

**SUPERADO em 27/11/2026** (descreve o desenho de 487 ações e o adaptador F2, abandonados; o histórico e o contínuo agora são os pacotes simples). Os dois pacotes nativos foram gerados e passaram pelo adaptador F2: o histórico está em **`HISTORY_IMPORT_IN_PROGRESS`**; o contínuo está **`HOLD_IMPORT_UNTIL_HISTORY_COMPLETE`**. Ambos continuam `deployed:false` nos receipts. Não declarar importação salva, ativação, execução de fluxo, cópia de anexos do mailbox ou conclusão do histórico até haver confirmação no Power Automate e evidência runtime. Consulte [`11-STATUS-DA-EXECUCAO.md`](11-STATUS-DA-EXECUCAO.md) para o status operacional atual; o handoff [`09-CHECKLIST-E-HANDOFF.md`](09-CHECKLIST-E-HANDOFF.md) registra as provas e lacunas.

**SUPERADO em 27/11/2026** (estados do pipeline do gerador, não mais usados): há três estados de artefato distintos: `SCAFFOLD_ONLY` identifica a saída local do gerador que ainda não passou pelos gates de bindings; `APPROVED_FOR_NATIVE_PACKAGING` identifica envelope validado para empacotamento, ainda não implantado; `PACKAGE_BUILT_NOT_DEPLOYED` identifica ZIP e recibo F2 criados e revalidados, sem provar importação ou execução cloud. Aprovação para empacotar não significa aprovação ou prova de operação.

Atualização de 27/11/2026: `fileAttachment` tem amostra real no mailbox (5 PDFs gravados e conferidos por tamanho e cabeçalho). `itemAttachment` segue sem prova (o nome recebe `.eml`, sem teste). Limites ainda abertos (texto anterior): Graph `fileAttachment.contentBytes` está documentado e protegido por round-trip canônico, mas ainda sem amostra real de anexo do mailbox; `itemAttachment` e `referenceAttachment` permanecem não resolvidos e não podem ser contabilizados como cópias. Ver [`13-REFERENCIAS-DE-CODECS.md`](13-REFERENCIAS-DE-CODECS.md) e o README do gerador para proveniência detalhada. Credenciais já fornecidas são somente para uso de runtime; nunca as registrar em código, prompt, logs ou relatórios. Não ler/imprimir cookies, tokens ou storage.

`plan.txt` é a fonte original e deve permanecer preservada. Os documentos abaixo detalham suas ambiguidades. Se houver divergência, seguir as decisões explícitas nos documentos e registrar pendências antes de operar.

## Leitura recomendada

1. [`plan.txt`](plan.txt) — solicitação original completa, incluindo arquitetura e diagramas; ler por inteiro antes da execução.
2. [`00-LEITURA-DO-PLANO-E-ESCOPO.md`](00-LEITURA-DO-PLANO-E-ESCOPO.md) — requisitos, interpretação de “todos os anexos”, limites e lacunas.
3. [`01-PRE-REQUISITOS-PLAYWRIGHT-E-MCP.md`](01-PRE-REQUISITOS-PLAYWRIGHT-E-MCP.md) — ambiente de navegador, pré-requisitos e verificações necessárias.
4. [`10-CRIACAO-DO-MCP-PLAYWRIGHT.md`](10-CRIACAO-DO-MCP-PLAYWRIGHT.md) — plano de implementação do servidor MCP local TypeScript/Playwright.
5. [`02-ARQUITETURA-DADOS-E-INVARIANTES.md`](02-ARQUITETURA-DADOS-E-INVARIANTES.md) — estado persistente, identificadores, paginação e invariantes de segurança. **SUPERADO** (desenho de 487 ações).
6. [`03-CONSTRUIR-FLUXO-HISTORICO.md`](03-CONSTRUIR-FLUXO-HISTORICO.md) — construção passo a passo do fluxo histórico. **SUPERADO** (desenho de 487 ações).
7. [`04-CONSTRUIR-FLUXO-CONTINUO.md`](04-CONSTRUIR-FLUXO-CONTINUO.md) — fluxo agendado, janela/checkpoint e reconciliação. **SUPERADO** (o contínuo atual não tem janela nem reconciliação; ver `flow-artifacts/simple/README.md`).
8. [`05-VALIDACAO-RECUPERACAO-E-OPERACAO.md`](05-VALIDACAO-RECUPERACAO-E-OPERACAO.md) — testes, falhas, retomada e evidência operacional. **SUPERADO** (desenho de 487 ações); a operação atual está na seção 5 do doc 15.
9. [`06-LIMITES-FONTES-E-DECISOES.md`](06-LIMITES-FONTES-E-DECISOES.md) — limites, pressupostos e pontos que dependem de prova na conta. **Parcialmente superado**: fontes e limites seguem válidos; as seções de estado (incluindo "PENDENTE") não.
10. [`07-SYSTEM-PROMPT.md`](07-SYSTEM-PROMPT.md) — instruções permanentes do agente operador. **SUPERADO** nas regras de construção pelo designer e de importação.
11. [`08-TASK-PROMPT.md`](08-TASK-PROMPT.md) — tarefa de execução para usar depois dos gates e da revisão documental. **SUPERADO** (desenho de 487 ações).
12. [`09-CHECKLIST-E-HANDOFF.md`](09-CHECKLIST-E-HANDOFF.md) — gates, rastreabilidade requisito-documento-evidência e relatório final. **Parcialmente superado**: a seção de atualização de 27/11 é antiga para o contínuo, e os checkboxes de contínuo e ativação não refletem o estado atual.
13. [`skills/power-automate-playwright/SKILL.md`](skills/power-automate-playwright/SKILL.md) — procedimento reutilizável do agente para operar o designer por Playwright.
14. [`11-STATUS-DA-EXECUCAO.md`](11-STATUS-DA-EXECUCAO.md) — registro cumulativo da execução cloud; conferir o último checkpoint antes de operar. **Vigente** (trilha append-only; seções marcadas como superadas são histórico).
15. [`12-AUDITORIA-DO-MCP.md`](12-AUDITORIA-DO-MCP.md) — evidências dos testes independentes do servidor MCP local e pendências de verificação. **Vigente** (o aviso "SUPERADO" no topo refere-se ao desenho de 487 ações).
16. [`13-REFERENCIAS-DE-CODECS.md`](13-REFERENCIAS-DE-CODECS.md) — fontes primárias e limites dos codecs Graph/OneDrive. **Vigente** (referência).
17. [`../flow-artifacts/simple/README.md`](../flow-artifacts/simple/README.md) — estado atual dos dois fluxos simples (27/11/2026): pacotes, importação, evidências e pendências. **Vigente.** Para o estado operacional, este README e o `11` prevalecem sobre os documentos 02 a 10, que descrevem o desenho anterior de 487 ações.
18. [`14-PROVA-DE-ANEXO-DE-MENSAGEM.md`](14-PROVA-DE-ANEXO-DE-MENSAGEM.md) — procedimento de prova de `itemAttachment` (`.eml`). **Vigente**, ainda não executado.

## Próximas etapas operacionais

**Pendências não bloqueantes (atualizado em 27/11/2026, após a conclusão):**

1. (Concluído em 27/11/2026, por confirmação do usuário.) Primeiro disparo real do contínuo: e-mail de teste com anexo, com todos os anexos gravados em `email-automacao`. O ID da execução não foi registrado.
2. Reexecutar o histórico e confirmar a idempotência (arquivos existentes pulados, sem duplicatas). Registrar `saved` e `failed` em `11`. **Pendente.** Ver doc 15, seção 12.
3. (Concluído em 27/11/2026, T7/T8.) A contagem de mensagens de origem está resolvida: 5 mensagens distintas, 1 anexo cada (ver "Estado atual" acima).
4. Testar o caminho `.eml` quando houver anexo de item (e-mail anexado). **Pendente.**
5. Decidir a política de reexecução do histórico e a de desligar o contínuo, se necessário. **Aberto** (sem decisão registrada).

**SUPERADO em 27/11/2026** (plano do desenho de 487 ações; não é mais o caminho operacional):

Concluir a importação e salvar/validar o fluxo histórico usando o modo **Update existing history flow**; conferir a definição e o estado salvo; executar lotes históricos com o contínuo pausado; conferir T0, paginação, journal e reconciliação; registrar contagens de sucesso/pendências/erros e evidência do destino. Só depois de `HistoryComplete=true`, cursor vazio e contadores limpos, liberar a importação do pacote contínuo como **Create as new**, validar que permanece desativado até o gate operacional e então seguir o procedimento de ativação autorizado. O checklist 09 define as provas. O modelo real do agente fica `UNKNOWN` quando o harness não expõe observação; não inferir o modelo pelo prompt/configuração solicitada.
