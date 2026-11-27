# Fluxos simplificados de anexos Outlook para OneDrive

**Estado atual: CONCLUÍDO / em produção (27/11/2026).** Os dois fluxos estão ligados no ambiente Default (`Default-00000000-0000-0000-0000-000000000000`, Contoso). O histórico foi executado com sucesso (`saved=5 failed=0`). O primeiro disparo real do contínuo foi **confirmado pelo usuário** em 27/11/2026, com os anexos gravados em `email-automacao` (sem ID de execução registrado). Documentação completa em [`../../docs/15-DOCUMENTACAO-COMPLETA.md`](../../docs/15-DOCUMENTACAO-COMPLETA.md).

**Snapshot de ~07:30 (27/11/2026, horário local UTC-3), mantido como histórico:** pacotes importados e ligados; o histórico executado uma vez; o contínuo ligado, mas ainda sem disparo por e-mail novo com anexo (resolvido depois, ver acima). Trilha em [`../../docs/11-STATUS-DA-EXECUCAO.md`](../../docs/11-STATUS-DA-EXECUCAO.md), seção de 27/11/2026.

## Decisão de arquitetura (27/11/2026)

O desenho anterior, gerado por `flow-artifacts/generator` e empacotado por `flow-artifacts/package-adapter` (fluxo único de cerca de 487 ações), foi abandonado. **SUPERADO em 27/11/2026.** Motivos registrados:

- Importações nativas falharam em tentativas anteriores, entre elas:
  - `deployment-import-attempt-20261127-0900.json`: erro de parse de expressão;
  - `deployment-import-attempt-20261127-0915.json`: `$authentication` e `$connections` não declarados.
- A decisão foi substituir por **dois fluxos pequenos**, construídos clonando um export nativo real (donor) e trocando apenas a definição do fluxo.

Os diretórios `generator/` e `package-adapter/` ficam preservados como histórico e não são o caminho atual.

## Conteúdo desta pasta

| Arquivo | Função | SHA-256 |
|---|---|---|
| `history.zip` | Pacote do fluxo histórico `OUTLOOK_01_HISTORICO_ANEXOS_ONEDRIVE` | `415a6711a30b57a6fdc0df4d638ab4e8419eeef6779785aad5d0416b438d971a` |
| `history-definition.json` | Versão legível da definição do histórico (mesmo conteúdo do `definition.json` dentro do ZIP) | n/a |
| `continuous.zip` | Pacote do fluxo contínuo `OUTLOOK_02_CONTINUO_ANEXOS_ONEDRIVE` | `6b3754e9370af0549af37581538ef2a4adcbbd98cd137e35ff653329e00add77` |
| `continuous-definition.json` | Versão legível da definição do contínuo (mesmo conteúdo do `definition.json` dentro do ZIP) | n/a |
| `donor-extracted/` | Extração do donor usada para comparação | n/a |

O donor é `flow-artifacts/native-export/OUTLOOK_01_HISTORICO_ANEXOS_ONEDRIVE-package_20261127075254.zip`.

## Como os pacotes foram construídos

- **Histórico:** cópia do donor com apenas `Microsoft.Flow/flows/00000000-0000-0000-0000-000000000000/definition.json` substituído. `manifest.json`, `Microsoft.Flow/flows/manifest.json`, `apisMap.json` e `connectionsMap.json` são byte a byte iguais aos do donor (verificado por SHA-256). O `definition.json` interno é idêntico a `history-definition.json` em `actions`, `triggers` e `connectionReferences` (verificado).
- **Contínuo:** o `definition.json` interno é idêntico a `continuous-definition.json` (verificado). Diferente do histórico, o `manifest.json` do pacote contínuo (`displayName` `OUTLOOK_02_CONTINUO_ANEXOS_ONEDRIVE`, 2360 bytes) e a pasta de recurso (`00000000-0000-0000-0000-000000000000`) não são cópias do donor. O procedimento exato dessa alteração não está registrado nas evidências; registrar antes de reutilizar esse processo.
- Os IDs de recurso dentro dos pacotes não são os IDs dos fluxos na nuvem. Na importação em modo Update, o histórico foi mapeado para o fluxo existente `00000000-0000-0000-0000-000000000000`. O contínuo foi criado como novo e recebeu o ID `00000000-0000-0000-0000-000000000000`.

## Fluxo histórico (`history-definition.json`)

