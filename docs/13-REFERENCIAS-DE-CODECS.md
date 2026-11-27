# Referências de codecs para anexos Graph e OneDrive

> **SUPERADO em 27/11/2026:** este documento descreve o desenho de 487 ações, abandonado. Estado atual: ver docs/11-STATUS-DA-EXECUCAO.md e flow-artifacts/simple/README.md. Documento principal: [15-DOCUMENTACAO-COMPLETA.md](15-DOCUMENTACAO-COMPLETA.md).

Atualizado em 2026-11-27. Este documento reúne contratos publicados pela Microsoft para transportar bytes entre Microsoft Graph e o conector OneDrive for Business. Ele separa esses contratos de comportamentos do conector que ainda precisam de execução controlada no tenant.

## Resumo para a implementação

| Tipo Graph | Forma documentada de obter conteúdo | Conversão para OneDrive | Estado seguro |
|---|---|---|---|
| `fileAttachment` | GET JSON do attachment tem `contentBytes`, declarado `Edm.Binary` e base64 | `base64ToBinary(contentBytes)` para o campo binário do OneDrive | Caminho documentado; validar envelope/bytes no PoC |
| `itemAttachment` | Graph `/$value` retorna o item serializado em MIME (mensagem), iCal (evento) ou vCard (contato) | Necessita que a saída bruta do HTTP do Outlook seja identificada em runtime antes de alimentar o campo binário | Endpoint Graph documentado; codec da ação Outlook não documentado |
| `referenceAttachment` | É um link para conteúdo armazenado em outro local; `/$value` retorna HTTP 405 | Resolver o link por API e permissões apropriadas só após identificar origem e validar acesso | Não existe caminho universal de bytes documentado para qualquer referência |

O filtro de anexos não deve descartar `isInline=true`. Um `fileAttachment` inline continua tendo `contentBytes`; registrar também seu `contentId` e indicador inline nos metadados. A documentação do Graph define o conteúdo e os tipos, mas não promete que todo item anexado ou link de referência possa ser convertido em arquivo simples com o mesmo nome e conteúdo.

## 1. Graph: conteúdo de anexos

### Arquivos: `fileAttachment`

