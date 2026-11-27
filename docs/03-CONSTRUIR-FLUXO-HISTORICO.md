# 03 — Construir o fluxo histórico

> **SUPERADO em 27/11/2026:** este documento descreve o desenho de 487 ações, abandonado. Estado atual: ver docs/11-STATUS-DA-EXECUCAO.md e flow-artifacts/simple/README.md. Documento principal: [15-DOCUMENTACAO-COMPLETA.md](15-DOCUMENTACAO-COMPLETA.md).

## Objetivo

Construir na interface do Power Automate Cloud o fluxo manual `OUTLOOK_01_HISTORICO_ANEXOS_ONEDRIVE`. Ele percorre a rota global paginada da caixa postal primária e salva anexos suportáveis em `/email-automacao/`, com estado recuperável e registro idempotente. É um roteiro proposto, ainda não executado.

**Fatos oficiais:** Graph `GET /me/messages` lista todas as mensagens da caixa postal do usuário, inclusive Deleted Items e Clutter. O Graph usa `$skip` para paginação, normalmente retorna 10 e aceita `$top` de 1 a 1000; páginas grandes podem gerar 504. Sempre usar a URL completa de `@odata.nextLink`. A API não oferece acesso à in-place archive mailbox. Fontes: [List messages](https://learn.microsoft.com/en-us/graph/api/user-list-messages?view=graph-rest-1.0), [Outlook mail API overview](https://learn.microsoft.com/en-us/graph/api/resources/mail-api-overview?view=graph-rest-1.0).

## Pré-condições e gate

Antes de criar ou salvar o fluxo, pela interface e sem usar APIs internas do designer:

1. Confirmar o ambiente correto e que a conta conectada é a esperada. Não pedir senha ou guardar cookies/tokens; MFA deve ser concluído manualmente quando aparecer.
2. Confirmar no designer a disponibilidade de `Office 365 Outlook` e `OneDrive for Business` e das ações `Enviar uma solicitação HTTP`, `Obter metadados do arquivo usando caminho`, `Criar arquivo`, `Obter conteúdo do arquivo usando caminho` e `Atualizar arquivo`.
3. Confirmar conexão de leitura e gravação com uma mensagem/anexo autorizado e arquivo de teste em subpasta controlada; remover o teste somente após autorização e verificação.
4. Testar via ação Office 365 Outlook `Enviar uma solicitação HTTP` um GET mínimo `/v1.0/me/messages?$select=id&$top=1`; revisar status, formato, conta e escopo do resultado. Não assumir suporte a HTTP customizado só pela existência do cartão.
5. Testar um GET ao URI completo `@odata.nextLink` retornado e confirmar que o resultado é a página seguinte sem reconstruir URL. Testar `CustomHeader1` com `Prefer: IdType="ImmutableId"` e confirmar ID no corpo.
6. Testar listagem de anexos e GET Graph do attachment individual em JSON. Conferir se há `contentBytes` base64 e se expressão nativa `base64ToBinary(...)` produz bytes que `Criar arquivo` grava sem alteração. Se o body não for JSON/bytes esperados, parar e documentar bloqueio. Manter Graph IDs imutáveis ao longo da leitura; não passar IDs do Graph à ação `Obter anexo (V2)` sem teste específico de compatibilidade.
7. Antes do fluxo completo, testar tratamento controlado de 404 vs 401/403 e retorno de `Get file metadata using path`; validar onde a interface expõe `statusCode`. Não interpretar qualquer falha como “arquivo ausente”.

Se qualquer teste falhar, registrar status/erro e não prosseguir para importação em massa.

## Criar o fluxo pela interface

1. Criar **Instant cloud flow / Fluxo de nuvem instantâneo** com gatilho **Manually trigger a flow / Disparar um fluxo manualmente**. Usar nome `OUTLOOK_01_HISTORICO_ANEXOS_ONEDRIVE`.
2. Adicionar entradas de execução somente para controle operacional: `Modo` (`iniciar`/`retomar`), opcional limite de páginas por execução, e confirmação de destino. Não solicitar credenciais, dados de mensagens ou conteúdo de anexos como entrada.
3. Inicializar variáveis com nomes estáveis:

   | Nome | Tipo | Valor/finalidade |
   |---|---|---|
   | `DataCorteUtc` | String | `T0` lido do estado persistido. No primeiro início, capturar `utcNow()` antes do primeiro HTTP e persistir/readback uma única vez. |
   | `NextLinkMensagens` | String | URL inicial ou URL completa opaca do Graph persistida para retomar. |
   | `NextLinkAnexos` | String | URL inicial da coleção de anexos; nunca reaproveitar entre mensagens. |
   | `MessageId` / `AttachmentId` | String | IDs imutáveis completos, sem truncar. |
   | `DestinoNome` | String | Nome GUID escolhido e persistido na intenção `Pending`. |
   | `TotalMensagens`, `TotalAnexos`, `TotalSalvos`, `TotalInline`, `TotalItens`, `TotalReferencias`, `TotalFalhas` | Integer | Contadores do lote e auditoria; não usar variáveis compartilhadas em loop paralelo. |
   | `PageComplete` | Boolean | Só verdadeiro depois de terminar mensagens/anexos dessa página. |

   Fórmula de captura inicial, apenas se o registro ainda não tiver `DataCorteUtc`: `utcNow()`.

4. Criar scope `TRY_HISTORICO`. Criar `Do until` com condição de encerramento quando `NextLinkMensagens` estiver vazio **e** nenhum lote pendente permanecer. Configurar limites de iteração/duração finitos e de acordo com o tamanho da fatia. Cada execução deve processar um número limitado de páginas e salvar o cursor ao terminar a página; continuar manualmente em outra execução se o limite de segurança for alcançado.
5. Ação Office 365 Outlook **Enviar uma solicitação HTTP**, nome `Graph_Listar_Mensagens`:

   - Método `GET`.
   - URI inicial: `/v1.0/me/messages?$select=id,receivedDateTime,sentDateTime,parentFolderId,hasAttachments,isDraft&$top=100`.
   - Para páginas seguintes, URI é exatamente o valor salvo em `NextLinkMensagens` (URL completa de `@odata.nextLink`). Nunca editar `$skip`, remover parâmetros nem reconstruir query.
   - Cabeçalho customizado: `Prefer: IdType="ImmutableId"`.
   - Não inserir `$filter=hasAttachments`, `$filter=isDraft`, data ou condição de leitura no histórico: o escopo adotado inclui mensagens recebidas/enviadas, drafts e pastas acessíveis. `hasAttachments` omite mensagens só com anexos inline. O campo `isDraft` no `$select` é apenas para auditoria, nunca filtro.

   `$select` reduz campos retornados sem perder os usados no roteamento. Se o connector não aceitar URI completo, `$select` ou cabeçalho em runtime, registrar bloqueio e não substituir silenciosamente por Get emails (V3).

6. Adicionar `Apply to each` `Loop_Mensagens`, entrada `body('Graph_Listar_Mensagens')?['value']`. Concorrência desligada (`1`) nesta arquitetura. Incrementar contador e salvar temporariamente o `id` imutável atual.
7. Inicializar `NextLinkAnexos` para `concat('/v1.0/me/messages/',uriComponent(variables('MessageId')),'/attachments?$select=id,name,contentType,size,isInline')`. Dentro do `Loop_Mensagens`, criar `Do until` `ATT_Loop_Pages` com saída quando `empty(variables('NextLinkAnexos'))` for true; limites finitos e página por página. Em cada iteração, `Graph_Listar_Anexos` (**Enviar uma solicitação HTTP**, GET, URI `variables('NextLinkAnexos')`, `Prefer: IdType="ImmutableId"`). `ATT_Loop_Items` (**Apply to each**) percorre `body('Graph_Listar_Anexos')?['value']`, concorrência 1. Só após terminar todos os itens da página, `Set variable NextLinkAnexos` para `coalesce(body('Graph_Listar_Anexos')?['@odata.nextLink'],'')`. Para nextLink, preservar a URL integral sem alteração. Ao entrar em nova mensagem, reinicializar o URI inicial; nunca reutilizar cursor de outra mensagem. PoC deve confirmar que o conector aceita URI absoluto/nextLink e `uriComponent()` sem dupla codificação. Se não aceitar, parar, sem reconstruir cursor.
8. Em `Loop_Anexos`, comparar `@odata.type` antes de selecionar a rota:

   - `#microsoft.graph.fileAttachment`: processar como arquivo, inclusive `isInline=true`. Fazer HTTP GET individual com URI `concat('/v1.0/me/messages/',uriComponent(variables('MessageId')),'/attachments/',uriComponent(variables('AttachmentId')))` e `Prefer: IdType="ImmutableId"`; usar os mesmos IDs imutáveis de Graph. `body('Graph_Obter_Anexo')?['contentBytes']` é base64 para `fileAttachment`; `OD_Create_File` (**OneDrive for Business — Create file**) usa `File Content=base64ToBinary(body('Graph_Obter_Anexo')?['contentBytes'])`. Não misturar IDs do Graph com `Get Attachment (V2)` sem prova de compatibilidade. Após Create, ler bytes do destino via `OD_Read_Target_Content`, canonicalizar origem/alvo em base64 conforme o PoC do envelope binário, e só aceitar cópia se comparação exata na seção de bytes de 02 resultar true.
   - `#microsoft.graph.itemAttachment`: pode ser mensagem/contato/evento; Graph `$value` devolve MIME/vCard/iCal conforme tipo. Só exportar após PoC de leitura do body binário via ação HTTP e gravação fiel no OneDrive. Sem esse PoC, registrar `UNRESOLVED_ITEM_ATTACHMENT` e falhar o critério de cobertura, sem descartar silenciosamente.
   - `#microsoft.graph.referenceAttachment`: representa link de arquivo na nuvem. O Graph retorna 405 ao pedir `$value`; registrar `UNRESOLVED_REFERENCE_ATTACHMENT` com metadados permitidos. Não registrar como arquivo salvo nem tentar obter o alvo sem validação de acesso/autenticação.

   Fontes: [Get attachment](https://learn.microsoft.com/en-us/graph/api/attachment-get?view=graph-rest-1.0), [List attachments](https://learn.microsoft.com/en-us/graph/api/message-list-attachments?view=graph-rest-1.0).

9. Para cada `fileAttachment`, seguir o procedimento exato de leitura/atualização do registro em 02. O arquivo canônico de ponteiro é `_controle/registro/index_current.json`, que aponta para a versão imutável; não procurar nem criar um `index.json` alternativo. Validar ponteiro→índice→todas as páginas declaradas e contagens antes de gravar. Bloquear se página esperada estiver ausente/corrompida. Comparar `{mailbox,messageIdImmutable,attachmentIdImmutable}` exatamente nas páginas referenciadas. Uma ausência numérica no registro nunca prova fim. Para nova entrada, criar versão completa de página, reler e validar schema/contagem/IDs; criar índice de próxima geração e fazer readback antes de prosseguir. Ao iniciar/resumir, reconciliar candidato `expectedPageCount+1` e quaisquer órfãos/Pending antes de reservar página. Índices e páginas antigas são mantidos; ausência/parse inconsistente bloqueia e exige reparo, não vira registro vazio. Escrita não é transacional.

   - Sem chave: gerar `guid()` uma vez; formar nome curto com esse GUID e extensão confiável. Preservar apenas prefixo seguro pequeno do nome original; contar o caminho OneDrive decodificado completo e manter abaixo de 400 caracteres. Persistir intenção `Pending` em nova versão da página, reler/validar e confirmar no índice antes de criar o arquivo.
   - Com estado `Pending`: reutilizar `targetName`, consultar metadados de saída. Se estiver lá, `OD_Read_Target_Content` relê seu conteúdo e a comparação exata base64-canônica definida em 02 deve passar; tamanho é apenas pré-checagem. Só então gravar `byteVerification=VERIFIED` e `Complete` com readback. Se faltar, mismatch, leitura ambígua ou forma desconhecida, não sobrescrever nem completar; registrar `MISMATCH`/`UNRESOLVED`, preservar os dois arquivos/estados e bloquear cursor/checkpoint.
   - Com `Complete`: não criar de novo; opcionalmente conferir metadados/tamanho e registrar que foi ignorado por identidade já processada.
   - Se nome/path for recusado, tamanho divergir, comparação de bytes falhar ou leitura não permitir comparação exata, preservar estado e reportar erro. Nunca sobrescrever. Não afirmar hash: o critério aqui é leitura e comparação exata de base64 canônico, não hash.

   Para OneDrive `Create file`, usar `Folder Path=/email-automacao`, `File Name=DestinoNome`, `File Content=base64ToBinary(body('Graph_Obter_Anexo')?['contentBytes'])`. O conector pode substituir caracteres proibidos por `_`; portanto o nome original fica no registro e não é chave. Após criar, obter metadados e reler conteúdo por `Get file content using path`; canonicalizar e comparar conforme 02. Sem comparação true + readback do registro `Complete`, o anexo não conta como salvo.

10. Ao terminar `ATT_Loop_Pages` de uma mensagem, marcar a mensagem completa. Depois de todas as mensagens da página `Graph_Listar_Mensagens` e suas páginas de anexos terminarem sem falhas/Pending/Unresolved, definir `PageComplete=true`. Só então salvar com readback `NextLinkMensagens=coalesce(body('Graph_Listar_Mensagens')?['@odata.nextLink'],'')`. Se a página de mensagens ainda tiver `@odata.nextLink`, persistir a URL completa; se não tiver, somente então a enumeração histórica está no fim. Erro parcial não avança cursor.
11. Após todos os lotes/páginas do histórico, gravar estado `HistoryComplete=true`, conservar `DataCorteUtc=T0` e deixar o checkpoint contínuo apontando para T0. Não usar hora de conclusão como corte inicial; mensagens recebidas durante a extração ficariam fora. Se houve uma falha em qualquer página/anexo, não marcar `HistoryComplete` e não avançar o início do contínuo.
12. Criar scopes `CATCH_HISTORICO` e `FINALLY_HISTORICO`:

   - `CATCH`: configurar **Run after** para falha/timeout/skip do TRY. Registrar ação, status, IDs de origem, página e tipo de falha sem corpo, conteúdo binário, tokens, nem texto privado do e-mail. Falha de parse do registro interrompe.
   - `FINALLY`: executar sempre para relatório e estado final. Relatório em `_auditoria/` informa contadores, cursor retomável, `HistoryComplete`, tempo UTC e classificação de erro. Se houver erro, deixar `T0` preservado e indicar claramente “INCOMPLETO”.

## Critérios de aceite deste fluxo

- Consulta Graph global retorna mensagens esperadas incluindo Sent Items e Deleted Items em testes autorizados.
- Duas ou mais páginas são lidas por nextLink completo, e reexecução retoma sem duplicar saída.
- Para uma mensagem com zero, um e múltiplos anexos, todos os objetos e páginas são classificados.
- Anexo inline-only é encontrado (não usar `hasAttachments` para filtrar mensagens).
- Colisão de nomes originais produz destinos diferentes; nome com caracteres proibidos não é confundido com o original.
- `Pending` interrompido antes/depois de criar saída retoma usando mesmo destino e não sobrescreve.
- 401/403/429/5xx e erro de parse não viram falso 404 nem avançam cursor.
- Um registro inválido ou saída com tamanho inesperado para o processamento sem apagar estado.
- Execução atingindo limite deixa cursor, `T0` e auditoria legíveis; não informa sucesso.

