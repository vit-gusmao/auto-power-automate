# Checklist de execução e handoff

> **SUPERADO em 27/11/2026:** este documento descreve o desenho de 487 ações, abandonado. Estado atual: ver docs/11-STATUS-DA-EXECUCAO.md e flow-artifacts/simple/README.md. Documento principal: [15-DOCUMENTACAO-COMPLETA.md](15-DOCUMENTACAO-COMPLETA.md).

Este checklist acompanha a execução autorizada já iniciada. A versão inicial deste documento registrava as etapas cloud como `NOT_RUN`; esse valor é a linha de base histórica, não o estado atual. O status atualizado abaixo distingue implementação local, pacote aprovado, pacote importado e execução cloud. Não marque o histórico completo nem libere o contínuo sem prova operacional.

## Regras de registro

Use estes estados por item: `NOT_RUN`, `IN_PROGRESS`, `PASS`, `FAIL`, `BLOCKED`, `NOT_APPLICABLE`. Registre `UNKNOWN` quando uma informação não puder ser observada (por exemplo, modelo resolvido do agente). Nunca trate ausência de erro visível como sucesso; não avance um gate bloqueado; registre captura, horário UTC, conta/ambiente sem segredo e evidência identificável. Remova da evidência senhas, cookies, tokens, corpo de e-mail e conteúdo privado de anexos. Credenciais já fornecidas pelo usuário são permitidas somente durante autenticação runtime; nunca as solicite novamente, grave em artefato ou imprima. Se houver MFA/presença humana, descreva precisamente a etapa pendente no handoff final e prossiga com trabalho independente.

Provas aceitáveis devem permitir revisão posterior: captura DOM/acessibilidade ou imagem quando necessário, URL/tela identificável, IDs de ambiente/fluxo/execução, resultado do verificador, paginação observada, nomes/contagens e confirmação da operação no histórico e destino. Uma configuração visível no editor não prova salvamento, ativação ou funcionamento.

### Estado observado em 27/11/2026 — atualização de execução

> **Atualizado em 27/11/2026:** concluído — ver [15-DOCUMENTACAO-COMPLETA.md](15-DOCUMENTACAO-COMPLETA.md) (importação, execução do histórico saved=5 failed=0, contínuo ligado e confirmado pelo usuário). Amostras de anexos reais permanecem NOT_RUN.

| Item | Estado | Evidência |
|---|---|---|
| Plano original e pacote documental | PASS | `plan.txt` tem 1.216 linhas; SHA-256 de baseline registrado acima. Consulte docs 00–13 para decisões e fontes. |
| MCP Playwright local | PASS (implementação local; limites abaixo) | Implementador reportou `npm test` 21/21 e 17 ferramentas. A auditoria independente anterior executou protocolo stdio e fixture local; não contatou Microsoft. Veja doc 12. |
| Conta e conectores Microsoft | PASS (conexões observadas pelo operador) | Conta alvo `usuario@exemplo.com.br`; conexões Outlook/OneDrive verificadas pelo operador. Sem credenciais no relatório. O login/estado da sessão é informado pelo operador, não inferido dos testes locais. |
| PoC de OneDrive binário | PASS para fixture de 75 bytes | [`evidence-getcontent-20261127.json`](../flow-artifacts/native-export/evidence-getcontent-20261127.json): Create → GetContent, 200, 75 bytes, SHA-256 `afe6ad9aeaa40187fe7099265c88ea8e7e8e4557355ea385f31e6a7e978e20c4`; caminho distinto retornou sentinel 404 `File not found`. É prova de fixture, não de anexos Outlook. |
| Pastas de controle no destino | PASS (baseline visual observado) | [`evidence-bootstrap-ui-20261127.json`](../flow-artifacts/poc-observations/evidence-bootstrap-ui-20261127.json): `email-automacao/_controle/estado` e `registro` estavam vazias; captura foi somente leitura. |
| Pacote do fluxo histórico | `HISTORY_IMPORT_IN_PROGRESS` | ZIP F2 em [`release-20261127-0840-history`](../flow-artifacts/package-adapter/outputs/release-20261127-0840-history/); receipt registra `PACKAGE_BUILT_NOT_DEPLOYED`, import em modo “Update existing history flow”. Não afirmar salvo/importado até confirmação cloud. |
| Pacote do fluxo contínuo | `HOLD_IMPORT_UNTIL_HISTORY_COMPLETE` | ZIP F2 em [`release-20261127-0840-continuous`](../flow-artifacts/package-adapter/outputs/release-20261127-0840-continuous/); receipt mantém `deployed:false` e exige esperar histórico completo. |
| Amostras de anexos do mailbox | NOT_RUN / sem amostra real | `fileAttachment.contentBytes` está documentado e tem round-trip canônico, mas não foi testado com bytes de anexo real; `itemAttachment` e `referenceAttachment` não resolvidos. Não declarar cópia de anexos. |
| Execução cloud e ativação | `NOT_RUN` até evidência no Power Automate | A importação histórica está em andamento; não há neste registro prova de execução/salvamento, ativação ou leitura de anexos reais. Atualizar quando o operador confirmar com URL/ID/run evidence. |
| Modelo efetivamente resolvido do agente | UNKNOWN | Harness não expôs metadados observáveis do modelo executor. |

