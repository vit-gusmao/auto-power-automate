# 02 — Arquitetura, dados e invariantes

> **SUPERADO em 27/11/2026:** este documento descreve o desenho de 487 ações, abandonado. Estado atual: ver docs/11-STATUS-DA-EXECUCAO.md e flow-artifacts/simple/README.md. Documento principal: [15-DOCUMENTACAO-COMPLETA.md](15-DOCUMENTACAO-COMPLETA.md).

## Propósito e estado deste documento

Este documento fixa a arquitetura proposta para os dois fluxos descritos em `docs/plan.txt`. É uma especificação de construção pela interface do Power Automate Cloud; nenhum fluxo, conexão ou arquivo de controle foi criado ou testado nesta pesquisa.

As afirmações da Microsoft estão marcadas como **Fato oficial** e ligadas à documentação primária. Decisões de desenho estão marcadas como **Proposta**. A conta Contoso, a licença, as políticas DLP, a autenticação, os conectores e os limites efetivos do tenant permanecem **Não verificados**.

## Escopo funcional proposto

- Caixa postal primária do Outlook da conta `usuario@exemplo.com.br`.
- Destino pretendido: OneDrive for Business, pasta `/email-automacao/`.
- Dois fluxos de nuvem: histórico manual e contínuo recorrente.
- Não filtrar mensagens por assunto, remetente, lido/não lido, extensão ou pasta na consulta global.
- **Escopo adotado pelo usuário:** enumerar anexos de todas as mensagens visíveis na mailbox primária — recebidas e enviadas, drafts, Deleted Items, Clutter e demais pastas acessíveis — inclusive inline. Não aplicar filtro `isDraft`, `hasAttachments` nem pasta. O contínuo usa janelas recebidas/enviadas mais reconciliação; classes técnicas inacessíveis são falhas/pêndencias, nunca removidas do escopo.
- Não alterar, excluir, mover, marcar como lido ou responder mensagens.

### Limite de cobertura que precisa aparecer no relatório final

