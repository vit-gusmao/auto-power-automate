# Gerador local de definições WDL

> **SUPERADO em 27/11/2026:** este documento descreve o desenho de 487 ações, abandonado. Estado atual: ver ../../docs/11-STATUS-DA-EXECUCAO.md e ../simple/README.md.

## Estado

O gerador já monta as definições estruturais dos dois fluxos. O histórico inclui paginação completa, journal versionado, recuperação de `Pending` e reconciliação de página/índice órfãos. O contínuo usa um único pipeline serializado para janela recebida/enviada e sweep, com limites persistidos e checkpoint protegido. A geração está sujeita a limites estáticos de 500 ações, oito níveis de contêiner e nenhum `Terminate` dentro de `Foreach`/`Until`.

Há três estados locais distintos. A saída de `buildCandidate()`/`cli generate` é `SCAFFOLD_ONLY`, `NOT_DEPLOYED` e `deployed:false`; é uma representação local e não um pacote importável. Com manifesto completo e validação WDL, `emit-packaging-envelopes.mjs` emite envelopes `APPROVED_FOR_NATIVE_PACKAGING`, ainda não implantados. O adaptador F2 então gera ZIPs `PACKAGE_BUILT_NOT_DEPLOYED` com recibos verificáveis; a importação/salvamento/execução cloud é uma etapa adicional. Em 27/11/2026, os envelopes e ZIPs do release `0840` foram construídos: histórico em importação; contínuo em HOLD até o histórico completar. Os recibos permanecem `deployed:false`.

A proveniência de seletor é discriminada como `observed` (ID de execução) ou `documented` (fonte primária e JSON Pointer). Para Graph `fileAttachment.contentBytes`, o contrato do campo é documentado, sem amostra de anexo real do mailbox; round-trip canônico é uma proteção, não prova do envelope de bytes em mensagem real. `itemAttachment` e `referenceAttachment` seguem unresolved e não podem ser contados como arquivos copiados. Templates OneDrive `CreateFile` e `GetFileContentByPath` vieram do export v2 nos slots observados; o export v1 segue como doador estrutural F2. O donor local em `native-donors/history-definition.json` contém somente ações de prova. Este gerador não importa, cria, ativa nem executa fluxos na nuvem.

## Comandos

Use Node.js 24. O gerador não requer dependências npm.

```powershell
node src/cli.mjs validate <manifest.json>
node src/cli.mjs generate <manifest.json> <diretorio-de-saida-novo>
node --test test/generator.test.mjs
```

`generate` verifica o SHA-256 do export antes de gravar. Os nomes de saída são criados com `wx`; a geração para se já existirem. O resultado é JSON WDL de candidato local, não um pacote de solução importável.

## Manifesto e bindings

O manifesto v1 exige:

- `evidence`: caminho relativo e SHA-256 do export, ID da execução de evidência e horário de verificação.
- `environment` e conexões Outlook/OneDrive com IDs e referências confirmados.
- Diretórios OneDrive observados para `/email-automacao`, `/_controle`, `/_controle/registro`, `/_controle/estado` e `/_auditoria`.
- Template observado para o trigger manual `Request`; Recurrence built-in com provenance documentada; ações com template observado ou contrato documentado aprovado por papel.
- Slots de conector declarados por JSON Pointer, método Graph GET observado e referências de conexão que correspondem ao ambiente verificado.
- Proveniência por seletor: `observed` com ID de execução registrada ou `documented` com URL primária e JSON Pointer aprovado por campo. Graph response pointers têm fontes Microsoft Learn; Graph `fileAttachment.contentBytes` usa gate de round-trip; OneDrive binary/control codecs neste tenant têm uma fixture runtime positiva.
- Seletores de respostas para coleções de mensagens/anexos, nextLink, IDs imutáveis, metadados e conteúdo de controle.
- PoCs de nextLink absoluto, cabeçalho de ID imutável, readback binário e comparação byte a byte. O sentinel 404 e a evidência de baseline limpo são provas separadas.

### Estado das bindings reais do tenant

O arquivo [tenant-bindings.json](manifests/tenant-bindings.json) registra os templates nativos observados e a proveniência dos exports v1/v2. Inclui Graph HTTP e OneDrive metadata do export v1, além de OneDrive CreateFile/GetFileContentByPath do export v2. Os hashes SHA-256 são recalculados pelo script [prepare-tenant-manifest.mjs](src/prepare-tenant-manifest.mjs). O manifesto congelado no release tem SHA-256 `3425e19833e11c679b0778ee8ddc577c580ab57e31ef5fb270ad6a395bbc27a1`; os envelopes e as cópias F2 carregam o mesmo valor em `bindingEvidenceSha256`.