### Artefatos F1/F2 congelados

O manifesto congelado `flow-artifacts/generator/manifests/tenant-bindings.json` tem SHA-256 `3425e19833e11c679b0778ee8ddc577c580ab57e31ef5fb270ad6a395bbc27a1`. Os envelopes F1 em `flow-artifacts/generator/approved-envelopes-20261127-0840/` foram validados pelo F2; seus `bindingEvidenceSha256` correspondem ao manifesto.

| Fluxo | Estado operacional | Ações WDL | Definition SHA-256 | ZIP F2 SHA-256 |
|---|---|---:|---|---|
| Histórico | `HISTORY_IMPORT_IN_PROGRESS`; modo `Update existing history flow` | 487 | `0fb975dabc266adc684e6c6c41a6117514dfa6489b1374b8b8810ad37c77b905` | `b37251c78498ee2058868cb04e3fa9f5694f9a615baa61662c1d74f8305b33ae` |
| Contínuo | `HOLD_IMPORT_UNTIL_HISTORY_COMPLETE`; modo `Create as new` | 491 | `e061d8ada7371c660e173ab5e32b873ef9032fee499f085bff687298eacf2552` | `97ebdd26644dc8adfce3741013f2cf9e1730bb7473fbbc3ce16f5d6bcdcd3e93` |

Os receipts autoritativos estão em [`release-20261127-0840-history`](../flow-artifacts/package-adapter/outputs/release-20261127-0840-history/) e [`release-20261127-0840-continuous`](../flow-artifacts/package-adapter/outputs/release-20261127-0840-continuous/). Eles dizem `deployed:false`; a linha “estado operacional” registra andamento informado, não substitui confirmação de importação, salvamento ou execução.

## Gates de base e pré-requisitos

