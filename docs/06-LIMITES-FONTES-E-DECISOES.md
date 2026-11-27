# 06 — Limites oficiais, fontes e validações técnicas

> **SUPERADO em 27/11/2026:** este documento descreve o desenho de 487 ações, abandonado. Estado atual: ver docs/11-STATUS-DA-EXECUCAO.md e flow-artifacts/simple/README.md. Documento principal: [15-DOCUMENTACAO-COMPLETA.md](15-DOCUMENTACAO-COMPLETA.md).

Este documento separa o que é publicado pela Microsoft, o que é escolha de projeto e o que só pode ser confirmado no tenant da conta Contoso.

## Matriz de evidências

| Área | Fato documentado oficialmente | Consequência para a proposta |
|---|---|---|
| Listar histórico | Graph `/me/messages` lista as mensagens da mailbox primária do usuário; inclui Deleted Items e Clutter. Padrão: 10 itens; `$top` entre 1 e 1000; próxima página pelo URL completo `@odata.nextLink`; páginas grandes podem dar HTTP 504. | Histórico global é preferível a Get emails V3 para não depender de um folder picker nem de filtro local dos primeiros 250 itens. Usar `$select`, começar `$top=100`, reduzir se necessário, nunca editar nextLink. |
| Archive mailbox | API Outlook Mail Graph não acessa in-place archive mailboxes. `Archive` (One-Click Archive) não é a mesma coisa. | Não prometer anexos na caixa de arquivo local do Exchange. Escopo final é a primary mailbox acessível. |
| Get emails V3 | Ação por pasta (padrão Inbox). Filtros To/CC/From/Importance/Fetch Only Attachments/Subject são executados contra os primeiros 250 emails da pasta; Search Query é alternativa documentada. | Não usar filtros V3 como substituto de enumeração global completa. |
| Trigger new mail V3 | Configura uma pasta; ignora mensagens com tamanho total superior ao menor entre limite de Exchange admin e 50 MB, e pode ignorar mensagens protegidas ou corpo/anexos inválidos. | Não cobre automaticamente toda hierarquia de pastas; é gatilho simples para uma pasta quando suas limitações são aceitáveis. |
| Download pelo trigger | Include Attachments=Yes faz o conector aguardar download de todos anexos e pode causar timeout em volume simultâneo. Guia recomenda Include Attachments=No + Get Attachment V2. | No fluxo de gatilho, baixar em ação separada. Preferir fluxo Graph por janelas/sweep para escopo global proposto. |
| Inline | `hasAttachments` retorna false se só houver anexos inline. Graph recomenda verificar body/CID para encontrar inline. | Escopo adotado inclui inline: não filtrar `hasAttachments`; enumerar attachments e salvar `isInline=true` com `contentId` no registro. |
| Tipos de attachment | File = `fileAttachment`; item Outlook = `itemAttachment`; link de nuvem = `referenceAttachment`. `$value` de referenceAttachment resulta em 405; `$value` de itemAttachment pode retornar MIME. | Roteamento obrigatório pelo `@odata.type`; links de nuvem são pendências/atalhos, não arquivo de bytes comum. Item attachment requer PoC do body binário no conector. |
| Identificadores | `Prefer: IdType="ImmutableId"` é opcional por request e precisa ser enviado em cada request que precisa de IDs imutáveis. Suporta mensagem e attachment, case-sensitive, estável em movimento dentro da mailbox; muda ao mover para archive mailbox ou exportar/reimportar. | Compor chave com mailbox + IDs imutáveis completos; incluir cabeçalho ao listar e obter. Não truncar nem normalizar caixa. |
| HTTP Office 365 Outlook | Ação `Send an HTTP request` monta requisição Graph, URI full ou relativa, método GET etc. A documentação lista raízes `/me`, `/users/<userId>` e recursos `messages`, `mailFolders`, ... e cabeçalhos customizados. | PoC read-only confirmou `@odata.nextLink` absoluto e resposta Graph com `Prefer: IdType="ImmutableId"`; não valida `$value` nem conteúdo de attachment real. O contrato da ação ainda é genérico para o envelope de resposta (`ObjectWithoutType`). |
| OneDrive Create file | Ação recebe folder path, file name, binary body; caracteres disallow podem ser substituídos por `_`. Não há parâmetro `overwrite` documentado no Create file (Move/Copy têm parâmetro overwrite). Caminho cloud decodificado total incluindo nome tem limite de 400 caracteres. | Usar nome de destino curto, seguro e GUID; guardar nome original no registro. Contar caminho decodificado final e falhar fechado ao exceder. Não supor que pré-checagem + create seja atômica; serializar writers. |
| OneDrive / business | OneDrive for Business connector é de Power Automate e precisa conta Microsoft business/school para estabelecer conexão. Connector está limitado a 100 chamadas por conexão por 60 segundos; file picker mostra até 200 itens, Find files retorna no máximo 100. | A conexão foi verificada para `usuario@exemplo.com.br`. Run de canário confirmou Create File + GetFileContentByPath (`Infer Content Type = No`) com retorno binário e comparação exata de fixture de 75 bytes; ver evidência e limites abaixo. |
| Tamanho arquivo OneDrive | Limite de serviço OneDrive individual file pode chegar a 250 GB; a ação Create File do conector não publica um limite próprio nessa página. Power Automate generic message size é 100 MB, ou 1 GB com chunking para ações que suportam. JSON/base64 e dados de execução acrescentam overhead sobre os bytes originais. | Não afirmar que ação Create File aceita 250 GB ou 100 MB de bytes do anexo. Testar tamanho real da ação e payload; marcar limite efetivo como tenant/ação desconhecido. Recusar/tratar erro sem truncar. |
| Recorrência / duração | Plataforma documenta mínimo de recorrência 60 s, duração máxima por run 30 dias, Until máximo 5.000 iterações, Apply to each arrays 5.000 Low/100.000 outros, chamadas e retries contam para quotas. | Usar lotes finitos, cursor, retry e checkpoint. Frequência de 5 min precisa validação de plano e throttling. Sweep diário é alvo a medir, não garantia. |
| Playwright | Playwright recomenda locators por role/label/texto/test id com auto-wait/retry; MCP fornece snapshots acessíveis e refs válidos somente enquanto a página não muda. | Depois de cada navegação/ação estrutural, observar snapshot atual; usar role/label/texto e referência vista; confirmar resultado antes de salvar/ativar. Não usar clique por coordenada se elemento semântico existe. |