A página do tipo `fileAttachment` define `contentBytes` como `Edm.Binary` e descreve o valor como conteúdo do arquivo codificado em Base64. Ela também lista `id`, `name`, `contentType`, `size`, `isInline` e `contentId`. O Graph alerta que `contentLocation` não é suportado. [Microsoft Graph: fileAttachment](https://learn.microsoft.com/en-us/graph/api/resources/fileattachment?view=graph-rest-1.0)

O endpoint para listar anexos de uma mensagem retorna objetos de attachment e seu exemplo inclui `value[]`, `@odata.type`, `contentBytes`, `id`, `name`, `size` e `isInline`. A própria documentação separa a listagem da obtenção do conteúdo. [Microsoft Graph: list attachments](https://learn.microsoft.com/en-us/graph/api/message-list-attachments?tabs=http&view=graph-rest-1.0)

Para um item identificado como `#microsoft.graph.fileAttachment`, o caminho de fluxo documentado é obter o objeto JSON daquele attachment e converter seu campo `contentBytes` de Base64 para binário. A referência do Workflow Definition Language documenta `base64ToBinary()` para expressões de Power Automate. Exemplo apenas ilustrativo para preencher o campo binário do OneDrive:

```text
base64ToBinary(body('Graph_Get_Attachment_JSON')?['contentBytes'])
```

O nome da ação no exemplo é ilustrativo. O designer real precisa usar o nome estável da ação criado no fluxo.

Graph também documenta `GET .../attachments/{attachment-id}/$value` como retorno de bytes brutos para um file attachment. A resposta desse endpoint pode ser usada como rota alternativa somente depois de validar como a ação HTTP específica do Power Automate entrega essa resposta. Para o fluxo, a rota JSON + `contentBytes` oferece um campo base64 explicitamente documentado e uma conversão documentada. [Microsoft Graph: get attachment](https://learn.microsoft.com/en-us/graph/api/attachment-get?tabs=http&view=graph-rest-1.0)

### Itens anexados: `itemAttachment`

Um `itemAttachment` representa contato, evento ou mensagem. Seu esquema de metadados não define `contentBytes`; o item relacionado é uma propriedade de navegação. [Microsoft Graph: itemAttachment](https://learn.microsoft.com/en-us/graph/api/resources/itemattachment?view=graph-rest-1.0)

O Graph documenta o sufixo `/$value` para obter o conteúdo bruto de um Outlook item. A tabela do endpoint especifica:

- mensagem: conteúdo em formato MIME;
- evento: conteúdo em formato iCal;
- contato: conteúdo em formato vCard.

Isso fornece um caminho Graph documentado para preservar o item anexado como sua representação MIME/iCal/vCard. [Microsoft Graph: get attachment](https://learn.microsoft.com/en-us/graph/api/attachment-get?tabs=http&view=graph-rest-1.0)

O conector Office 365 Outlook declara que item attachments (mensagens, itens de calendário e mensagens NDR) não são suportados por suas ações comuns de attachment. A página recomenda usar uma ação HTTP com Microsoft Entra ID como alternativa. Portanto, não usar **Get Attachment (V2)** para `itemAttachment`. [Office 365 Outlook connector: item attachments](https://learn.microsoft.com/en-us/connectors/office365/)

A ação **Send an HTTP request** desse conector documenta URI, método, corpo de requisição binário e resposta genérica `ObjectWithoutType`. A documentação não fixa como a resposta bruta de Graph `/$value` aparece no corpo daquela ação, nem especifica se ela sai como bytes, string Base64 ou envelope com propriedades. Não selecionar campos hipotéticos como `$content` ou converter a resposta por suposição. [Office 365 Outlook connector: Send an HTTP request](https://learn.microsoft.com/en-us/connectors/office365/)

O guia de conteúdo de Azure Logic Apps descreve envelopes `$content`/`$content-type` para conteúdo binário em workflows de Logic Apps. Essa descrição ajuda a entender o runtime, mas não define a saída da ação específica **Send an HTTP request** no Power Automate. Ela não é prova suficiente para codificar um seletor para essa ação. Para OneDrive, a seção 4 registra separadamente o envelope realmente observado no run da ação Get file content using path. [Azure Logic Apps: handle content types](https://learn.microsoft.com/en-us/azure/logic-apps/logic-apps-content-type)

**Gate obrigatório de implementação para itemAttachment:** fazer um PoC somente de leitura com um itemAttachment real, obter status e shape da saída Graph `/$value` sem registrar o conteúdo privado, e depois gravar uma fixture de bytes de teste em pasta de auditoria própria. Confirmar leitura de volta e comparação byte a byte antes de habilitar cópia automática. Para a gravação final, usar extensão coerente com o tipo MIME, mantendo o nome original completo no registro; não declarar que o item foi preservado se apenas os metadados foram salvos.

### Links: `referenceAttachment`

Graph define um `referenceAttachment` como um link para arquivo em OneDrive for work or school ou outro armazenamento suportado, anexado a uma mensagem, evento ou post. Ele é uma referência a conteúdo localizado em outro lugar, não o payload de um arquivo anexado. [Microsoft Graph: referenceAttachment](https://learn.microsoft.com/en-us/graph/api/resources/referenceattachment?view=graph-rest-1.0)

A API Graph documenta que `/$value` para `referenceAttachment` retorna HTTP 405. Portanto, não tratar esse endpoint como um método de download para essa classe. A URL de origem pode estar em outro serviço e requer resolução e autorização próprias. O fluxo deve registrar tipo, nome e metadados disponíveis, marcar o resultado como referência pendente e jamais contabilizá-lo como conteúdo copiado. Se a origem for identificada como OneDrive e houver acesso explícito, uma resolução separada por API de arquivos pode ser avaliada e testada para aquele caso; isso não constitui cobertura universal. [Microsoft Graph: get attachment](https://learn.microsoft.com/en-us/graph/api/attachment-get?tabs=http&view=graph-rest-1.0)

Não usar o tipo Graph beta como contrato de produção: propriedades adicionais de referência que só estejam documentadas em beta não estabelecem uma disponibilidade garantida em v1.0.

## 2. Ações dos conectores e tipos binários

### Outlook / Microsoft Graph

Na documentação do conector, **Send an HTTP request** tem operação `HttpRequest`; aceita URI completa ou relativa, método HTTP, corpo de requisição binário, `Content-Type` e até cinco campos de cabeçalho customizado. A resposta está tipada apenas como `ObjectWithoutType`. O conector menciona segmentos iniciais `/me` ou `/users/{id}` e segmentos seguintes, entre eles `messages` e `mailFolders`. Embora Graph documente rotas de anexos sob mensagens, a documentação do conector não especifica o shape retornado para todos os endpoints Graph; testar cada chamada usada pelo fluxo. [Office 365 Outlook connector](https://learn.microsoft.com/en-us/connectors/office365/)

O conector **Get Attachment (V2)** retorna propriedades de attachment incluindo `contentBytes` e `isInline`, mas não é a ação apropriada para item attachments, que o próprio conector declara sem suporte. Para manter IDs no mesmo sistema, usar chamadas Graph HTTP para mensagem e attachment no mesmo caminho. Não passar IDs Graph imutáveis para **Get Attachment (V2)** sem uma prova de compatibilidade naquele tenant.

Para evitar timeouts, a documentação do conector recomenda não carregar todos os bytes no trigger de nova mensagem; configure **Include Attachments = No** e busque attachments em ações posteriores. O conector avisa que o trigger pode esperar a conclusão do download dos anexos e expirar quando muitas mensagens com anexos chegam juntas. [Office 365 Outlook connector: trigger limitations](https://learn.microsoft.com/en-us/connectors/office365/)

### OneDrive for Business

As operações publicadas especificam:

| Ação | Entradas documentadas | Saída documentada |
|---|---|---|
| **Create file** (`CreateFile`) | Folder Path (`folderPath`), File Name (`name`), File Content (`body` binário) | Blob metadata |
| **Get file content using path** (`GetFileContentByPath`) | File Path (`path`), Infer Content Type (`inferContentType` booleano opcional) | conteúdo binário |
| **Get file metadata using path** (`GetFileMetadataByPath`) | File Path (`path`) | Blob metadata |
| **Update file** (`UpdateFile`) | File ID (`id`), File Content (`body` binário) | Blob metadata |

A ação **Create file** substitui certos caracteres não permitidos no nome por sublinhados. Assim, o nome original deve permanecer no registro de auditoria, e o nome de destino precisa ser determinístico e validado. A ação **Update file** exige ID do arquivo, não caminho. [OneDrive for Business connector](https://learn.microsoft.com/en-us/connectors/onedriveforbusinessconnector/)

A documentação lista limites de ações específicas: extrair arquivo compactado tem limite de 50 MB/100 itens; triggers de arquivo ignoram arquivos acima de 50 MB; Copy File pode expirar para arquivos grandes conforme a carga do serviço. Ela não declara, nessa página, um tamanho máximo geral que possa ser prometido para os usos de **Create file**, **Get file content using path** e **Update file** aqui descritos. O fluxo não deve anunciar suporte ilimitado nem inferir um máximo de uma ação diferente. Tratar erro, timeout e limite de execução como item não copiado, retomar sem avançar o checkpoint e registrar tamanho e ação que falhou. [OneDrive for Business connector: known limitations](https://learn.microsoft.com/en-us/connectors/onedriveforbusinessconnector/)

### Conversões documentadas em expressões

A referência do Workflow Definition Language inclui `base64ToBinary()` e se aplica a expressões de Power Automate e Azure Logic Apps. Ela define `base64ToBinary()` como conversão de string Base64 em binário. Use essa função para o campo `contentBytes` de um fileAttachment JSON. Não use a função sobre uma resposta Graph `/$value` até que o PoC prove que a saída é uma string Base64; se a ação já entrega conteúdo binário, uma conversão extra pode corromper os bytes. [Workflow Definition Language expressions](https://learn.microsoft.com/en-us/azure/logic-apps/expression-functions-reference)

## 3. Provas de runtime que faltam para o fluxo

Os pontos abaixo são testes de aceitação do tenant, não fatos que a documentação resolve:

1. Para um `fileAttachment` real, confirmar que o HTTP GET individual retorna status de sucesso e `contentBytes` em Base64; o round-trip de OneDrive com fixture não privada de 75 bytes passou, mas não havia amostra de attachment de email para provar a fonte Graph.
2. A fixture de 75 bytes já foi comparada após leitura de volta: Base64 canônico, comprimentos iguais e comparação byte a byte passaram. Repetir essa prova com conteúdo vindo de `fileAttachment` real antes de declarar essa classe coberta. Não usar igualdade textual potencialmente insensível a maiúsculas e minúsculas como prova; não completar registro apenas por tamanho ou nome.
3. Para `itemAttachment`, obter `/$value` e inspecionar somente metadados/shape de saída; não registrar o corpo MIME privado. Confirmar como o designer entrega esse corpo binário e completar o teste de fixture de escrita/leitura/bytes antes de habilitar essa classe.
4. Incluir anexos inline (`isInline=true`) no percurso de teste; não filtrar por esse campo.
5. Confirmar `referenceAttachment` resulta em status 405 no `/$value` e é registrado como referência, sem tentar gravar a URL como se fossem bytes.
6. Fazer os testes de erro de acesso, 404, timeout e payload grande falharem de forma fechada: não atualizar checkpoint e não registrar conclusão para bytes que não foram comparados.
7. A conexão OneDrive e o caminho de auditoria foram confirmados para o canário de 75 bytes. Depois da importação dos fluxos finais, verificar as conexões efetivamente vinculadas e a pasta destino de cada fluxo; a documentação e o canário não comprovam a importação nem as políticas gerais do tenant.

As afirmações de contrato acima vêm de fontes oficiais. O resultado runtime OneDrive adicionado na seção 4 é evidência separada e limitada; não prova download de attachment real nem importa/implanta os fluxos completos.




## 4. Precisão do envelope binário e decisão de canário

A página de conteúdo do runtime descreve o envelope `$content`/`$content-type` e a conversão automática Base64 no escopo de **Azure Logic Apps**. Ela declara que `application/octet-stream` é preservado ao passar o conteúdo sem cast e que `base64ToBinary()` converte texto Base64 para binário. Essa página não afirma que cada saída binária dos conectores do **Power Automate** seja exposta como um objeto JSON com aquelas duas chaves. [Azure Logic Apps: handle content types](https://learn.microsoft.com/en-us/azure/logic-apps/logic-apps-content-type)

A referência separada de expressões WDL diz expressamente que as funções se aplicam a Power Automate e Logic Apps, incluindo `body()` e `base64ToBinary()`. Isso valida as funções de expressão no Power Automate; não transforma o envelope interno de Logic Apps em contrato JSON para a saída de uma ação de conector Power Automate. [Workflow Definition Language expressions](https://learn.microsoft.com/en-us/azure/logic-apps/expression-functions-reference)

Para OneDrive, o contrato do conector é mais direto: **Get file content using path** (`GetFileContentByPath`) retorna `binary`; o parâmetro opcional `inferContentType` é booleano e sua descrição limita seu propósito a inferir o content-type pela extensão. **Create file** recebe o campo `body` como `binary`. **Update file** usa a operação `UpdateFile` e recebe `id` (ID único) mais `body` (`binary`). Para ligar ações, use a saída binária tipada de Get Content no campo binário de Create/Update. Separadamente, a observação real de run para esse Get Content mostrou `body.$content-type` e Base64 em `body.$content`; esses ponteiros são runtime-observed para esta ação/canário, não contrato geral de todos os conectores. Com `Infer Content Type = No`, a ação não pede inferência por extensão; a documentação ainda declara seu retorno como binário. [OneDrive for Business connector](https://learn.microsoft.com/en-us/connectors/onedriveforbusinessconnector/)

### Decisão para o canário

**Canário OneDrive aprovado para a fixture de 75 bytes.** O artefato [evidence-getcontent-20261127.json](../flow-artifacts/native-export/evidence-getcontent-20261127.json) registra `Get file content using path` com `Infer Content Type = No`, HTTP 200, `body.$content-type = application/octet-stream` e `body.$content` Base64. Os 75 bytes decodificados têm SHA-256 `afe6ad9aeaa40187fe7099265c88ea8e7e8e4557355ea385f31e6a7e978e20c4` e coincidem byte a byte com o conteúdo de entrada da ação **Create file**, conforme manifest de bindings. Para essa combinação testada, não é necessária inspeção visual do drawer para decidir o canário: o conteúdo foi extraído e comparado a partir do artefato do run. Run positivo `<RUN_ID>`.

Esse PASS vale só para o round-trip da fixture OneDrive de 75 bytes, não para arquivos arbitrariamente grandes, nem para conteúdo Graph de emails. Não demonstra `UpdateFile` em runtime, cobertura de bytes de um `fileAttachment` real ou o codec de Graph `/$value`. O run negativo `<RUN_ID>` também registrou 404 e mensagem `File not found` para o caminho sentinela ausente; não ampliar essa classificação para qualquer falha.

Essa decisão não autoriza inferir o shape de uma resposta bruta Graph `/$value` da ação Outlook **Send an HTTP request**. Para esse input, a página do conector permanece tipada como `ObjectWithoutType`; um canário de itemAttachment precisa comparar a fixture de ponta a ponta usando o mesmo corpo produzido por aquela ação, ou manter itemAttachment desligado e pendente. Não converter nem ler `body(...)?['$content']` para nenhuma ação sem que seja a forma observada e comparada no próprio fluxo.

**Limites restantes:** não havia amostra de `fileAttachment` de uma mensagem real para testar `contentBytes`; esse caminho segue documentado, mas sem prova runtime de attachment. `itemAttachment` MIME do Graph `/$value` e `referenceAttachment` continuam fora do canário aprovado; não marcar essas classes como copiadas. A importação dos pacotes finais ainda não foi confirmada.