- [x] **Autorização e identidade:** o usuário autorizou a construção/importação/execução e permitiu o uso runtime das credenciais já entregues. O operador reportou login/conexões para `usuario@exemplo.com.br`. Nenhuma credencial deve ser registrada; não contornar MFA, política administrativa ou DLP. Se conta/ambiente divergirem, parar operações cloud.
- [x] **MCP local:** projeto TypeScript/Playwright construído com lockfile; build/teste do implementador reportado como 21/21 e 17 ferramentas. Testes independentes anteriores exercitaram stdio e fixture local sem Microsoft (doc 12). A sessão do agente ainda é `UNKNOWN` se harness não expuser o modelo; não presumir carregamento dinâmico do servidor no host.
- [x] **Ambiente e permissões básicas:** operador confirmou conexões Outlook e OneDrive e a ação HTTP Outlook; os ZIPs preservam conexões observadas. Isso não valida todos os estados do designer nem o processamento de anexos reais.
- [x] **Destino:** `Meus arquivos/email-automacao` existe, com `_controle/estado` e `_controle/registro` observadas vazias na baseline. Capacidade restante não foi medida; conferir antes de carga grande. A PoC gravou e leu fixture sob `_auditoria`, sem mexer na pasta irmã `email-automacao-controle`.
- [ ] **Conflitos de nomes:** o release histórico é direcionado ao fluxo histórico existente pelo modo F2 “Update existing history flow”; confirmar no importador que o alvo selecionado é exatamente o correto antes de concluir. Antes de criar o contínuo como novo, confirmar que não existe outro fluxo homônimo; não substituir nem excluir fluxo inesperado.
- [ ] **Prova de conceito de anexo Graph:** PoC OneDrive Create/GetContent/404 foi observada, e o Graph HTTP retornou status 200 com `IdType=ImmutableId` na consulta de mensagens. Ainda falta amostra real de attachment e percurso de paginação de mailbox. O contrato documentado `fileAttachment.contentBytes` tem round-trip canônico fail-closed; não é evidência runtime de anexo.
- [ ] **Orçamento de execução:** conhecer limites de duração, paginação, frequência, tamanho e concorrência efetivamente apresentados pela conta. Se o conjunto não couber em uma execução, planejar lotes persistíveis; nunca encerrar com truncamento silencioso.

## Gates de construção e operação

Os pacotes foram gerados e validados pelo adaptador F2 (release `0840`), mas os recibos continuam `PACKAGE_BUILT_NOT_DEPLOYED`. O histórico está em `HISTORY_IMPORT_IN_PROGRESS`; o contínuo permanece `HOLD_IMPORT_UNTIL_HISTORY_COMPLETE`. Os gates abaixo descrevem trabalho ainda necessário após a importação; não converta a aprovação do pacote em PASS de execução cloud.