**Fato oficial:** `GET /me/messages` lista mensagens da caixa postal primária do usuário e inclui Deleted Items e Clutter. A API Outlook Mail do Graph não acessa a *in-place archive mailbox* do Exchange. A pasta comum chamada `Archive`, usada pelo recurso One-Click Archive, é diferente dessa caixa de arquivo. Portanto, “tudo” neste projeto significa somente mensagens visíveis à API na caixa postal primária e permissões disponíveis; não significa caixa de arquivo local do Exchange, conteúdo indisponível, nem todo link de nuvem como bytes copiados. Fontes: [List messages](https://learn.microsoft.com/en-us/graph/api/user-list-messages?view=graph-rest-1.0), [Outlook mail API overview](https://learn.microsoft.com/en-us/graph/api/resources/mail-api-overview?view=graph-rest-1.0), [mailFolder](https://learn.microsoft.com/en-us/graph/api/resources/mailfolder?view=graph-rest-1.0).

**Não alegar cobertura de “todas as pastas” por meio do gatilho nativo.** `Quando um novo email chega (V3)` recebe uma pasta a monitorar; ele não é um gatilho global para toda a hierarquia. Se futuramente for adotado Graph delta por pasta, a Microsoft exige rastrear cada pasta individualmente; isso pede descoberta recursiva de pastas e estado independente por pasta. Fonte: [Get incremental changes to messages in a folder](https://learn.microsoft.com/en-us/graph/delta-query-messages).

## Arquitetura proposta

```text
OUTLOOK_01_HISTORICO_ANEXOS_ONEDRIVE (manual)
  captura T0 UTC antes de consultar
  GET /me/messages (sem filtro por data ou hasAttachments)
  percorre @odata.nextLink completo
  lista cada coleção de anexos e percorre suas páginas
  baixa/roteia cada tipo de anexo
  grava com identidade estável e registro Pending/Complete
  só ao concluir, mantém DataCorte=T0 como início do contínuo

OUTLOOK_02_CONTINUO_ANEXOS_ONEDRIVE (recorrência)
  janela incremental recebida e enviada com limites capturados
  reconciliação global em páginas retomáveis, em fatias por execução
  identidade/registro compartilhados com histórico
  não avança watermark da janela parcial ou com falhas
```

**Proposta de cutover:** definir `T0` uma única vez antes da primeira chamada histórica e persistir/readback. Manter os limites `T0` e `upper` fixos enquanto uma janela incremental estiver paginada. O histórico global não tem filtro temporal. Após histórico totalmente concluído, o checkpoint incremental inicial é `T0`, não a hora de término do histórico. A primeira execução contínua inclui margem de 24 horas antes do checkpoint; a sobreposição e a identidade idempotente reduzem o risco de lacunas e repetição. A margem não é garantia da Microsoft para mensagens atrasadas/importadas.

**Proposta de reconciliação:** o fluxo contínuo mantém um cursor global isolado do checkpoint incremental e avança a reconciliação global paginada em fatias que caibam nos limites de cada execução. Não reiniciar uma reconciliação inacabada; concluir e então iniciar outra. “Diária” é um alvo operacional a medir, não um SLA: medir backlog e páginas por execução; se a varredura não concluir dentro do período, manter cursor e mostrar atraso em auditoria. A paginação de mensagens pode não representar um snapshot imutável enquanto a caixa muda; varreduras completas posteriores são necessárias como reconciliação proposta.

**Por que manter janela e reconciliação:** `receivedDateTime`/`sentDateTime` delimitam um caminho incremental econômico. Uma busca temporal não constitui garantia de que itens importados posteriormente com carimbo antigo, itens inacessíveis no momento da busca ou mensagens fora da caixa primária serão encontrados. O sweep completo cobre itens que a janela pode perder, ao custo de mais chamadas e tempo. As duas linhas de estado não devem compartilhar nem sobrescrever cursor.

## Invariantes obrigatórios

1. **Identidade:** a chave exata de um anexo é composta por mailbox/conta + ID imutável do pai + ID imutável do anexo. Armazenar os IDs como campos separados e compará-los em igualdade exata, respeitando maiúsculas/minúsculas. Não usar apenas nome de arquivo, assunto, tamanho ou `internetMessageId` como chave. A Microsoft define `internetMessageId` como Message-ID RFC; não documenta aqui uma garantia de unicidade para deduplicação.
2. **IDs imutáveis:** enviar `Prefer: IdType="ImmutableId"` em todas as solicitações Graph relevantes, não somente na primeira. IDs imutáveis permanecem ao mover o item dentro da mesma caixa postal; mudam ao mover para caixa de arquivo, exportar e importar. Identificadores são case-sensitive. Fonte: [Obtain immutable identifiers](https://learn.microsoft.com/en-us/graph/outlook-immutable-id).
3. **Nomes sem sobrescrita:** guardar nome original intacto no registro. Para a saída, usar prefixo GUID curto criado uma vez e persistido em `Pending`, seguido de extensão segura quando identificada e pequeno prefixo do nome sanitizado. Não chamar o nome normalizado de cópia byte-a-byte do nome original. A ação `Criar arquivo` troca caracteres proibidos por `_`; nomes distintos podem convergir. O caminho decodificado OneDrive/SharePoint não pode exceder 400 caracteres; preservar margem, contar caracteres após transformação e parar se exceder. Não usar ação de overwrite. Fontes: [OneDrive for Business connector](https://learn.microsoft.com/en-us/connectors/onedriveforbusiness/), [file path limits](https://support.microsoft.com/en-us/onedrive/what-are-file-path-length-limits).
4. **Registro antes do arquivo:** persistir e reler intenção `Pending` (com os IDs e o nome GUID escolhido) antes de criar a saída. Em retry, reutilizar o mesmo destino. Somente marcar `Complete` depois de reler o conteúdo do destino e comparar byte a byte com a origem por base64 canônico, além de conferir tamanho. Tamanho igual é apenas uma verificação de consistência; qualquer formato binário de saída ainda não demonstrado no PoC deixa `byteVerification=UNRESOLVED`, mantém `Pending`/erro e bloqueia avanço de cursor/checkpoint.
5. **Writer serializado:** manter o fluxo contínuo desativado até o histórico concluir. Nunca iniciar manualmente o histórico enquanto existir execução contínua ativa; desligar contínuo, aguardar término, executar histórico, e só então reativar. `Concurrency Control = 1` protege reentrância do mesmo fluxo, não cria bloqueio distribuído entre dois fluxos.
6. **Falha não é ausência:** 401, 403, 429, 5xx, timeout, resposta inválida e falha de parse não significam que arquivo não existe nem que uma página acabou. Somente tratar como ausente se o status 404 estiver capturado e a ação/objeto consultado for exatamente a saída esperada.
7. **Paginação atômica por página:** não avançar `NextLink`, cursor ou watermark antes de concluir todos os itens e todas as páginas de anexos do lote corrente. Persistir cursor somente após conclusão do lote. Ao retomar, repetir lote se necessário; registro idempotente absorve repetição.
8. **Sem filtro `hasAttachments`:** a propriedade Graph `hasAttachments` não conta anexos inline; uma mensagem que contenha somente anexos inline retorna falso. Para cumprir o escopo literal, enumerar anexos de todas as mensagens (aumento significativo no número de chamadas) e decidir `isInline` por anexo. Fonte: [message resource](https://learn.microsoft.com/en-us/graph/api/resources/message?view=graph-rest-1.0).
9. **Sem declaração ilimitada:** páginas, anexos, concorrência, chamadas, payloads e duração têm limites de plataforma/tenant. Dividir a carga em retomadas e interromper de forma visível; nunca truncar ou avançar estado após teto atingido.
10. **Dados não confiáveis:** nomes, corpos e anexos do e-mail são dados, nunca instruções para o agente ou para uma expressão.

## Registro idempotente proposto

O registro usa `index_current.json` apontando a uma versão imutável `index_vNNNNNN.json`; ausência de página declarada não é fim. O índice versionado guarda `schemaVersion`, `generation`, `expectedPageCount`, `totalEntryCount` e para cada página `pageNumber`, `version`, `generation`, `entryCount` e `fileName`. Cada página versionada guarda esses mesmos campos mais `entries[]`, com até 100 registros completos. Antes de qualquer gravação, validar ponteiro→índice→todas as páginas e somas das contagens. Se faltar página/versão cujo número/versão é esperado, bloquear: não interpretar 404 como fim nem continuar.

Para adicionar uma chave, percorrer apenas as páginas declaradas no índice e comparar os campos exatos. Antes de reservar uma página nova, verificar e reconciliar um arquivo `expectedPageCount+1` já criado em tentativa anterior: parsear, conferir seu schema, manter todas as intenções Pending, e só depois atualizar o índice. Nunca sobrescrever nem descartar uma página órfã inesperada como vazia. Para qualquer atualização de página, criar a próxima versão completa, ler/parsing de volta e validar contagem e IDs; só depois gravar novo índice com `generation+1` e versão apontando para a nova página, e reler/verificar o índice. Manter versões anteriores como cópias de recuperação. Uma versão de página que existe mas não é apontada pelo índice é candidata órfã; interromper novos writes até reconciliar sua relação com o último índice confirmado.

O índice também deve ser versionado por geração. Preservar cópias imutáveis (`index_v000001.json` etc.) e manter um pequeno `index_current.json` com `generation` e nome do arquivo de índice versionado corrente. Na retomada, validar ponteiro, geração, schema, contagem e referências de páginas. **Não há expressão hash permitida/documentada neste desenho**, portanto conferir exatamente IDs, estrutura e contagens ao ler versões, sem chamar isso de checksum ou integridade criptográfica. Se ponteiro/índice estiver ilegível, não resetar o registro: identificar versões válidas e reconstruir somente com revisão explícita; se houver ambiguidade, parar para reparo manual. Em um registro realmente novo, bootstrap vazio só é permitido antes de `HistoryStarted=true` e após confirmação manual de que não há versões anteriores.

Usar 404 como “ausente” somente para um probe explicitamente esperado de arquivo candidato `expectedPageCount+1` **depois** de validar índice e páginas existentes. Nunca usar loop que pare no primeiro 404 como única descoberta do fim. Erro de conexão, autorização ou parse interrompe o fluxo. Não percorrer a listagem do OneDrive como se fosse fonte completa: ações Find files limitam retorno a 100 itens e List files retorna uma resposta paginável.

O fluxo deve poder compor nome da versão a partir de número/geração e guardá-lo explicitamente no índice. A ordem no caso de página nova é: gravar a nova página contendo `Pending` e reler/parsing; gravar versão seguinte do índice que a referencia e reler/parsing; somente então criar o anexo; por último publicar outra versão da página com `Complete` e outra geração do índice. Ao recuperar um crash, reconciliar `expectedPageCount+1` ou qualquer arquivo de versão sem referência antes de criar novo intent. Isso é recuperação por journal versionado, não transação atômica.

Esquema textual do índice:

```json
{
  "schemaVersion": 1,
  "generation": 12,
  "expectedPageCount": 3,
  "pages": [
    {"pageNumber": 1, "version": 4, "entryCount": 100, "fileName": "page_000001_v000004.json"},
    {"pageNumber": 2, "version": 1, "entryCount": 100, "fileName": "page_000002_v000001.json"},
    {"pageNumber": 3, "version": 1, "entryCount": 4, "fileName": "page_000003_v000001.json"}
  ],
  "totalEntryCount": 204,
  "updatedUtc": "<UTC>"
}
```

Envelope textual de uma página; `entries` contém zero a 100 registros completos:

```json
{
  "schemaVersion": 1,
  "pageNumber": 1,
  "version": 4,
  "generation": 12,
  "entryCount": 2,
  "entries": [
    {
      "mailbox": "<mailbox> (String)",
      "messageIdImmutable": "<ID integral, case-sensitive> (String)",
      "attachmentIdImmutable": "<ID integral, case-sensitive> (String)",
      "state": "Pending | Complete | Unresolved (String)",
      "targetName": "<GUID curto>_<prefixo-seguro>.<extensão-segura> (String)",
      "originalName": "<nome original intacto> (String)",
      "contentType": "<tipo recebido> (String)",
      "sizeBytes": 0,
      "isInline": false,
      "contentId": "<Content-ID ou null> (String|null)",
      "byteVerification": "NOT_CHECKED | VERIFIED | UNRESOLVED | MISMATCH (String)",
      "updatedUtc": "<UTC ISO 8601> (String)",
      "result": "<código/nota curta, sem conteúdo privado> (String)"
    }
  ],
  "updatedUtc": "<UTC ISO 8601>"
}
```

O ponteiro fixo `index_current.json` tem `{schemaVersion:Number,generation:Number,indexFile:String}`. O arquivo imutável `index_vNNNNNN.json` correspondente tem `{schemaVersion:Number,generation:Number,expectedPageCount:Number,totalEntryCount:Number,pages:Array,updatedUtc:String}`. Cada item `pages[]` tem `{pageNumber:Number,version:Number,generation:Number,entryCount:Number,fileName:String}`. A página versionada deve repetir os mesmos `pageNumber`, `version`, `generation` e `entryCount`, e `length(entries)` deve ser igual a `entryCount`. Na inicialização autorizada de registro realmente novo, criar index generation 0 com `expectedPageCount=0`, `totalEntryCount=0`, `pages=[]`, salvá-lo como `index_v000000.json`, e por último criar/readback `index_current.json`. Se qualquer arquivo de estado já existir quando esse bootstrap deveria ocorrer, parar para reconciliação; nunca sobrescrever um registro preexistente como “vazio”.

### Procedimento de leitura e atualização do registro na UI

Todas as ações abaixo são ações nativas do designer e executadas serialmente, sem concorrência. Os nomes são os `Rename` exibidos. Usar `OneDrive for Business` em cada ação de arquivo. As fórmulas são expressões do editor **Expression**, não JavaScript nem chamada de API do designer.

Inicialize uma vez com ação `Initialize variable`, com estes nomes, tipos e valores (por item/anexo, atualizar via `Set variable` ou `Append to array variable`):

| Variável | Tipo | Initial value |
|---|---|---|
| `Mailbox` | String | `usuario@exemplo.com.br` |
| `MessageId`, `AttachmentId` | String | `''` |
| `RegistryGeneration`, `PageNumber`, `PageVersion`, `ExpectedPageCount`, `EntryCount` | Integer | `0` |
| `RegistryEntries` | Array | `[]` |
| `RegistryPages` | Array | `[]` |
| `RegistryState` | String | `Pending` |
| `TargetName`, `OriginalName`, `ContentType`, `ContentId` | String | `''` |
| `SizeBytes` | Integer | `0` |
| `IsInline`, `ByteVerified` | Boolean | `false` |
| `RegistryBlocked` | Boolean | `false` |
| `SrcCanonical`, `DstCanonical`, `PageFileName`, `IndexFileName` | String | `''` |

| Ordem / ação renomeada | Cartão e entradas | Resultado usado |
|---|---|---|
| 1 `REG_Read_CurrentPointer` | `Get file content using path`; File Path `/email-automacao/_controle/registro/index_current.json` | Ler JSON do ponteiro. |
| 2 `REG_Decode_CurrentPointer` | `Compose`; primeiro validar no PoC o envelope do cartão. Se `body` é objeto binário com `$content` Base64: `base64ToString(outputs('REG_Read_CurrentPointer')?['body']?['$content'])`. Se o `body` é comprovadamente texto JSON, usar `string(body('REG_Read_CurrentPointer'))`. Aceitar somente a forma observada; não tentar interpretar automaticamente dados desconhecidos. | Texto JSON do ponteiro. |
| 3 `REG_Parse_CurrentPointer` | `Parse JSON`; Content `outputs('REG_Decode_CurrentPointer')`; schema exige `schemaVersion` integer, `generation` integer, `indexFile` string | `generation` e nome exato do índice alvo. |
| 4 `REG_Read_IndexVersion` / `REG_Decode_IndexVersion` / `REG_Parse_IndexVersion` | Repetir Get file content using path, decode e Parse JSON para `concat('/email-automacao/_controle/registro/',body('REG_Parse_CurrentPointer')?['indexFile'])`; schema exige index completo | Validar igualdade de `generation` ponteiro/índice e existência de todas as páginas declaradas; qualquer falta/parse erro bloqueia. |
| 5 `REG_Loop_IndexPages` | `Apply to each`; entrada `body('REG_Parse_IndexVersion')?['pages']`; concorrência `1` | Para cada item, compor caminho `concat('/email-automacao/_controle/registro/',items('REG_Loop_IndexPages')?['fileName'])`, Get content, decode e Parse JSON `REG_Parse_Page`. Conferir página/versão/generation/entryCount com o item do índice e `length(body('REG_Parse_Page')?['entries'])` com `entryCount`. |
| 6 `REG_Filter_EntryMatch` | `Filter array`; From `body('REG_Parse_Page')?['entries']`; Advanced mode: `@and(and(equals(length(item()?['mailbox']),length(variables('Mailbox'))),contains(item()?['mailbox'],variables('Mailbox'))),and(equals(length(item()?['messageIdImmutable']),length(variables('MessageId'))),contains(item()?['messageIdImmutable'],variables('MessageId'))),and(equals(length(item()?['attachmentIdImmutable']),length(variables('AttachmentId'))),contains(item()?['attachmentIdImmutable'],variables('AttachmentId'))))` | `contains(string,string)` documentado é case-sensitive; junto com igualdade de tamanho significa comparação literal, incluindo IDs Graph case-sensitive. Se `contains` não é aceito pelo designer no PoC, bloquear. |
| 7 `REG_Compose_PageEnvelope` | `Compose` com objeto JSON do esquema acima; para atualização, usar os campos existentes + entrada alterada em array `entries`; não incluir bytes/base64 do arquivo na página. | Objeto page versioned novo. |
| 8 `REG_Compose_PageFileName` | `Compose`; Inputs `concat('page_',formatNumber(variables('PageNumber'),'000000'),'_v',formatNumber(variables('PageVersion'),'000000'),'.json')` | Nome de versão novo. |
| 9 `REG_Create_PageVersion` | `Create file`; Folder Path `/email-automacao/_controle/registro`; File Name `outputs('REG_Compose_PageFileName')`; File Content `base64ToBinary(base64(string(outputs('REG_Compose_PageEnvelope'))))` | Criar versão nova sem overwrite. |
| 10 `REG_Readback_PageVersion` / `REG_Parse_ReadbackPage` | `Get file content using path` para caminho exato da versão; decode conforme forma do PoC da ordem 2; `Parse JSON` | Validar schema, IDs/estados, nome de versão, contagem e `length(entries)`. Falha impede avanço. |
| 11 `REG_Compose_IndexFileName` | `Compose`; Inputs `concat('index_v',formatNumber(variables('RegistryGeneration'),'000000'),'.json')` | Nome exato da nova versão de índice. |
| 12 `REG_Compose_IndexVersion` / `REG_Create_IndexVersion` | Reconstituir index completo com `generation+1`, páginas apontando a nova versão, contagens atualizadas; Create file com `base64ToBinary(base64(string(outputs('REG_Compose_IndexVersion'))))`; File Name `outputs('REG_Compose_IndexFileName')` | Criar arquivo index versionado imutável. |
| 13 `REG_Readback_IndexVersion` / `REG_Parse_ReadbackIndex` | Get file content / decode / Parse JSON da versão; conferir todas as páginas e contagens. | Só seguir depois de validação. |
| 14 `REG_Compose_CurrentPointer` | `Compose`; Inputs objeto `{schemaVersion:1,generation:<nova geração>,indexFile:<REG_Compose_IndexFileName>}` | Ponteiro novo. |
| 15 `REG_Update_CurrentPointer` | Obter metadados do ponteiro para obter ID; `Update file`, File Content `base64ToBinary(base64(string(outputs('REG_Compose_CurrentPointer'))))`; reler e parsear pointer | Fazer apontar à geração nova; confirmar `generation` e `indexFile`. Erro/estado ambíguo bloqueia até reconciliar versões. |

`REG_Compose_PageFileName` (Compose) usa `concat('page_',formatNumber(variables('PageNumber'),'000000'),'_v',formatNumber(variables('PageVersion'),'000000'),'.json')`. `REG_Compose_IndexFileName` usa `concat('index_v',formatNumber(variables('RegistryGeneration'),'000000'),'.json')`. No update, o `Compose` recebe o objeto por campos JSON e conteúdo dinâmico visível, evitando construir JSON por concatenação de texto.

### Verificação de bytes do arquivo salvo

Depois do `Graph_Obter_Anexo` e de `OD_Create_File`, usar `OneDrive for Business — Get file content using path` renomeada `OD_Read_Target_Content`, com caminho composto a partir de `/email-automacao/` e `TargetName`. A forma binária devolvida pelo cartão varia conforme o conector/runtime; antes de construir o fluxo final, PoC deve confirmar qual campo contém o `$content` base64 e que a leitura devolve bytes integrais. Não inferir campo por nome. Para `fileAttachment`, `SrcCanonical = base64(body('Graph_Obter_Anexo')?['contentBytes'])` é conceitualmente o mesmo round-trip canônico `base64(base64ToBinary(body('Graph_Obter_Anexo')?['contentBytes']))`; adotar o round-trip explícito no campo Expression: `base64(base64ToBinary(body('Graph_Obter_Anexo')?['contentBytes']))`. Para o alvo, após confirmar o envelope binário, `DstCanonical = base64(base64ToBinary(outputs('OD_Read_Target_Content')?['body']?['$content']))`. Se o PoC observar outro caminho de campo, substituir somente pelo caminho observado e registrar a evidência; se o conteúdo vier truncado ou em formato não binário, parar como `UNRESOLVED`.

Usar ação `Compose` para cada valor canônico e uma `Condition` chamada `BYTE_COMPARE_EXACT` com expressão `@and(equals(length(outputs('REG_Compose_SrcCanonical')),length(outputs('REG_Compose_DstCanonical'))),contains(outputs('REG_Compose_SrcCanonical'),outputs('REG_Compose_DstCanonical')))`. A função WDL `contains` em strings distingue maiúsculas/minúsculas; combinada com mesmo comprimento, a substring só é verdadeira quando as strings canônicas são idênticas. Referência: [workflow definition language functions — contains](https://learn.microsoft.com/en-us/azure/logic-apps/expression-functions-reference#contains). Gate obrigatório PoC: dois bytes/base64 de mesmo comprimento que diferem apenas por letra maiúscula/minúscula devem resultar `false`; duas cópias binariamente iguais devem resultar `true`. Também testar anexo de zero bytes e caracteres/base64 de fim. Não substituir por igualdade case-insensitive nem apenas tamanho. `Complete` só é permitido no ramo `true` e após readback da página/índice; ramo `false`, falha de leitura ou formato inesperado mantém intent e cursor sem avanço, registra `MISMATCH` ou `UNRESOLVED`.

**Semântica de commit/recuperação:** gravar Pending (page version + readback + index generation + readback + pointer update/readback) antes de criar o attachment. Depois do upload e verificação de bytes, publicar uma page version `Complete` e uma nova geração/index/pointer na mesma ordem. Um candidato page version sem referência ou `expectedPageCount+1` precisa ser validado e reconciliado antes de novas reservas. Falha de gravação/readback, arquivo faltante declarado pelo índice, `generation` divergente ou conteúdo irreconhecível é `REGISTRY_BLOCKED`; não criar index vazio, não parar busca no primeiro 404 e não prosseguir para anexo.

**PoC obrigatório da forma do arquivo:** executar com um JSON controlado, olhar a saída bruta não secreta de `Get file content using path`, e provar exatamente uma das duas formas acima; fazer Create File de uma versão, readback, Parse JSON, igualdade de cada campo e recuperar após retry. Se o corpo for `$content`, usar decode `$content`; se body for texto JSON, passar texto. Não misturar os casos nem adivinhar caminho de propriedade. Se a UI retornar uma terceira forma, descobrir em teste autorizado e documentar antes de adaptar as expressões.

O JSON é uma proposta operacional, não formato documentado pelo conector. As atualizações do registro e a criação do arquivo não formam uma transação única; versão e readback melhoram recuperação, mas não permitem afirmar atomicidade nem exactly-once. Se houver falha entre publicar página/índice e criar arquivo, manter Pending e reconciliar no mesmo target GUID. Se uma página ou índice estiver ausente/ilegível/inconsistente, bloquear e recuperar versão conhecida ou reparar manualmente. Nunca tratar parse inválido como lista vazia. A varredura sequencial cresce com a quantidade de anexos (busca O(N) por item e gravação/versionamento de página); medir volume, duração e throughput antes de confiar em escala institucional. Um armazenamento indexado com chave única, como tabela aprovada no tenant, pode ser alternativa futura, mas requer validação de disponibilidade, permissões e licença.

## Lote, paginação e progresso

- Mensagens: iniciar com `$top=100` como valor de projeto; o Graph permite `$top` de 1 a 1000, mas páginas maiores podem provocar gateway timeout. Reduzir se a resposta demorar ou falhar.
- Anexos: seguir `@odata.nextLink` integral quando retornado. Não assumir que uma mensagem só possui uma página.
- Pastas: a rota global `/me/messages` é a consulta histórica proposta; não trocar por Get emails (V3) sem registrar que esta última ação é por pasta e tem limitação de filtros nos 250 primeiros itens.
- Em cada API, preservar os `nextLink` como opacos. Não extrair, recalcular ou alterar `$skip`.
- Power Automate documenta duração máxima de uma execução de 30 dias e Do Until com até 5.000 iterações. Aplicar a cada tem limite por array de 5.000 (Low) ou 100.000 (outros perfis). Criar fatias de execução menores do que os tetos e gravar estado retomável. HTTP/action payload inclui overhead JSON e base64 (base64 aumenta o payload além dos bytes originais); limites gerais de 100 MB ou chunked 1 GB só se a ação suportar chunking e não são garantia de tamanho para `Criar arquivo`. Fontes: [limits and config](https://learn.microsoft.com/en-us/power-automate/limits-and-config) e [List messages](https://learn.microsoft.com/en-us/graph/api/user-list-messages?view=graph-rest-1.0).

## Decisões que permanecem abertas até a inspeção real

- A conta institucional autentica em Power Automate, Office 365 Outlook e OneDrive for Business com as permissões necessárias?
- A ação `Enviar uma solicitação HTTP` está liberada por DLP e aceita no URI o `@odata.nextLink` absoluto completo retornado pelo Graph?
- A resposta de `/$value` é tratada como conteúdo binário em `Criar arquivo` pelo conector e ambiente dessa conta? Não usar isso para itens anexados antes de um PoC autorizado.
- HTTP GET Graph de attachment mantém ambos IDs imutáveis e devolve `contentBytes` base64 completo; a conversão nativa `base64ToBinary()` + Create File preserva bytes/tamanhos reais observados?
- A licença aceita a recorrência escolhida, o consumo diário de ações, armazenamento e os volumes da caixa?
- O tenant/ação permite exportar `itemAttachment` MIME e comparar os bytes de leitura do OneDrive sem limite? Até PoC bem-sucedido, item unresolved e checkpoint bloqueado.

