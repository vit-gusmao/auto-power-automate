# 14 — Prova controlada de `itemAttachment` MIME

> **SUPERADO em 27/11/2026:** este documento descreve o desenho de 487 ações, abandonado. Estado atual: ver docs/11-STATUS-DA-EXECUCAO.md e flow-artifacts/simple/README.md. Documento principal: [15-DOCUMENTACAO-COMPLETA.md](15-DOCUMENTACAO-COMPLETA.md).

Atualizado em 2026-11-27. Este procedimento propõe uma prova futura, somente depois de o fluxo histórico base estar importado e estabilizado. **Nenhuma chamada de escrita foi feita ao mailbox nesta pesquisa.** O objetivo é validar se a ação HTTP do conector Outlook entrega a resposta Graph `/$value` como bytes preserváveis para o OneDrive.

## Conclusão documental

Há um caminho Graph oficialmente documentado para criar um rascunho, adicionar um item attachment a uma mensagem desse rascunho, recuperar o conteúdo bruto do attachment em MIME e remover a mensagem-fixture pelo ID que o próprio POST criou:

1. `POST /me/messages` cria um rascunho novo e, por padrão, o salva em Drafts. O envio é uma operação posterior separada. A permissão mínima delegada para conta work/school é `Mail.ReadWrite`. Portanto, omitir `toRecipients` e nunca chamar operação **Send** evita direcionar a fixture a destinatários; confirmar no retorno do Graph que a lista de recipients está vazia antes de prosseguir. A API da Microsoft documenta o rascunho, mas a aceitação da omissão do campo deve ser verificada no PoC e falhar fechada se a validação falhar. [Graph: create message](https://learn.microsoft.com/en-us/graph/api/user-post-messages?view=graph-rest-1.0)
2. `POST /me/messages/{draftId}/attachments` aceita um `itemAttachment`, cujo item pode ser uma mensagem. A API de anexos exige `Mail.ReadWrite` e limita a operação a attachments menores que 3 MB. Usar fixture sintética mínima; não copiar conteúdo de uma mensagem real para a fixture. [Graph: add attachment](https://learn.microsoft.com/en-us/graph/api/message-post-attachments?view=graph-rest-1.0), [itemAttachment resource](https://learn.microsoft.com/en-us/graph/api/resources/itemattachment?view=graph-rest-1.0)
3. `GET /me/messages/{draftId}/attachments/{attachmentId}/$value` é a rota documentada para obter conteúdo bruto de Outlook items. Para um item do tipo mensagem, Graph especifica retorno em formato MIME. A permissão mínima para ler attachments de message é `Mail.Read`; a conexão efetiva precisa ter autorização suficiente para as operações de criação/limpeza também. [Graph: get attachment](https://learn.microsoft.com/en-us/graph/api/attachment-get?view=graph-rest-1.0)
4. Após a prova, `DELETE /me/messages/{draftId}` remove apenas a mensagem identificada. A operação exige `Mail.ReadWrite` e devolve `204 No Content` quando bem-sucedida. A documentação não garante expurgo permanente contra retenção/recuperação do tenant; portanto, registrar que o item de teste pode continuar sob retenção. Nunca executar DELETE com ID vazio, ID de origem ou ID que não veio do POST dessa fixture. [Graph: delete message](https://learn.microsoft.com/en-us/graph/api/message-delete?view=graph-rest-1.0)

O conector **Office 365 Outlook — Send an HTTP request** documenta os campos URI, Method (string), Body (binary), Content-Type (default `application/json`) e retorno genérico `ObjectWithoutType`; documenta raízes `/me` ou `/users/{id}` e o segmento seguinte `messages`. Isso dá o formato geral da ação para as chamadas Graph acima. A página não traz um exemplo explícito dessa sequência POST/GET-`$value`/DELETE nem define o envelope de uma resposta `$value` nessa ação. Assim, URI, serialização JSON no campo Body e codec de resposta são gates de runtime, não conclusões por analogia com uma ação OneDrive. [Office 365 Outlook connector](https://learn.microsoft.com/en-us/connectors/office365/)

## Procedimento futuro seguro

Executar somente dentro de uma run controlada e com limite de tamanho, após importação do fluxo base:

1. **Confirmar identidade e autorização:** antes de escrever, confirmar que a conexão é a conta mailbox esperada, em ambiente esperado, e que o conector tem autorização efetiva para Graph Mail.ReadWrite. Se houver prompt de consentimento administrativo ou a conexão não mostrar a conta esperada, parar sem criar fixture.
2. **Criar draft sintético sem destinatários:** fazer POST apenas a `/v1.0/me/messages` com assunto contendo marcador único `POC-ITEM-MIME-<GUID>` e corpo curto sintético. O JSON não deve conter `toRecipients`, `ccRecipients` ou `bccRecipients`. Aceitar apenas `201 Created` com ID não vazio. Em seguida fazer GET do objeto criado e confirmar: ID igual ao retornado, marcador igual, `isDraft=true`, recipients vazios e pasta Drafts. Se qualquer checagem falhar, não anexar nada e limpar somente o ID recém-criado após confirmar que continua sendo a fixture marcada.
3. **Adicionar itemAttachment de mensagem sintética:** usar `POST /v1.0/me/messages/{draftId}/attachments` com JSON que declara `@odata.type = #microsoft.graph.itemAttachment`, nome-fixture e relação `item` contendo uma mensagem sintética curta. O contrato de `itemAttachment` chama a propriedade de navegação `item` e descreve o item como mensagem/evento; a página Graph de add attachment mostra uma amostra itemAttachment de evento, não uma amostra completa de mensagem sintética. Logo, validar este payload mínimo via PoC; se Graph o rejeitar, não trocar para destinatários/reply/send nem tratar a prova como concluída. A operação fica abaixo de 3 MB conforme o limite Graph publicado.
4. **Ler o raw MIME pela mesma conexão Graph:** capturar status, tipo de saída, chaves/tipos do envelope, tamanho decodificado e hash; não registrar o conteúdo MIME no log. Esperar MIME pelo contrato Graph, mas não presumir se Office 365 Outlook HTTP expõe string, bytes ou `$content`. Um 200 cujo conteúdo não possa ser identificado e decodificado inequivocamente é falha do gate.
5. **Provar round-trip com OneDrive:** se a saída HTTP for mapeada sem ambiguidade para conteúdo binário, criar um arquivo-fixture único em `/email-automacao/_auditoria`; reler com OneDrive **Get file content using path** (`Infer Content Type = No`) e comparar bytes do MIME obtido em Graph com os bytes lidos do OneDrive. Registrar os dois hashes, comprimentos e resultado da comparação, sem persistir conteúdo privado. Somente igualdade byte a byte aprova o codec e a cópia da classe mensagem-item.
6. **Limpar a fixture própria:** após finalizar a extração necessária para evidência, executar DELETE apenas com o `draftId` retornado pelo passo 2 e somente se GET ainda confirmar o marcador-fixture e `isDraft=true`. Confirmar resposta `204`; não usar um ID encontrado por listagem genérica, não apagar drafts preexistentes e não chamar a ação **Send a Draft message**.

## O que a prova pode e não pode concluir

- **PASS possível:** bytes MIME de uma mensagem-fixture sintética atravessam a ação HTTP Graph e OneDrive sem alteração, nessa conexão, ambiente, tamanho e rota testados.
- **Não conclui:** que o HTTP connector preserva todos os MIME de mensagens reais, itens acima do limite de add attachment, todos os formatos (contato/evento), anexos protegidos, referências externas, limites de execução ou importação dos fluxos finais.
- A fixture sintética só valida a serialização de uma mensagem item attachment. Para maior confiança, primeiro procure um `itemAttachment` de origem que já exista e use leitura Graph sem alteração; não altere ou delete mensagem de origem.
- Se não existir item real seguro para teste, a fixture de draft é uma alternativa documentada para não enviar email a ninguém, mas cria e depois deleta um objeto temporário no mailbox. A alteração do mailbox requer a autorização explícita já fornecida para este plano; não foi executada nesta pesquisa.
- Enquanto o gate runtime não passar no fluxo final importado, manter `itemAttachment` como `UNRESOLVED_ITEM_ATTACHMENT`, impedir checkpoint de completude e não declarar cobertura universal de anexos.





