# 04 — Construir o fluxo contínuo

> **SUPERADO em 27/11/2026:** este documento descreve o desenho de 487 ações, abandonado. Estado atual: ver docs/11-STATUS-DA-EXECUCAO.md e flow-artifacts/simple/README.md. Documento principal: [15-DOCUMENTACAO-COMPLETA.md](15-DOCUMENTACAO-COMPLETA.md).

## Objetivo e limite

Construir na interface o fluxo de nuvem agendado `OUTLOOK_02_CONTINUO_ANEXOS_ONEDRIVE`, usando a mesma identidade e registro do histórico. A proposta combina janelas incrementais de mensagens recebidas/enviadas com reconciliação paginada global retomável. Não é garantia de captura de caixa de arquivo local, mensagens inacessíveis ou itens não expostos pelo Graph.

**Não usar somente `Quando um novo email chega (V3)` para o requisito de todas as pastas.** O gatilho é configurado para uma pasta e pode ignorar e-mail maior que o menor valor entre limite do administrador Exchange e 50 MB, além de e-mails protegidos ou com corpo/anexos inválidos. Com `Incluir anexos=Sim`, o conector espera baixar tudo e pode expirar em alto volume; a documentação recomenda desativar isso e buscar depois com `Obter anexo (V2)` quando a rota for o gatilho. A arquitetura Graph abaixo mantém o mesmo `messageId` e `attachmentId` imutável de listagem à leitura; não misturar Graph IDs com ação V2 sem prova de compatibilidade. Fontes: [Office 365 Outlook connector](https://learn.microsoft.com/en-us/connectors/office365/) e [connector known issues](https://learn.microsoft.com/en-us/connectors/office365connector/).

## Gatilho e estado

1. Criar **Scheduled cloud flow / Fluxo de nuvem agendado** com nome `OUTLOOK_02_CONTINUO_ANEXOS_ONEDRIVE` e alvo de recorrência de 5 minutos, sujeito à inspeção de plano/licença. A plataforma documenta mínimo de 60 segundos, mas plano pode enfileirar execuções até o próximo intervalo efetivo; confirmar conta/licença antes de afirmar cinco minutos. Fonte: [Power Automate limits](https://learn.microsoft.com/en-us/power-automate/limits-and-config), [trigger troubleshooting](https://learn.microsoft.com/en-us/troubleshoot/power-platform/power-automate/flow-run-issues/triggers-troubleshoot).
2. Configurar concorrência do gatilho para 1 **antes de salvar/ativar** e verificar a UI. A Microsoft alerta que habilitar concorrência não pode ser revertido sem remover e recriar o gatilho. Concorrência 1 evita sobreposição do próprio fluxo; não serializa automaticamente o fluxo histórico.
3. Carregar do estado persistente:

   | Campo | Significado |
   |---|---|
   | `schemaVersion` / `generation` | Versão do formato e geração monotônica do estado contínuo; validar no readback. |
   | `DataCorteUtc` | Corte inicial T0 gravado pelo histórico. |
   | `HistoryComplete` | Cópia validada do estado final do fluxo histórico; sem `true`, não iniciar. |
   | `WindowStartUtc` | Limite inferior imutável da janela. Só capturar ao iniciar uma janela nova: `addDays(CheckpointUtc,-1)`. |
   | `WindowEndUtc` | Limite superior imutável. Só capturar uma vez ao iniciar janela nova: `utcNow()`. |
   | `WindowPhase` | Enum obrigatório: `RECEIVED`, `SENT` ou `DONE`. Persistir o próximo estado antes de chamar a consulta da nova fase. |
   | `WindowNextLink` | URI inicial da fase atual ou URL completa e opaca de `@odata.nextLink`. Nunca reconstruir URL de continuação. |
   | `WindowStatus` | `IDLE`, `RUNNING`, `COMPLETE` ou `FAILED`. Falha conserva fase, limites e cursor da página não concluída. |
   | `WindowRunErrorCount` | Erros não resolvidos da tentativa corrente. Só pode ser zero para commit de checkpoint. Falha em página mantém o cursor; a retomada reprocessa a página idempotentemente. |
   | `CheckpointUtc` | Watermark incremental; só avança para `WindowEndUtc` depois de `WindowPhase=DONE`, zero erros, todas as páginas/anexos concluídos e readback confirmado. |
   | `SweepNextLink` | Cursor independente da reconciliação global. |
   | `SweepStatus` / `LastSweepCompleteUtc` | Cursor e última conclusão de varredura integral. |
   | contadores | Mensagens, anexos, arquivos, itens/referências não exportados, falhas e duração. |

   Persistir estado separado do índice de anexos: versões imutáveis em `/email-automacao/_controle/estado_continuo_vNNNNNN.json` e ponteiro `/email-automacao/_controle/estado_continuo_current.json`. Criar/readback da nova versão antes de atualizar o ponteiro; depois reler ponteiro e versão apontada, validar `schemaVersion`, `generation`, fase, limites e cursor antes de chamada Graph. Se houver resultado incerto ou readback divergente, não chamar Graph e não sobrescrever a versão anterior. Se não existir `DataCorteUtc` ou `HistoryComplete=true`, não processar/ativar: registrar `WAITING_FOR_HISTORY`.

### Ações do designer e expressões

Use estes nomes de ação para que expressões e resultados sejam conferíveis. Configure a ordem e os campos na interface real; os campos não verificados no tenant são gates de PoC, não autorização para trocar silenciosamente de conector.

| Ordem / nome da ação | Conector / ação Power Automate | Campo ou expressão nativa | Verificação antes de avançar |
|---|---|---|---|
| `Recorrencia` | Recurrence / Recorrência | Frequency=`Minute`; Interval=`5` somente se a licença permitir; concurrency control=`1` antes de salvar | Inspecionar o intervalo efetivo e o controle de concorrência na UI. |
| `Estado_Ler_Ponteiro` | OneDrive for Business / Get file content using path | `/email-automacao/_controle/estado_continuo_current.json` | Ler ponteiro persistido e resolver o nome da versão do estado. |
| `Estado_Ler_Continuo` | OneDrive for Business / Get file content using path | Obter o arquivo de estado versionado indicado por `Estado_Ler_Ponteiro` | Parsear e validar versão apontada; nunca substituir JSON ilegível por objeto vazio. |
| `Estado_Parsear` | Data Operations / Parse JSON | Conteúdo retornado por `Estado_Ler_Continuo`; schema contém os campos da tabela de estado acima | Parar se schemaVersion/geração/enum/fase/cursor estiver ausente ou inválido. |
| `Estado_Validar_Historico` | Condition | `and(equals(body('Estado_Parsear')?['HistoryComplete'],true),not(empty(body('Estado_Parsear')?['DataCorteUtc'])))` | False: registrar `WAITING_FOR_HISTORY` e encerrar sem consulta Graph. |
| `Window_Capturar_Limites` | Set variable | Só para janela nova `IDLE`/`COMPLETE`: `WindowStartUtc=addDays(variables('CheckpointUtc'),-1)` e depois `WindowEndUtc=utcNow()` | Não executar em `RUNNING`/`FAILED`; não substituir limites existentes. |
| `Window_URI_Received` | Compose | `concat('/v1.0/me/messages?$select=id,receivedDateTime,sentDateTime,parentFolderId,hasAttachments,isDraft&$filter=receivedDateTime%20ge%20',uriComponent(variables('WindowStartUtc')),'%20and%20receivedDateTime%20lt%20',uriComponent(variables('WindowEndUtc')),'&$top=100')` | Validar a URI final em teste de leitura; não alterar depois de iniciar a fase. |
| `Window_URI_Sent` | Compose | `concat('/v1.0/me/messages?$select=id,receivedDateTime,sentDateTime,parentFolderId,hasAttachments,isDraft&$filter=sentDateTime%20ge%20',uriComponent(variables('WindowStartUtc')),'%20and%20sentDateTime%20lt%20',uriComponent(variables('WindowEndUtc')),'&$top=100')` | Validar separadamente com GET de leitura; manter os mesmos limites da fase recebida. |
| `Window_Iniciar` | Condition + Set variable | Só com estado `IDLE`/`COMPLETE`: `WindowPhase=RECEIVED`, `WindowNextLink=outputs('Window_URI_Received')`, `WindowRunErrorCount=0`, `WindowStatus=RUNNING` | Executar depois de capturar limites e compor URIs; persistir/readback estado completo antes de qualquer request. Não rodar em `RUNNING`/`FAILED`. |
| `Switch_WindowPhase` | Control / Switch | Switch em `variables('WindowPhase')`; `RECEIVED` e `SENT` seguem para `Graph_Window_Page`; `DONE` pula Graph e vai ao gate de checkpoint | Valor fora do enum: falhar fechado sem alterar cursor/checkpoint. |
| `Graph_Window_Page` | Office 365 Outlook / Enviar uma solicitação HTTP | Method=`GET`; URI=`variables('WindowNextLink')`; `CustomHeader1=Prefer: IdType="ImmutableId"` | HTTP status e `body(...)?['value']` presentes; falha mantém cursor e fase. |
| `Loop_Window_Mensagens` | Apply to each | `body('Graph_Window_Page')?['value']`; concorrência desligada | Para cada mensagem, executar listagem paginada/roteamento de anexos do documento 03 antes de confirmar página. |
| `Window_Proximo_Link` | Compose | `coalesce(body('Graph_Window_Page')?['@odata.nextLink'],'')` | Só consumir depois que todos os anexos das mensagens da página forem concluídos. |
| `Window_Advance_Phase` | Condition | Se `Window_Proximo_Link` não vazio: definir `WindowNextLink=outputs('Window_Proximo_Link')`. Se vazio e fase `RECEIVED`: definir juntos `WindowPhase=SENT`, `WindowNextLink=outputs('Window_URI_Sent')`. Se vazio e fase `SENT`: definir juntos `WindowPhase=DONE`, `WindowNextLink=''`. | Persistir/readback fase e cursor juntos via `Window_Commit_State` antes da próxima requisição/commit. |
| `Window_Commit_State` | OneDrive for Business / Create file para versão nova; readback; Update file do ponteiro corrente | Incrementar `generation`; publicar JSON de estado completo e atualizar `estado_continuo_current.json` só após verificar a versão | Relê ponteiro e versão apontada; precisam corresponder exatamente ao próximo request pretendido. Não substituir versão anterior. |
| `Window_Commit_Checkpoint` | Condition + gravação versionada | Condição `and(equals(variables('WindowPhase'),'DONE'),equals(variables('WindowRunErrorCount'),0),empty(variables('WindowNextLink')))`; então `CheckpointUtc=WindowEndUtc` | Reabrir/readback e confirmar checkpoint e `WindowStatus=COMPLETE`. Se condição falsa, checkpoint anterior permanece. |

Para janela nova, executar na ordem `Window_Capturar_Limites` → compor as duas URIs → `Window_Iniciar` → persistir/readback. Ao retomar `RUNNING` ou `FAILED`, carregar a fase/cursor persistidos e não executar `Window_Capturar_Limites` nem recalcular as URIs.

## Caminho A — janela incremental recebida/enviada

**Proposta:** duas consultas Graph em sequência, uma por `receivedDateTime` e outra por `sentDateTime`, reduzindo dependência de uma expressão `or` complexa. Capturar limites uma vez por janela e preservar os valores por toda a execução e retomada. A sobreposição de 24 horas é escolha operacional; não é atraso máximo garantido pelo Graph.

- Consulta recebida: `/v1.0/me/messages?$select=id,receivedDateTime,sentDateTime,parentFolderId,hasAttachments,isDraft&$filter=receivedDateTime ge {WindowStartUtc} and receivedDateTime lt {WindowEndUtc}&$top=100`.
- Consulta enviada: `/v1.0/me/messages?$select=id,receivedDateTime,sentDateTime,parentFolderId,hasAttachments,isDraft&$filter=sentDateTime ge {WindowStartUtc} and sentDateTime lt {WindowEndUtc}&$top=100`.
- Inserir valores UTC no formato ISO 8601 esperado pelo Graph; codificar delimitadores de URL com Expression/concatenação suportada. Validar URI gerado em teste autorizado; não concatenar valor não verificado.
- Usar Office 365 Outlook **Enviar uma solicitação HTTP**, método `GET`, `CustomHeader1=Prefer: IdType="ImmutableId"`.
- Não combinar `$orderby` com filtros temporais sem validação: Graph documenta que certas ordens de propriedades em `$filter`/`$orderby` causam `InefficientFilter`. Não é necessário ordenar para paginação sequencial.
- Seguir `@odata.nextLink` completo em cada fase. Não criar nova janela com `upper` diferente enquanto houver fase/página pendente; retomar o mesmo limite e cursor salvos.
- Não filtrar `hasAttachments eq true`: inline-only não é contado. Enumerar anexos da mensagem como descrito em [02](02-ARQUITETURA-DADOS-E-INVARIANTES.md#invariantes-obrigatórios).
- Usar mesma identificação, registro e destino do fluxo histórico. A janela de 24h provoca sobreposição intencional; registro idempotente evita repetir saídas.
- Não usar uma única condição de “fim de paginação” para terminar as duas consultas. O progresso é a máquina de estados `RECEIVED → SENT → DONE`; `WindowPhase` e `WindowNextLink` são persistidos/readback juntos em cada transição. Só ao terminar ambas as fases, anexos de todas as páginas e erros não resolvidos = 0, atualizar `CheckpointUtc=WindowEndUtc` e marcar `WindowStatus=COMPLETE`. Caso contrário, preservar o checkpoint anterior e exatamente a fase/cursor que ainda precisa ser processada.

### Transições duráveis de fase (sem pular recebidos ou enviados)

1. `RECEIVED`: `WindowNextLink` aponta para a URI recebida inicial ou para um `@odata.nextLink` recebido. Processar a página e todos seus anexos; só depois gravar/readback `WindowNextLink=coalesce(body('Graph_Window_Page')?['@odata.nextLink'],'')`.
2. Quando a resposta da última página recebida não tiver `@odata.nextLink`, **não** gravar `DONE`. Gravar juntos `WindowPhase=SENT` e `WindowNextLink=outputs('Window_URI_Sent')`; confirmar readback; somente então iniciar HTTP da fase enviada.
3. `SENT`: repetir o ciclo de paginação usando sempre o mesmo `WindowStartUtc` e `WindowEndUtc`. Após cada página/anexos, persistir/readback o nextLink enviado completo.
4. Quando a última página enviada não tiver `@odata.nextLink`, gravar juntos `WindowPhase=DONE` e `WindowNextLink=''`; confirmar readback. Esse passo, por si só, **não** avança o watermark.
5. Só em um estado reaberto e validado `DONE`, com todas as gravações/anexos concluídos e `WindowRunErrorCount=0`, gravar/readback `CheckpointUtc=WindowEndUtc` e `WindowStatus=COMPLETE`. Caso contrário, manter o checkpoint anterior e o estado recuperável.
6. Se o fluxo parar/crash entre fase/cursor e a ação seguinte, a próxima execução carrega a última versão confirmada. Se o commit do estado tiver resultado incerto, ler ponteiro/versão atual. Nunca inferir a fase pela última ação vista no histórico de runs e nunca avançar sem readback.

Uma falha Graph, erro de attachment, timeout, parse inválido, falha no registro ou retorno de persistência incerto marca `WindowStatus=FAILED`, mantém fase, limites e `WindowNextLink` da página não concluída e não atualiza `CheckpointUtc`. Na retomada, reexecutar a mesma página; a identidade idempotente do documento 02 torna a repetição segura. Zerar `WindowRunErrorCount` para uma tentativa só depois de carregar e validar o estado anterior; no final, só zero erros da tentativa e ausência de pendência permitem o commit.

O Graph documenta `$filter` para datas de mensagens e `receivedDateTime`; `sentDateTime` é propriedade da mensagem. O uso exato do filtro `sentDateTime` na ação do tenant precisa ser testado antes de depender dele. Fonte: [List messages](https://learn.microsoft.com/en-us/graph/api/user-list-messages?view=graph-rest-1.0), [message resource](https://learn.microsoft.com/en-us/graph/api/resources/message?view=graph-rest-1.0), [OData filter](https://learn.microsoft.com/en-us/graph/filter-query-parameter?view=graph-rest-1.0).

## Caminho B — reconciliação global integral em fatias

**Proposta obrigatória para reduzir lacunas da janela:** no mesmo fluxo recorrente, manter uma varredura `/me/messages` sem filtro. Usar `SweepNextLink` independente da janela incremental, com `$top=100` inicial. Em cada recorrência processar uma fatia delimitada (quantidade de páginas/ações/duração configuradas), salvar cursor somente após processar a página de mensagens e todos os seus anexos. No próximo ciclo, retomar exatamente esse link. Ao chegar ao fim (`@odata.nextLink` ausente), marcar sweep concluído com hora UTC e iniciar um novo sweep em um ciclo posterior.

O plano operacional alvo é completar uma volta por dia, mas isso precisa ser medido com o volume real. Se uma volta durar mais de 24h, continuar pelo cursor existente e publicar backlog; não reiniciar o sweep nem declarar que completou no prazo. A Microsoft documenta tetos de execução, iteração, arrays e chamadas; nenhuma configuração transforma uma execução em ilimitada. Fonte: [Power Automate limits](https://learn.microsoft.com/en-us/power-automate/limits-and-config).

**Limite de consistência:** paginação não é snapshot transacional da caixa durante todo o sweep. Mensagens podem chegar, mover-se, ser importadas tardiamente ou ficar indisponíveis durante a passagem. O próximo sweep e a janela incremental oferecem reconciliação; não prometem prova absoluta de completude contínua. Imutáveis mantêm a identidade em movimentos na mesma caixa, mas não ao mover itens para archive mailbox ou exportar/importar.

## Tipos de anexo no contínuo

Reutilizar a ramificação de tipos do fluxo histórico e do mesmo registro idempotente:

- `fileAttachment`: HTTP GET Graph individual do attachment, mesma `messageId` e `attachmentId` imutáveis, capturar JSON `contentBytes` base64 e passar `base64ToBinary(body('Graph_Obter_Anexo')?['contentBytes'])` a **Criar arquivo** em `/email-automacao/`; só usar depois de PoC autorizado de binário/tamanho. Fonte Graph: [Get attachment](https://learn.microsoft.com/en-us/graph/api/attachment-get?view=graph-rest-1.0).
- Inline: o escopo adotado inclui imagens incorporadas. Salvar `isInline=true` como arquivo binário e manter correlação `contentId` no registro, sem tentar reescrever corpo do e-mail.
- `itemAttachment`: conteúdo pode ser contato/evento/mensagem; Graph retorna formato MIME apropriado ao pedir `/$value`. Validar HTTP request response como binário e integridade em PoC, caso contrário marcar não resolvido e não avançar checkpoint como sucesso.
- `referenceAttachment`: link de nuvem, não conteúdo binário. Graph retorna HTTP 405 para `/$value`; registrar como pendência de referência e não afirmar arquivo salvo.

Fontes: [List attachments](https://learn.microsoft.com/en-us/graph/api/message-list-attachments?view=graph-rest-1.0), [Get attachment](https://learn.microsoft.com/en-us/graph/api/attachment-get?view=graph-rest-1.0).

## Erros, tentativas e operação

- Para ações Graph/OneDrive idempotentes, habilitar retry para falhas transitórias conforme perfil e observar limite do conector; não usar retry cego após erro ambíguo de criação sem consultar primeiro o registro/saída.
- Requisição 429 do conector Office/OneDrive exige reduzir taxa, adicionar espera ou distribuir trabalho; OneDrive for Business documenta 100 chamadas por conexão a cada 60s. Planejar loop serial com ritmo abaixo desse teto e das cotas Power Platform.
- Erros 401/403: marcar estado `FAILED_AUTHORIZATION`, manter cursor/checkpoint e interromper o ramo de ingestão. Nunca seguir `Run after failed` como se fosse 404.
- 404 esperado só quando path e ação de leitura forem os do arquivo de saída ou de candidato `expectedPageCount+1` após validação do índice raiz e todas as páginas comprometidas; status explícito é gate de construção. Página faltante que o índice espera é corrupção, nunca fim do registro.
- 429/5xx/timeout: manter `WindowStartUtc`, `WindowEndUtc` e link; reexecutar mesma página. Não avançar watermark.
- Falha de atualização/parse do JSON: parar e pedir recuperação manual. Não criar JSON vazio por cima da versão que não foi parseada.
- Auditoria por execução registra cursor, janela, início/fim, sweep atual/última conclusão, contadores por classe e erro técnico. Não registrar corpo de mensagem, bytes, tokens, cookies ou dados sensíveis.

## Ativação inicial e restart

1. Completar com sucesso o histórico, conferir `HistoryComplete`, `DataCorteUtc=T0` e o registro.
2. Criar/salvar o contínuo desligado e verificar o fluxo, sem disparar ingestão em massa.
3. Inicializar `CheckpointUtc=T0`, `WindowStartUtc=addDays(T0,-1)`, `WindowEndUtc=utcNow()` capturado uma vez, `WindowPhase=RECEIVED`, `WindowNextLink=Window_URI_Received`, `WindowStatus=RUNNING` e `SweepNextLink` vazio. Gravar o estado versionado e confirmar readback antes da ativação. A janela e cursor permanecem fixos até `RECEIVED`, `SENT` e anexos concluírem; só então iniciar sweep integral.
4. Fazer uma execução controlada de recebimento e uma de envio autorizadas, incluindo anexo simples. Conferir OneDrive, registro e histórico de execução.
5. Ativar e verificar run real. Não dizer “cinco minutos” até confirmar frequência efetiva na licença e histórico.
6. Para executar histórico depois: desligar contínuo e esperar a execução terminar; executar/retomar histórico; revalidar estado e reativar. Não presumir que `Concurrency=1` bloqueia execução do outro fluxo.