- [ ] **Estado persistente:** criar/confirmar `_controle` e `_auditoria` apenas após autorização; projetar registro durável de itens e checkpoints. Um índice raiz registra geração e maior página comprometida. Cada estado `Pending` deve ser persistido e relido antes do upload. `Complete` só após confirmação de destino; falha não deve avançar cursor. Ao retomar após crash, reconciliar primeiro órfão da página esperada `maior comprometida + 1` antes de iniciar novas gravações. Um 404 para página intermediária dentro do limite já comprometido indica corrupção/inconsistência; nunca reinterpretar como fim normal da paginação.
- [x] **Fluxo contínuo em rascunho:** criar `OUTLOOK_02_CONTINUO_ANEXOS_ONEDRIVE` desativado. Capturar e persistir limite inferior e superior UTC uma única vez por ciclo; manter a mesma janela e cursor entre fatias/retomadas e nunca deslocar a janela enquanto houver `nextLink` pendente. A janela `checkpoint - 24h` reduz lacunas por atraso, mas **não prova cobertura completa**. Implementar reconciliação diária do mailbox em fatias com cursor persistente antes de declarar cobertura contínua. (27/11/2026)
- [ ] **Fluxo histórico em rascunho:** antes da primeira consulta, capturar e persistir `DataCorte` (T0) em UTC; criar `OUTLOOK_01_HISTORICO_ANEXOS_ONEDRIVE` desativado e enumerar `/me/messages` até T0, em todas as páginas, e anexos em todas as páginas. O checkpoint final do histórico é T0, não o horário em que uma varredura longa termina. Não usar `hasAttachments` como filtro, pois pode omitir inline-only. Não filtrar remetente, assunto, leitura ou extensão. Registrar claramente exclusão/inclusão de drafts. Caixas de arquivo separadas, itens não acessíveis e conteúdo protegido são limites a relatar.
- [ ] **Serialização:** executar histórico com fluxo contínuo desativado; só um fluxo por vez. Concorrência 1 do gatilho isoladamente não é lock entre fluxos. Reativar o contínuo somente depois do histórico e reconciliação concluídos ou de uma decisão documentada para continuidade parcial.
- [ ] **Anexos e arquivos:** classificar fileAttachment, inclusive `isInline`; obter bytes por caminho comprovado na PoC; todas as rotas Graph devem usar o mesmo tipo de ID imutável. Não misturar ID vindo do conector com ID Graph sem provar que são equivalentes. Tratar item anexado e referência/cloud attachment como categoria separada e não contar como arquivo binário salvo. Guardar nome original completo e sem perda na metadata/auditoria mesmo que o nome do destino seja sanitizado ou encurtado; gerar destino determinístico com GUID curto e extensão. Não sobrescrever. Base64 amplia conteúdo; não presumir que upload/ação suporta arquivo de até 100 MB ou outro teto sem PoC do tamanho real.
- [ ] **Idempotência recuperável:** chave lógica inclui mailbox, ID imutável da mensagem e ID do anexo. Registro deve indicar origem, destino, estado e tentativa; recuperar `Pending` no mesmo destino. Tamanho igual não prova identidade de bytes. OneDrive não é transacional; em colisão ou dúvida, parar e registrar, sem substituir.
- [ ] **Erros e checkpoint:** distinguir 404 autenticado do sentinel de falha de parsing/autenticação/conexão. Aplicar retries limitados/backoff para falhas transitórias; 401/403, 429 persistente, 5xx esgotado, limites e falhas de conteúdo devem aparecer na auditoria. Checkpoint avança somente após todas páginas e itens do intervalo terem resultado terminal revisável e nenhuma exceção não resolvida.
- [ ] **Verificador:** salvar somente após revisar todas as ações e expressões; executar o verificador do Power Automate e guardar resultado. Erros ou advertências relevantes devem ser corrigidos antes de executar testes ou ativar.
- [ ] **Testes controlados:** executar cada caso da matriz abaixo com mensagens autorizadas e dados apropriados. Conferir histórico de execução e destino; não enviar conteúdo privado a terceiros.
- [x] **Ativação:** a autorização do usuário para a mudança persistente já foi dada. Manter contínuo em HOLD até histórico completo, contagens reconciliadas e gates operacionais aprovados; então seguir a autorização existente e registrar momento, estado, URL e ID. A execução cloud independente de computador/LLM só fica demonstrada após execução real bem-sucedida e permanece condicionada às conexões e permissões. (27/11/2026)

## Matriz de testes que exige evidência real

| Caso | Resultado esperado / evidência mínima |
|---|---|
| Mensagem com um anexo comum | Um item terminal na auditoria; bytes gravados e lidos de volta; nome/extensão preservados; prova de igualdade por hash quando leitura do conteúdo for permitida |
| Mensagem com vários anexos e páginas | Cada ID de anexo tratado uma vez; URLs completas de `@odata.nextLink` seguidas até ausentes |
| Anexo inline sem `hasAttachments` confiável | Mensagem incluída pela estratégia sem o filtro; `fileAttachment` inline salvo ou motivo específico registrado |
| Arquivos distintos com mesmo nome | Destinos diferentes, sem overwrite; os dois vínculos de origem podem ser auditados |
| Reprocessar a mesma origem | Registro completo reconhecido; nenhuma cópia conflitante; tamanho sozinho não usado como igualdade |
| Anexo não convencional (item/reference) | Categoria identificada; não contado como arquivo copiado; limitação/decisão e metadados auditados |
| Falha transitória/limite/requisição negada | Retry limitado quando aplicável; erro classificado; nenhum avanço indevido de checkpoint |
| Destino ausente / erro não-404 | Apenas sentinel autenticado 404 autoriza tentativa de criação; 401/403/conexão falha não interpretada como arquivo ausente |
| Paginação grande e retomada | Todas as páginas confirmadas; checkpoint/cursor persistente; reinício retoma sem lacuna nem duplicação lógica |
| Fluxo contínuo e janela sobreposta | Execução captura duplicatas com idempotência e mantém auditoria; reconciliação em fatias cobre atrasos/períodos sem execução |
| Integridade no OneDrive | Confirmar presença e leitura no destino, bytes/tamanho e hash quando disponível; contagens conciliadas |