Fontes principais: [Office 365 Outlook connector](https://learn.microsoft.com/en-us/connectors/office365/), [Office 365 Outlook connector known issues](https://learn.microsoft.com/en-us/connectors/office365connector/), [Graph List messages](https://learn.microsoft.com/en-us/graph/api/user-list-messages?view=graph-rest-1.0), [Graph Outlook mail API overview](https://learn.microsoft.com/en-us/graph/api/resources/mail-api-overview?view=graph-rest-1.0), [Graph message resource](https://learn.microsoft.com/en-us/graph/api/resources/message?view=graph-rest-1.0), [Graph List attachments](https://learn.microsoft.com/en-us/graph/api/message-list-attachments?view=graph-rest-1.0), [Graph Get attachment](https://learn.microsoft.com/en-us/graph/api/attachment-get?view=graph-rest-1.0), [Graph immutable IDs](https://learn.microsoft.com/en-us/graph/outlook-immutable-id), [OneDrive for Business connector](https://learn.microsoft.com/en-us/connectors/onedriveforbusiness/), [OneDrive path length](https://support.microsoft.com/en-us/onedrive/what-are-file-path-length-limits), [Power Automate limits](https://learn.microsoft.com/en-us/power-automate/limits-and-config), [Playwright best practices](https://playwright.dev/docs/best-practices), [Playwright locators](https://playwright.dev/docs/locators), [Microsoft Playwright MCP](https://github.com/microsoft/playwright-mcp).

## Consultas e limites importantes

### Consulta histórica global

**Fato:** `/me/messages` é a forma Graph de listar todas as mensagens da mailbox principal, sem limitar à Inbox. A chamada é paginada e a URL em `@odata.nextLink` é opaca. O `$skip` no nextLink pode ser maior que o tamanho de página; não reconstruir uma chamada com `$skip` alterado. Isso contrasta com `Get emails (V3)`, que busca uma pasta e filtra alguns parâmetros apenas nos primeiros 250 itens.

**Proposta:** `/v1.0/me/messages?$select=id,receivedDateTime,sentDateTime,parentFolderId,isDraft,hasAttachments&$top=100`, sem filtro de `hasAttachments`, draft ou data na execução histórica. O filtro de datas não é necessário para o histórico e poderia excluir mensagens que a intenção do usuário considera existente.

### Incremental e possível perda temporal

**Fato:** Graph tem OData `$filter`; propriedades de mensagem incluem received/sent time. Graph delta para mensagens só funciona por pasta, e para seguir hierarquia precisa controlar cada pasta individualmente. Delta query tem filtros limitados.

**Proposta:** incremental em janelas separadas `receivedDateTime` e `sentDateTime`, com intervalo capturado `[checkpoint−24h, upper)`, mais varredura global integral retomável dentro do mesmo fluxo. A janela não garante capturar toda mensagem futura importada com data anterior ao checkpoint ou não exposta temporariamente. A reconciliação deve permanecer em cursor próprio, terminar e repetir. Não usar native V3 trigger como garantia para todas as pastas.

### Tipos de anexos

- `fileAttachment`: arquivo real; `Get Attachment (V2)` documentado retorna `Content Bytes`.
- `itemAttachment`: um item Outlook; quando solicitado como `$value`, pode ser MIME. Ainda é preciso verificar se resposta da ação HTTP do conector sai em bytes compatíveis com `Create file`.
- `referenceAttachment`: referência/link para nuvem; obter `$value` retorna 405. Resolver referência pode exigir acesso separado, permissões e políticas que não foram autorizadas/validadas.
- `isInline=true`: objeto attachment inline; salvar como arquivo binário normal no destino e preservar `contentId` no registro para correlação.

“Todos os anexos suportados” significa todos os objetos que podem ser baixados em bytes pelas ações e permissões reais, com classes não suportadas registradas. Não significa qualquer link externo ou arquivo inacessível.

## Validações técnicas particulares do tenant

O escopo funcional (mensagens recebidas/enviadas, drafts existentes, Deleted Items, Clutter, demais pastas acessíveis e anexos inline) já foi adotado pelo usuário; não é uma decisão a devolver para confirmação. A tabela contém somente gates técnicos que precisam de evidência da interface/runtime. Se um gate falhar, registrar a exceção, manter o estado recuperável e seguir apenas trabalho independente; não pedir que o usuário reduza o escopo enquanto estiver ausente.

O estado abaixo incorpora as observações de runtime registradas em 2026-11-27. Estas observações são limitadas aos testes indicados e não equivalem à importação dos pacotes finais nem à operação dos dois fluxos completos:

> **Atualizado em 27/11/2026:** concluído — ver [15-DOCUMENTACAO-COMPLETA.md](15-DOCUMENTACAO-COMPLETA.md) (importação, execução do histórico saved=5 failed=0, contínuo ligado e confirmado pelo usuário). Amostras de anexos reais permanecem PENDENTES.

| Verificar ao vivo | Evidência adequada |
|---|---|
| Identidade real da conexão Outlook e OneDrive | **PASS observado:** `flow-artifacts/generator/manifests/tenant-bindings.json` registra ambas as conexões como verificadas para `usuario@exemplo.com.br`; sem tokens/credenciais no artefato. |
| Ambiente / criação de cloud flow | **PASS parcial:** ambiente Default identificado e fluxo PoC `00000000-0000-0000-0000-000000000000` executou; pacotes finais foram gerados localmente, mas importação/runtime dos fluxos finais não está confirmada. |
| Conector Outlook / leitura Graph | **PASS parcial:** probes registrados como `graphNextLinkAbsolute=PASS` e `immutableIdHeader=PASS` no manifest de bindings. Não há amostra de `fileAttachment` de email real; `itemAttachment` MIME continua sem resolução. |
| Graph scopes para anexos reais | **PENDENTE:** nenhuma amostra de attachment de email-alvo estava disponível; não concluir que bytes de anexos reais foram recuperados. |
| OneDrive for Business conectado ao mesmo usuário | **PASS no canário:** conexão vinculada à mesma conta; operação Create File e leitura de volta executaram no caminho de auditoria. Não é prova de limites para arquivos grandes. |
| Pasta destino | **PASS observado para o caminho de auditoria:** `/email-automacao/_auditoria/luna-poc-20261127-0734.json`; UI também observou hierarquia `My files/email-automacao`. Não afirmar que todos os subdiretórios de estado têm conteúdo. |
| `nextLink` absoluto aceito pelo cartão | **PASS no probe registrado:** `graphNextLinkAbsolute=PASS`; não é garantia contra throttling ou mutações de mailbox durante varreduras. |
| Immutable header, `$select`, query com datas e `/$value` | `Prefer: IdType="ImmutableId"`: **PASS no probe** (`immutableIdHeader=PASS`). `$select`/filtros temporais e `$value` de attachments: **PENDENTES** até prova de execução adequada. |
| Frequência efetiva, quotas, concorrência | Trigger editável/salvável, run history e analytics/licensing no ambiente |
| Limite efetivo de upload e espaço | Arquivo de teste crescente controlado e quota disponível, observada no destino |
| Proteção/retention/arquivo de mailbox | Confirmar escopo com administrador da organização e dono da mailbox |

## Escopo adotado

O pedido do usuário adota como alvo literal todas as mensagens e todos os anexos expostos pela caixa postal primária acessível: recebidas e enviadas, rascunhos existentes, Deleted Items, Clutter, demais pastas acessíveis e attachments inline. A coleta não filtra `isDraft`, `hasAttachments` ou pasta. `isInline=true` é salvo como arquivo binário e registrado com `contentId`. Essa escolha está adotada; não é pergunta de esclarecimento.

Limitações técnicas continuam no relatório como exclusões ou pendências, sem alterar o escopo adotado: Graph Mail não acessa in-place archive mailbox; mensagem protegida, permissão negada, item não binário ou arquivo inacessível é falha/pêndencia explícita; `referenceAttachment` não tem bytes por Graph `/$value` (405); itemAttachment só é completo se PoC confirmar MIME fiel; falha de payload ou comparação de bytes bloqueia checkpoint. Não registrar essas classes como “copiadas” nem como sucesso.

## Exceções técnicas para registrar sem pergunta de escopo

- Todas as mensagens recebidas/enviadas, drafts existentes, Deleted Items, Clutter, demais pastas acessíveis e inline permanecem no escopo. Nunca transformar uma limitação da ação/conector em exclusão silenciosa de uma classe.
- `itemAttachment`: tentar exportar o raw `$value` MIME do item somente após PoC; se a ação não preservar bytes, manter `UNRESOLVED_ITEM_ATTACHMENT` e no-go para declaração de cobertura.
- `referenceAttachment`: registrar tipo, ID, nome, contentId e referência disponível, estado `UNRESOLVED_REFERENCE_ATTACHMENT`; não baixar URI externa com acesso não validado.
- Medir armazenamento, throttling e tempo de reconciliação no ambiente; se a janela/sweep ficar atrasada, reportar backlog sem declarar completude.
- Usar índice JSON versionado como persistência de compatibilidade UI, reconhecendo seu custo O(N) por lookup e limites de arquivo/ação. Se falhar no PoC de gravação/readback, não iniciar ingestão em massa.

## Evidência de runtime OneDrive e estado dos pacotes (2026-11-27)

> **Atualizado em 27/11/2026:** concluído — ver [15-DOCUMENTACAO-COMPLETA.md](15-DOCUMENTACAO-COMPLETA.md) (importação, execução do histórico saved=5 failed=0, contínuo ligado e confirmado pelo usuário). Os parágrafos abaixo sobre importação e execução são o estado de 27/11 de manhã, mantido como histórico.

O artefato [evidence-getcontent-20261127.json](../flow-artifacts/native-export/evidence-getcontent-20261127.json) registra o fluxo PoC `00000000-0000-0000-0000-000000000000` e o output real da ação OneDrive **Get file content using path**. No run `<RUN_ID>`, a leitura retornou HTTP 200 com `body.$content-type = application/octet-stream` e Base64 em `body.$content`; os 75 bytes decodificados coincidiram byte a byte com a entrada de **Create file**, com SHA-256 `afe6ad9aeaa40187fe7099265c88ea8e7e8e4557355ea385f31e6a7e978e20c4`. O manifest de bindings marca `binaryReadback=PASS` e `exactByteCompare=PASS`. Isso é evidência específica do conector OneDrive, caminho, fixture e conta observados.

O run `<RUN_ID>` verificou o sentinel de caminho ausente: status numérico 404 e mensagem iniciando por `File not found`. Só esse 404 exato pode ser classificado como inexistente; autenticação, parse, timeout e outros status permanecem falhas.

`UpdateFile` tem contrato oficial de operação/entradas, mas não tem canário de execução registrado nessa evidência. Os pacotes history e continuous foram montados e congelados em `flow-artifacts/package-adapter/outputs/release-20261127-0840-history/` e `.../release-20261127-0840-continuous/`; seus receipts dizem `deployed=false`. **Importação e execução dos fluxos completos não estão confirmadas.** Não descrever o pacote pronto como flow implantado.

## Errata recomendada para qualquer instrução antiga

- Trocar a frase “`/me/messages` inclui todas as pastas acessíveis” por “Graph documenta lista global da mailbox primária (inclui Deleted Items e Clutter); Graph Mail não acessa in-place archive mailbox; validar o resultado/escopo no tenant”.
- Não usar `hasAttachments eq true` ao prometer anexos inline.
- Não dizer que gatilho `When a new email arrives (V3)` monitora a mailbox toda; ele tem campo Folder e limites de mensagens.
- Não configurar Include Attachments=Yes como rota padrão de volume; usar Include Attachments=No seguido por Get Attachment V2 se usar o gatilho.
- Não rotular `referenceAttachment` como arquivo binário salvo nem tratar `itemAttachment` igual a `fileAttachment`.
- Não declarar Graph pagination unlimited nem que retry torna a execução infinita.
- Não afirmar que `Create file` garante overwrite=false atomicamente nem que nomes inválidos mantêm identidade; o conector pode substituir caracteres por `_`. Não parar descoberta do registro no primeiro 404: validar índice raiz, páginas comprometidas e candidatos órfãos.
- Não inventar limite exato de Create file a partir do teto de OneDrive service ou generic Power Automate action payload. Usar `UNKNOWN_UNTIL_POC` no limite real da conexão/ação.
- Não afirmar que a frequência 5 minutos está habilitada até confirmar conta/licença e observar execução.
- `docs/plan.txt` sugere reutilizar o pacote oficial Playwright MCP pronto. A instrução atual do dono do fluxo exige a implementação local descrita em [`10-CRIACAO-DO-MCP-PLAYWRIGHT.md`](10-CRIACAO-DO-MCP-PLAYWRIGHT.md); o servidor oficial é apenas referência. Não persistir segredos, tokens, cookies ou credenciais em artefatos do projeto. O MCP usa `secretRef` e redige suas saídas; a linha secreta enviada por `--secret-stdin` ainda passa pelo input da ferramenta host, cujo histórico/retenção não é controlado por este projeto. Não alegar que host logs são omitidos ou que o valor literal nunca é retido fora do projeto. Qualquer MFA que a Microsoft exigir é ação humana; não contornar o desafio e continuar trabalho independente.