O manifesto inclui bindings `UpdateFile` com provenance `documented`: host/conexão OneDrive vem do export v2 observado e `operationId`, `id` e `body` seguem o contrato do [conector OneDrive for Business](https://learn.microsoft.com/en-us/connectors/onedriveforbusinessconnector/#update-file). A Recurrence de cinco minutos usa o WDL built-in documentado pela [referência Microsoft Learn](https://learn.microsoft.com/en-us/azure/logic-apps/logic-apps-workflow-actions-triggers#recurrence-trigger), com `frequency=Minute`, `interval=5` e `timeZone=UTC`. F2 aceitou estruturalmente os pacotes; validação e execução no importador Power Automate continuam pendentes.

Os codecs OneDrive foram observados em `evidence-getcontent-20261127.json`: GetFileContentByPath retornou `application/octet-stream` em `/body/$content`; uma fixture JSON de 75 bytes passou round-trip e comparação exata (SHA-256 `afe6ad9aeaa40187fe7099265c88ea8e7e8e4557355ea385f31e6a7e978e20c4`); um caminho ausente retornou status 404 e `File not found`. Os seletores Graph usam ponteiros documentados nas fontes oficiais; `fileAttachment.contentBytes` ainda não foi amostrado de um e-mail real. `sourceBinaryBase64` não é solicitado, pois não tem uso no gerador. `itemMimeBase64` só se torna obrigatório após prova do codec itemAttachment; até lá item/reference seguem unresolved e bloqueiam conclusão/checkpoint.

Para recriar o manifesto local com os mesmos exports verificados:

```powershell
node src/prepare-tenant-manifest.mjs
```

Esse comando atualiza somente o manifesto local de bindings; não importa nem altera fluxos na nuvem.

Cada chamada de conector tem um mapeamento de invocação explícito em `actionValues`. Uma invocação sem URI, caminho, nome ou conteúdo mapeado interrompe a geração; o código não reaproveita a URI de amostra do export nem um caminho genérico. Os valores de autenticação ficam nas conexões da plataforma e não no manifesto.

O seletor documentado de arquivo usa `fileAttachment.contentBytes`, que o Microsoft Graph descreve como conteúdo codificado em base64 ([documentação oficial](https://learn.microsoft.com/en-us/graph/api/resources/fileattachment?view=graph-rest-1.0)). A expressão faz round-trip por `base64ToBinary` e `base64`; as funções de codificação/decodificação estão descritas na [referência oficial de expressões](https://learn.microsoft.com/en-us/azure/logic-apps/expression-functions-reference). Essa documentação não prova a forma do corpo retornado pelo conector no tenant, portanto o teste runtime de anexo e a comparação de bytes continuam necessários. O endpoint Graph de `itemAttachment/$value` retorna MIME bruto ([documentação oficial](https://learn.microsoft.com/en-us/graph/api/attachment-get?view=graph-rest-1.0)), mas isso não define como o conector HTTP expõe esse MIME. Se `itemAttachmentMime` for `UNRESOLVED`, `itemMimeBase64` é opcional e a geração não depende de uma amostra inexistente; o tipo não suportado incrementa `UnresolvedCount` e bloqueia avanço/checkpoint. Se uma amostra real de item attachment surgir, calibre e teste o codec, atualize o manifesto e reimplante antes de contar a classe como coberta. Não trate o seletor sintético dos testes como prova do envelope do tenant.

## Proteções estruturais incluídas

- O histórico captura e persiste `DataCorteUtc` antes da primeira consulta Graph, guarda o cursor opaco por página e não filtra o mailbox por pasta, data ou `hasAttachments`.
- A janela contínua persiste limites fixos antes da consulta, processa `RECEIVED` e `SENT`, e só avança o checkpoint após uma página sem erro, `Pending` ou item não resolvido. O sweep tem cursor e estado independentes.
- Como a recorrência pode iniciar após importação, o contínuo exige estado persistido com `HistoryStarted`, `HistoryComplete`, `DataCorteUtc`, cursor histórico vazio e contadores de erro/Pending/unresolved/exception zero antes de validar ou inicializar o journal. Se a condição falhar, a ação `Continuous_History_Not_Ready_Fail_Closed` faz a execução falhar; o `runAfter` impede a validação/bootstrap do journal e qualquer sweep.
- Ordem operacional de importação: importe e execute o histórico até `HistoryComplete=true`, cursor vazio e contadores zerados; só depois importe o contínuo recorrente. O gate fail-closed protege uma importação acidentalmente antecipada, mas não é um lock entre os dois fluxos.
- O fim de uma página `RECEIVED` só muda para `SENT`, grava o cursor inicial SENT com os mesmos limites e mantém o checkpoint; só o fim limpo da fase `SENT` grava `DONE`, `COMPLETE` e o novo checkpoint. Erro, pendência, item não resolvido ou bloqueio do journal preserva fase, cursor e checkpoint.
- O journal usa índice e páginas versionados de até 100 registros; valida ponteiro, índice e páginas declaradas antes de gravar. Um `Pending` é retomado no page original, usando o mesmo nome reservado; arquivo de destino só é criado após sentinel 404 exato e nunca é sobrescrito.
- `Complete` exige readback e igualdade de base64 canônica, com comprimentos iguais e comparação case-sensitive. Erros, conflito de estado e classe de anexo sem suporte bloqueiam o avanço do cursor.
- A inicialização respeita o limite do Power Automate de uma variável por ação: estado escalar agrupado em `FlowState` e arrays mutáveis inicializados individualmente. Atualizações do objeto passam por `Compose` antes de `SetVariable`, sem atribuição que leia a própria variável de destino. IDs e metadados do item atual são lidos diretamente de `items()` para reduzir ações e evitar estado escalar por anexo.
- Mensagens do Outlook nunca são alteradas, movidas, marcadas como lidas ou removidas.

## Verificação e limites

No release `0840`, os envelopes F1 tiveram métricas estáticas aceitas pelo F2: histórico 487 ações/profundidade 8; contínuo 491 ações/profundidade 8; zero `Terminate` dentro de loops. A suíte F1 registrada no freeze passou 18/18. Há também PoC OneDrive com fixture de 75 bytes e sentinel 404, mas isso não prova importação/execução do workflow, paginação completa em mailbox real, limites de tamanho, conteúdo de anexos reais ou recuperação cloud. A cópia de um anexo real ainda não está demonstrada.

`validateWdl` verifica estrutura, limite de ações/contêineres, inicialização de variáveis, referências `runAfter` entre irmãos, serialização de `Foreach` e ausência de `Terminate` dentro de loops. Não substitui o validador oficial de importação nem uma execução real dos fluxos.