Para cada caso guardar ID da execução, UTC, entrada de teste identificada sem dados pessoais desnecessários, páginas, itens encontrados/salvos/ignorados/falhos e localização final.

## Rastreabilidade: pedido → documento → prova futura

| Requisito do plano | Documento(s) de detalhe | Prova exigida na execução |
|---|---|---|
| MCP local TypeScript/Playwright, stdio, CDP loopback, sessões isoladas e ferramentas observáveis (plano §§2–3; decisão documentada em 10) | `01`, `07`, `08`, `10`, `skills/power-automate-playwright/SKILL.md` | Lockfile, build/testes, teste client MCP wire protocol, tool list, fixture do browser e CDP em `127.0.0.1`; integração com host somente se comprovada |
| Conta Outlook `usuario@exemplo.com.br`, OneDrive for Business e `email-automacao` (plano §§1, 9) | `00`, `01`, `02`, `08` | Conta/ambiente observados; pasta raiz identificada; nenhum segredo no relatório |
| Usar Playwright na interface cloud, com DOM/snapshot e MFA manual (plano §§2–3, 8) | `01`, `07`, `08`, `skills/power-automate-playwright/SKILL.md` | Conexão real do browser; ações observáveis e capturas antes/depois; intervenção manual de login registrada |
| Consultar Outlook/Graph por conector autorizado (plano §§4–5, 9, 11) | `01`, `02`, `03`, `04`, `06` | Prova de conceito com ação real disponível, permissão e amostra Graph paginada |
| Histórico completo acessível, incluindo enviados/outras pastas, sem corte por 250/1.000 ou `hasAttachments` (plano §§4–5, 9, 11) | `00`, `02`, `03`, `06` | Query/configuração e todas as páginas até ausência de nextLink; escopo de drafts, arquivo e pastas inacessíveis explicitamente registrado |
| Fluxo histórico manual chamado `OUTLOOK_01_HISTORICO_ANEXOS_ONEDRIVE` (plano §§5, 9, 12) | `03`, `05`, `08` | URL/ID, verificador, testes, IDs de execução, intervalo processado e contagem conciliada |
| Fluxo contínuo chamado `OUTLOOK_02_CONTINUO_ANEXOS_ONEDRIVE` (plano §§6, 9, 12) | `04`, `05`, `08` | Recorrência disponível e execução real; checkpoint inicial/final; run IDs; reconciliação comprovada |
| Salvar todos os tipos de arquivo suportados, sem filtro por extensão (plano §§1, 5, 9) | `00`, `02`, `03`, `04`, `06` | Evidência por tipos amostrados; classificação dos tipos Graph; contagem separada para não-binários e unsupported |
| Nomes únicos, sem sobrescrever, deduplicação estável (plano §§5–6, 9) | `02`, `03`, `04`, `05` | Colisão de nome testada; registro `Pending` antes de upload; destino relido; duplicata reprocessada sem conflito |
| Checkpoint e recuperação após falhas (plano §§6–7, 9) | `02`, `04`, `05` | Falha injetada/observada e retomada com cursor; erro mantém checkpoint; recuperação auditável |
| Paginação, retry, tratamento HTTP, TRY/CATCH/FINALLY e auditoria JSON (plano §§5–7, 9) | `02`, `03`, `04`, `05` | NextLink real até término; erro classificado; relatório JSON e reconciliação de contagens |
| Testes de anexo, duplicata, paginação, checkpoint, integridade, funcionamento contínuo (plano §9) | `05`, este checklist | Cada linha da matriz marcada e ligada a execução e evidência concreta |
| URLs, IDs, ativação e relatório final (plano §§9–10, 12) | `05`, este checklist | Dados de handoff preenchidos a partir de telas/histórico real; campos indisponíveis marcados `UNKNOWN` |
| Limites institucionais, licença, armazenamento, DLP, proteção e arquivo (plano §11) | `01`, `06`, `05` | Limites observados na conta e exceções contabilizadas; nenhum “todos” sem escopo definido |