- **Gatilho:** `manual` (botão "Manually trigger a flow"). Execução sob demanda.
- **Variáveis:** `NextLink` começa em `https://graph.microsoft.com/v1.0/me/messages?$filter=hasAttachments eq true&$select=id,receivedDateTime,subject&$top=50`; `Saved` e `Failed` começam em 0.
- **Ate_acabar_paginas (Until):** repete até `NextLink` ficar vazio. Limite de 5000 voltas e timeout de P30D.
  - `Get_Page`: GET no `NextLink` via Office 365 Outlook "Send an HTTP request", com `Prefer: IdType="ImmutableId"`.
  - `For_each_message`: para cada mensagem da página.
    - `Get_Attachments`: GET de `/me/messages/{id}/attachments` com `$select=id,name,isInline,contentType,size`.
    - `Filter_Attachments`: descarta anexos `isInline = true` e `#microsoft.graph.referenceAttachment`.
    - `For_each_attachment`: para cada anexo restante:
      - `Compose_SafeName`: troca `\ / : * ? " < > |` por `_`.
      - `Compose_Name`: `yyyyMMdd-HHmmss_<n>_<nome seguro>`, com o horário do `receivedDateTime` (UTC) e `.eml` se for `itemAttachment`.
      - `Get_Content`: GET de `/me/messages/{id}/attachments/{attId}/$value`.
      - `Create_File`: OneDrive for Business "Create file" em `/email-automacao`.
      - Se `Create_File` falhar, `Check_Existing` consulta o caminho. Se o arquivo já existir, nada é contado (pulado). Se não existir, `Failed` aumenta.
      - Se `Get_Content` falhar, `Failed` aumenta.
    - Se o processamento da mensagem falhar, `Failed` aumenta.
  - `Set_NextLink`: recebe `@odata.nextLink` da página, ou vazio.
- **Compose_Resumo:** `saved=<Saved> failed=<Failed>`.

## Fluxo contínuo (`continuous-definition.json`)

- **Gatilho:** "When a new email arrives (V3)" na pasta `Inbox`, com `fetchOnlyWithAttachment = true` e `includeAttachments = false`. Usa `@parameters('$authentication')` e referências de conexão com `source: Embedded`.
- **Ações:** o mesmo caminho de anexos do histórico, sem paginação:
  - `Get_Attachments`, `Filter_Attachments`, `For_each_attachment`;
  - `Compose_Att`, `Compose_SafeName`, `Compose_Name` (com `triggerOutputs()?['body/receivedDateTime']`);
  - `Get_Content`, `Create_File`, `Check_Existing`.
- **Sem contadores** e sem `Compose_Resumo`. Os resultados ficam apenas no histórico de execuções do fluxo.

## Importação (Import Package (Legacy))

Procedimento observado em 27/11/2026:

1. Abrir a página de importação `https://make.powerautomate.com/environments/Default-00000000-0000-0000-0000-000000000000/flows/import` e usar **Import Package (Legacy)**. O seletor de arquivo fica dentro de iframe (make.powerapps.com).
2. Enviar o ZIP (`history.zip` ou `continuous.zip`). A mensagem "Your package was uploaded successfully." confirma o upload.
3. Na linha do fluxo, abrir a configuração (Setup):
   - Para o histórico: **Update** e selecionar o fluxo existente `OUTLOOK_01_HISTORICO_ANEXOS_ONEDRIVE` na lista. Com o dropdown em Update e o Save desabilitado, foi necessário alternar para "Create as new" e voltar para "Update" para que o Save ficasse habilitado.
   - Para o contínuo: **Create as new**.
4. Clicar em **Save** na linha do fluxo.
5. Em cada linha de conexão, selecionar a conexão existente:
   - Office 365 Outlook: `Outlook-Anexos`;
   - OneDrive for Business: `usuario@exemplo.com.br`.
   Salvar cada uma.
6. Clicar em **Import** do assistente. Mensagem de sucesso:
   - histórico: "The flow has been updated successfully.";
   - contínuo: "The flow has been created successfully."
7. Abrir a página de detalhes do fluxo. Conferir o **Flow checker** (0 erros nas duas importações) e ligar o fluxo pelo switch da página de detalhes (Enabled). Não executar o fluxo durante a importação.

## Execução e reexecução do histórico

- Power Automate > **Meus fluxos** > `OUTLOOK_01_HISTORICO_ANEXOS_ONEDRIVE` > **Executar** (Run).
- A reexecução é idempotente **por desenho**: arquivos já existentes são pulados. A segunda execução ainda **não foi observada**.
- Resultado esperado no `Compose_Resumo`: `saved=<n> failed=<n>`. Itens pulados por já existirem não aparecem em nenhum dos dois contadores.

## Evidências

Em `flow-artifacts/poc-observations/`:

