# Scripts Playwright reutilizáveis (Power Automate e OneDrive)

Esta pasta contém cópias dos scripts Node.js que operaram o designer do Power Automate e a interface do OneDrive durante a execução de 27/11/2026. São procedimentos de referência: cada script faz uma tarefa específica, com alvos fixos (ambiente, IDs de fluxo e caminhos) que devem ser conferidos antes de reutilizar.

As cópias são byte a byte iguais aos originais de `%TEMP%\claude\...\scratchpad\pw\` (verificado por `cmp`). Os originais estavam em pasta temporária; esta pasta é a versão versionada.

## Pré-requisitos

1. Dependências do MCP instaladas: a partir de `D:\Auto-Power-Automate\mcp-playwright`, executar `npm ci` (os scripts importam `D:/Auto-Power-Automate/mcp-playwright/node_modules/playwright`, caminho absoluto).
2. Chrome dedicado iniciado com CDP em `127.0.0.1:9222`: no diretório `mcp-playwright`, executar `npm run browser:start`. O perfil fica em `mcp-playwright\.runtime\chrome-profile`.
3. Sessão Microsoft já autenticada nesse perfil. Os scripts não fazem login e abortam com `BLOCKED_LOGIN` se a URL cair na tela de autenticação.
4. Node.js 24.x, como no MCP.

Os scripts conectam por `chromium.connectOverCDP('http://127.0.0.1:9222')`, abrem uma aba nova, fecham apenas essa aba e nunca chamam `browser.close()`, para não derrubar o Chrome compartilhado. Ao final, parar o Chrome dedicado com `npm run browser:stop` em `mcp-playwright`.

## Atenção: saídas e dados

- Os scripts gravam saídas (`.json`, `.txt`, `.png`, `*-log.json`) na mesma pasta do próprio script (`path.dirname(__filename)`). Se forem executados daqui, as saídas caem em `tools\playwright-scripts\`. Prefira copiar o script para uma pasta de trabalho fora do repositório, ou ajustar `OUT`, antes de executar.
- Saídas podem conter IDs de mensagens, nome de exibição da conta e texto de tela. Tratar como dados pessoais; não compartilhar.
- Scripts marcados como **ESCRITA** alteram o Power Automate ou o OneDrive. Só executar com autorização explícita para aquela operação.
- Nenhum script contém senha, token, cookie ou chave. A varredura de segredos feita antes da cópia não encontrou credenciais (ver `docs\15-DOCUMENTACAO-COMPLETA.md`, seção 11).
- **Dado pessoal não secreto**: `pa-account.js` contém, num seletor de conta, o fragmento `USUARIO`, que é parte do nome do titular da conta. O arquivo foi copiado sem alteração, para manter a cópia idêntica ao original. Não é credencial, mas é dado pessoal: não divulgar a pasta sem revisar esse seletor.

## Scripts

| Script | Tipo | Argumentos | O que faz |
|---|---|---|---|
| `pa-dump.js` | Somente leitura | `<url> <outBaseName>` | Abre `url` em aba nova, espera a página estabilizar, salva o texto visível (`<outBaseName>.txt`) e uma captura (`<outBaseName>.png`) e imprime JSON com URL final, título e `loginDetected`. Serve para diagnóstico de tela. |
| `pa-myflows-click.js` | Somente leitura | nenhum | Abre a página inicial do ambiente Default, clica no link de navegação "My flows", e salva `myflows.txt` e `myflows.png`. Não altera fluxos. |
| `pa-account.js` | Somente leitura | nenhum | Abre a página de conexões, abre o painel da conta e lista os textos da página que contêm `@` (e-mails visíveis). Pressiona Escape ao final. Imprime e-mails no terminal. |
| `pa-import-run-v4.js` | **ESCRITA** | nenhum (caminhos fixos) | Importa `flow-artifacts\simple\history.zip` pelo assistente Import Package (Legacy) no fluxo existente `fe1e9aac-...` (modo Update), seleciona as conexões `Outlook-Anexos` e `usuario@exemplo.com.br`, salva cada linha e clica no botão final Import somente se estiver habilitado. Se a importação reportar sucesso, lê a página de detalhes do fluxo. Não executa, não testa e não apaga. |
| `t5-enable.js` | **ESCRITA** | nenhum (ID fixo do histórico) | Abre a página de detalhes do fluxo histórico, liga o fluxo (botão "Turn on" ou switch), recarrega e lê o campo Status. Salva um JSON com o resultado. Não edita nem executa. |
| `t5-run-start.js` | **ESCRITA** (executa o fluxo) | nenhum (ID fixo do histórico) | Só prossegue se o Status for `On`. Pelo comando Run, abre o painel "Run flow" e clica em Run flow e depois em Done, iniciando **uma** execução do histórico. Essa execução lê a caixa e grava arquivos no OneDrive. Usar apenas com autorização para executar. |
| `t5-gate.js` | Somente leitura | nenhum | Consulta a pasta `Documents/email-automacao` do OneDrive pessoal por REST do SharePoint a cada 20 s, por até 8 min, até haver pelo menos 3 arquivos. Baixa os dois primeiros com GET `$value` para checar cabeçalho (`%PDF`, PNG, ZIP, JPEG) e tamanho. Não cancela nada. Salva um JSON. |
| `t6-import-new.js` | **ESCRITA** (cria fluxo) | nenhum (caminhos fixos) | Confere o SHA-256 de `flow-artifacts\simple\continuous.zip` (esperado `6B3754E9...ADD77`) e aborta se diferir. Importa o pacote como **novo** fluxo (Create as new) com o nome `OUTLOOK_02_CONTINUO_ANEXOS_ONEDRIVE`, seleciona as conexões e clica em Import. Não toca no fluxo histórico. Não executa nem testa. |
| `t7-list.js` | Somente leitura | nenhum | Lista todos os arquivos de `Documents/email-automacao` (REST do SharePoint, `$top=5000`) e salva JSON com nomes, tamanhos e datas. |
| `t7-iterate4.js` | Somente leitura | nenhum (ID de execução fixo) | Abre a página de uma execução do histórico, navega pelas iterações do "For each message" digitando o número no paginador, expande "Get Attachments" e "Filter Attachments", abre as saídas brutas e salva texto truncado e captura por iteração. Nunca clica em Resubmit, Cancel, Edit, Delete, Run ou Submit. Saídas contêm IDs de mensagem. |
| `t8-pdf-integrity.js` | Somente leitura | nenhum | Lista a pasta de destino, seleciona os `*.pdf`, baixa cada um em memória (não grava os bytes em disco), calcula tamanho, cabeçalho, presença de `%%EOF` nos últimos 1024 bytes e SHA-256. Salva apenas o JSON do relatório. |

Scripts que dependem de IDs fixos (ID do fluxo histórico `00000000-0000-0000-0000-000000000000` em `t5-enable.js`, `t5-run-start.js`, `t7-iterate4.js` e `pa-import-run-v4.js`; ambiente `Default-00000000-0000-0000-0000-000000000000`; conta `usuario@exemplo.com.br`; ID de execução `<RUN_ID>` em `t7-iterate4.js`; caminho pessoal do SharePoint da conta em `t5-gate.js`, `t7-list.js` e `t8-pdf-integrity.js`) só valem para o ambiente documentado. Em outro ambiente, editar as constantes no topo de cada arquivo.

## Ordem típica de uso (referência)

1. Verificar o acesso: `pa-dump.js <url> <nome>` ou `pa-account.js`.
2. Conferir a listagem do destino: `t7-list.js` e, para integridade, `t8-pdf-integrity.js`.
3. Reconciliar uma execução do histórico: `t7-iterate4.js` (somente leitura da página da execução).
4. Operações de escrita (`t6-import-new.js`, `pa-import-run-v4.js`, `t5-enable.js`, `t5-run-start.js`) apenas com autorização registrada, na ordem e nas condições descritas em `docs\15-DOCUMENTACAO-COMPLETA.md`.

## Histórico

Estes scripts são o registro dos procedimentos de operação feitos em 27/11/2026, cada um associado à trilha em `docs\11-STATUS-DA-EXECUCAO.md`. Os scripts `t10-*.js` e `t6-*` de checagem de contagem (`t6-mail-counts*.js`) não foram incluídos nesta pasta, porque não foram listados como procedimentos reutilizáveis.