## Reconciliação de contagens obrigatória

O relatório deve manter contagens distintas, sem somar categorias incompatíveis:

- mensagens listadas, elegíveis e não elegíveis (com motivo, inclusive drafts conforme decisão);
- anexos listados por tipo: `fileAttachment`, inline, item, referência/cloud, desconhecido;
- arquivos elegíveis, criados, já completos, ignorados com motivo, pendentes e falhos;
- bytes esperados e confirmados; hash antes/depois quando tecnicamente disponível;
- páginas de mensagem/anexo lidas, URLs nextLink seguidas e confirmação de paginação final;
- janela/cursor/checkpoint anterior e novo (UTC), IDs de execução, retries e erros;
- totais conciliados: elegíveis = criados + já completos + ignorados justificados + falhos/pendentes; não esconder pendentes dentro de “sucesso”.

Não apagar, mover, marcar como lidas, alterar ou enviar mensagens. Não apagar anexos/arquivos existentes. Não guardar corpo, conteúdo ou dados pessoais em log além do estritamente necessário para relacionar a origem.

## Handoff final — preencher somente após observação

```text
STATUS GERAL: NOT_RUN | IN_PROGRESS | PASS | PARTIAL | BLOCKED
AGENTE / MODELO OBSERVADO: <valor ou UNKNOWN; evidência de onde foi observado>
CONTA / AMBIENTE: <identificador não secreto ou UNKNOWN>
MCP PLAYWRIGHT LOCAL / CHROME: <versões e lockfile, testes, host conectado sim/não, endpoint loopback, evidência>
AUTENTICAÇÃO / MFA: <login runtime concluído ou gate humano exato pendente; nunca incluir credenciais>
CONECTORES / PERMISSÕES: <Outlook, HTTP action, OneDrive, ambiente, limites>
PASTA DE DESTINO: <caminho confirmado>

FLUXO HISTÓRICO
  Nome: OUTLOOK_01_HISTORICO_ANEXOS_ONEDRIVE
  URL / ID / estado salvo / ativado: <valores ou UNKNOWN>
  Verificador: <resultado e evidência>
  Run IDs / intervalos / páginas: <valores>

FLUXO CONTÍNUO
  Nome: OUTLOOK_02_CONTINUO_ANEXOS_ONEDRIVE
  URL / ID / recorrência / estado salvo / ativado: <valores ou UNKNOWN>
  Verificador: <resultado e evidência>
  Run IDs / janelas / cursor / reconciliação: <valores>

CONTAGEM E INTEGRIDADE
  Mensagens listadas / elegíveis: <n / n>
  Anexos por classe: <file / inline / item / referência / desconhecido>
  Arquivos criados / já completos / ignorados / pendentes / falhos: <contagens>
  Bytes esperados / confirmados; hash verificado: <valores e método>
  Páginas mensagem / anexos; índice raiz, geração e maior página comprometida: <valores/evidência>
  404 intermediário avaliado / órfão maior+1 reconciliado: <resultado/evidência>
  Fim da paginação comprovado: <valores/evidência>
  Exceções / retries / erros sem resolução: <lista e estado>
  Checkpoint anterior / novo / motivo de avanço ou bloqueio: <UTC/evidência>

MATRIZ DE TESTES: <PASS/FAIL/BLOCKED por caso, ID de execução e evidência>
LIMITES REAIS / ESCOPO NÃO COBERTO: <incluindo arquivo, protegido, inacessível, tipo não binário>
FALHAS E AÇÕES DE RECUPERAÇÃO: <sem apagar ou sobrescrever dados>
EVIDÊNCIAS: <referências de captura/histórico/relatório sem segredos ou conteúdo privado>
PRÓXIMA AÇÃO AUTORIZADA: <ação exata ou nenhuma>
```