| Arquivo | Conteúdo |
|---|---|
| `deployment-import-attempt-20261127-0900.json` | Tentativa de importação com erro de parse de expressão (arquitetura anterior) |
| `deployment-import-attempt-20261127-0915.json` | Tentativa com `$authentication` e `$connections` não declarados (arquitetura anterior) |
| `deployment-import-attempt-20261127-0958-simple-history.json` | Tentativa do pacote simples do histórico, bloqueada |
| `deployment-import-attempt-20261127-1001-simple-history.json` | Importação do histórico em modo Update (sucesso); Flow checker antes de ligar; sem execução nesta etapa |
| `history-run-20261127-1015-simple.json` | Ligação do histórico e execução manual `<RUN_ID>` (Succeeded, `saved=5 failed=0`) e contagem da pasta |
| `continuous-import-20261127-0727-simple.json` | Importação do contínuo (Create as new, sucesso), Flow checker, e cruzamento read-only com o Outlook web |
| `t7-full-2026-11-27T1030.json` | Reconciliação T7: saída bruta do `Get_Page` (Graph, todas as pastas) com as 5 mensagens |
| `t7-iter4-2026-11-27T1050.json` | Reconciliação T7: iterações de `Get_Attachments` (1 `fileAttachment` por mensagem) |
| `t8-pdf-integrity-2026-11-27T1059.json` | Integridade T8: tamanho, cabeçalho `%PDF-1.5`, `%%EOF` e SHA-256 dos 5 arquivos |

Observação: o nome dos arquivos mistura UTC e horário local (`1001` é UTC; o conteúdo de `1001` registra 07:03 local). Usar os horários de dentro de cada arquivo.

### Scripts de validação

Os scripts de operação usados nesta etapa estão versionados em [`../../tools/playwright-scripts/`](../../tools/playwright-scripts/README.md), com README que descreve cada um. As capturas de tela e os textos brutos ficaram no diretório temporário de scratchpad, que é descartável e não foi versionado. Os scripts de contagem read-only do Outlook web (`t6-mail-counts*.js`) não foram copiados para essa pasta.

## Pendências e limites

1. **Resolvido em 27/11/2026 (confirmação do usuário).** O contínuo teve o primeiro disparo real: e-mail de teste com anexo, e todos os anexos foram gravados em `/email-automacao`. O ID da execução não foi registrado, porque a verificação automatizada foi interrompida a pedido do usuário. O contínuo segue ligado: qualquer e-mail novo com anexo na Caixa de Entrada será processado e gravado em `/email-automacao`.
2. **`.eml` para `itemAttachment` não testado.** Não há mensagem com anexo de item (e-mail anexado) na caixa. O nome recebe `.eml`, mas o conteúdo baixado por `/attachments/{id}/$value` não foi verificado para esse tipo.
3. **Escopo do contínuo limitado à Caixa de Entrada.** Mensagens movidas diretamente para outras pastas por regras não são capturadas pelo contínuo. O histórico lê todas as pastas via `/me/messages`.
4. **Colisão de nomes.** O nome usa segundos do `receivedDateTime` e o índice do anexo. Duas mensagens recebidas no mesmo segundo com anexo de mesmo nome geram o mesmo arquivo: a segunda é tratada como já existente e não é gravada, sem contar falha.
5. **Origem das mensagens: resolvida (T7/T8, 27/11/2026).** A saída bruta do `Get_Page` do run `<RUN_ID>` (Graph, todas as pastas) lista 5 IDs de mensagem distintos (sufixos `...WfKsEgAA`, `...WfKsFgAA`, `...WfK7wwAA`, `...WfK7yAAA`, `...WfK70QAA`), com assunto "RE: teste", recebidas entre 01:56:59Z e 01:58:43Z, sem `@odata.nextLink`. Cada iteração de `Get_Attachments` mostrou exatamente 1 `fileAttachment` `arte-da-guerra.pdf` (não inline, `size` 4156184).
   - Outlook web com "Organização das mensagens" = "Agrupar mensagens por conversa". Os dois itens da lista têm assunto "teste"; "tththjyjk" e "Teste" eram linhas de prévia do corpo, não assuntos. O chip "+4" agrega os anexos da conversa. A divergência inicial veio dessa leitura da interface (`continuous-import-20261127-0727-simple.json`, seção `mailbox_cross_check`).
   - Integridade (T8): os 5 arquivos têm 4155860 bytes, cabeçalho `%PDF-1.5`, `%%EOF` e o mesmo SHA-256 `bdff8c16f97641e0a17e9f29cc28d6ad18b8e6c03bcddb2f7a5541c7c45b6544`, porque o mesmo PDF está anexado às 5 respostas (esperado).
   - Evidências: `flow-artifacts/poc-observations/t7-full-2026-11-27T1030.json`, `t7-iter4-2026-11-27T1050.json`, `t8-pdf-integrity-2026-11-27T1059.json`.
6. **Árvore de ações do histórico no designer não capturada.** A leitura foi feita pela definição local. O executor não abriu o editor do fluxo importado. O Flow checker e o run foram observados.
7. **Tamanho do anexo.** O `size` do Graph (4156184) é o tamanho do objeto do anexo, incluindo metadados. O tamanho do conteúdo gravado é 4155860 bytes.
