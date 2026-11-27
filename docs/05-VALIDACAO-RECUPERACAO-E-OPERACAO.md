# 05 — Validação, recuperação e operação

> **SUPERADO em 27/11/2026:** este documento descreve o desenho de 487 ações, abandonado. Estado atual: ver docs/11-STATUS-DA-EXECUCAO.md e flow-artifacts/simple/README.md. Documento principal: [15-DOCUMENTACAO-COMPLETA.md](15-DOCUMENTACAO-COMPLETA.md).

## O que conta como evidência

Os documentos e o verificador do fluxo não provam que a automação funciona. Para declarar uma etapa operacional, reunir evidência do designer, da execução real, das respostas do conector e do OneDrive, sem capturar conteúdo privado:

- URL, nome e ID do fluxo; ambiente/owner conforme interface; estado ligado/desligado.
- Configuração visível do gatilho, concorrência e conexões (ocultar dados sensíveis).
- ID de execução, horário UTC, ação, status, páginas processadas e valores de estado antes/depois sem expor IDs completos em relatório compartilhado.
- Metadados do arquivo no OneDrive: caminho, nome destino, tamanho, data e resultado; sem abrir/anexar conteúdo privado.
- Estado readback do registro (`Pending`/`Complete`), cursor e checkpoint.
- Resultado do verificador de fluxo é evidência de consistência de configuração, não prova de execução ou cópia fiel.

Classificar cada afirmação no relatório como uma das quatro: **documentado por Microsoft**, **proposta estática**, **observado na UI/tenant**, **executado e verificado**.

## Gates de validação antes de ingestão em massa

| Gate | Evidência necessária | Se falhar |
|---|---|---|
| Identidade e ambiente | UI mostra conta esperada, ambiente selecionado e permissões de criação | Parar antes de criar/alterar fluxo |
| Office 365 Outlook | Conexão válida e GET controlado `/me/messages` retorna 200 na conta esperada | Registrar 401/403/erro e parar |
| HTTP/Graph | GET inicial e URI absoluto `@odata.nextLink` retornam páginas distintas; cabeçalho ImmutableId reflete no body | Não fazer histórico; não assumir que o URI é aceito |
| Paginação attachments | Uma mensagem controlada retorna objetos e eventual nextLink; cada página é concluída | Marcar capacidade incompleta; não avançar cursor |
| Graph GET attachment + conversão + readback | JSON contém `contentBytes`; Create File recebe bytes; Get file content using path devolve envelope binário conhecido; canonical base64 de origem e destino passa comparação exata case-sensitive (incluindo sentinel de mesmo comprimento que difere só em maiúscula/minúscula) | Não marcar Complete nem avançar cursor/checkpoint; registrar `UNRESOLVED` e parar no PoC |
| `/$value` itemAttachment | Resposta HTTP e bytes comprovados como saída MIME apropriada e criação teste legível | Manter itemAttachment não resolvido |
| OneDrive business | Conexão da conta de trabalho/escola, caminho existente e ação cria/readback metadados | Não assumir OneDrive pessoal ou pasta existente |
| Registro | Índice raiz versionado, páginas referenciadas, contagens e geração conferidos; simular falta de página comprometida e página órfã `expected+1` | Bloquear em falta/corrupção; reconciliar órfã antes de criar; nunca iniciar registro vazio |
| Status 404 | Falha controlada de arquivo ausente mostra 404 distinguível de 401/403 | Não implementar lógica de ausência por Run After genérico |
| Limites e licença | Recorrência permitida, ações disponíveis, capacidade de chamadas/armazenamento | Ajustar frequência/lotes e documentar limite |

O OneDrive for Business connector requer conta Microsoft business/school para conexão. A extensão real da conta `@exemplo.com.br` e do destino pretendido é desconhecida até verificação ao vivo; não presumir que conta institucional tenha OneDrive empresarial ou que “Meus arquivos” esteja no drive correspondente. Fonte: [OneDrive for Business connector](https://learn.microsoft.com/en-us/connectors/onedriveforbusiness/).

## Matriz mínima de testes autorizados

Usar mensagens e anexos existentes cuja utilização foi autorizada ou mensagens de teste que não enviem dados privados a terceiros.

| Caso | Preparação | Resultado esperado | Prova |
|---|---|---|---|
| Anexo simples | Uma mensagem com arquivo binário pequeno e conhecido | `fileAttachment` lido; readback do destino compara byte a byte com a origem pelo base64 canônico | `BYTE_COMPARE_EXACT=true`, `byteVerification=VERIFIED`, Complete após readback |
| Múltiplos anexos | Uma mensagem com 2+ anexos | Cada attachment ID tem registro independente | Contagem de anexos = registros processados |
| Nome repetido | Dois e-mails com mesmo nome original, bytes diferentes | GUIDs de destino diferentes; nenhum overwrite | Dois caminhos/metadados e duas chaves |
| Caracteres inválidos | Anexo com nome contendo `: / \ ? * " < > |` ou espaços nas pontas | Saída segura e nome original preservado no registro | Comparar `originalName` e `targetName` |
| Anexo inline-only | Mensagem que tenha somente imagem inline | Mensagem não é perdida pelo filtro `hasAttachments`; `isInline` detectado | Graph body/coleção de anexo e contador inline |
| Paginação de mensagens | Caixa de teste com mais mensagens que `$top` | Próxima página vem da URL integral do nextLink | Contagem / IDs de duas páginas |
| Paginação de anexos | Mensagem de teste com coleção longa, quando possível | Todas as páginas do attachment collection processadas | nextLink e contadores |
| Uso consistente de ImmutableId | Fazer apenas GETs Graph autorizados e somente leitura: listar uma mensagem com o header ImmutableId, usar o mesmo ID retornado na listagem de attachments e no GET do attachment | Um ID imutável é propagado sem troca entre as três rotas; nenhuma mensagem é movida ou alterada | Request/response redigidos e IDs correlacionados no estado interno; sem mutação do mailbox |
| Repetição | Reexecutar mesma janela/lote | Destino não duplica nem sobrescreve; Complete é reconhecido | Mesmo par de IDs aponta mesmo target |
| Crash antes de criar | Parar em Pending antes de Create File | Retomada usa GUID persistido e cria uma saída | Estado antes/depois |
| Crash depois de criar | Parar após criação e antes de Complete | Retomada relê bytes do mesmo destino e faz comparação canônica exata; não substitui | Comparação true e estado Complete readback; size sozinho nunca satisfaz |
| Sentinel de comparação | Duas strings base64 do mesmo tamanho que diferem só por letra maiúscula/minúscula | Condição com `length` igual e `contains` case-sensitive retorna false | Resultado observado no designer/runtime, sem usar operador de igualdade case-insensitive |
| Registro corrupto | Cópia de teste JSON inválida | Fluxo falha fechado, não continua como novo | Erro de parse e original preservado |
| Erro autorização | Simular/observar falha 401/403 via conexão de teste | Não vira caminho de arquivo inexistente e checkpoint não avança | Status real no run history |
| 429 / throttling | Carga controlada com baixo volume ou evidência observada | Retry/espera e estado ficam retomáveis | Run history, sem watermark avançado |
| Item attachment | Mensagem anexada como .eml/contacto/evento de teste | Exportação somente após PoC; se não, pendência explícita | Tipo Graph + resultado MIME |
| Reference attachment | Link OneDrive/SharePoint anexado | Não fingir que conteúdo foi copiado; registrar pendência | `referenceAttachment`, código 405 em `$value` quando testado |
| Janelas e cutover | Mensagem chega entre T0 e ativação do fluxo contínuo | Primeira janela após ativação a captura por sobreposição | Checkpoint, upper e execução |
| Sweep retomável | Interromper em página intermediária | Retoma cursor completo e só conclui ao fim | cursor persistido e próximo readback |

Se não for viável criar uma fixture específica, indicar `NOT_TESTED`; não simular números/IDs em relatório operacional.

## Regras para `Run after` e scopes

- Envolver conjunto principal em `Scope TRY`; `Scope CATCH` roda se TRY falhar ou expirar e não deve ocultar falha.
- `Scope FINALLY` roda após qualquer estado para registrar contadores/estado. Quando FINALLY não puder ocorrer por limite da execução, o estado continua indicando `RUNNING` e a retomada reconcilia.
- Para verificar um caminho: separar ação Get Metadata, configurar ramo de resultado e inspecionar código de status disponível. Capturar especificamente 404. Outros status viram falha. Se a interface não expõe status de modo confiável, não implementar o check pelo catch amplo.
- Política de retry da ação pode repetir chamadas e contar novamente em consumo de ações; em Create File, verificar registro/destino antes de tentar novamente após resposta ambígua. Medir tamanho do arquivo e payload total com overhead JSON/base64; limite genérico Power Automate não garante limite da ação Create File.
- Apenas a condição explícita “todas as páginas terminadas, zero erros pendentes, nenhum registro Pending sem reconciliação” autoriza avançar checkpoint.
- Usar concorrência 1 nos loops que escrevem a variável `NextLink`, arquivo de controle/registro ou destino. Paginação de vários anexos em paralelo exige state separado e está fora da primeira versão.

## Recuperação operacional

1. **Execução interrompida:** ler auditoria, estado e cursor; não iniciar a partir do início sem entender o último `Pending` e link.
2. **Falha de conexão:** consertar conexão pela interface; confirmar identidade/ambiente; reler status do registro e arquivo; repetir mesma janela/cursor.
3. **401/403 ou política DLP:** pausar contínuo, preservar checkpoint e estado, solicitar correção de acesso ao administrador da organização; não buscar outra conexão/tenant para contornar.
4. **429 ou serviço indisponível:** preservar limites e nextLink, respeitar retry/backoff, reduzir ritmo e monitorar quota. Não avançar checkpoint só porque a chamada finalizou com erro capturado.
5. **Arquivo destino existe em Pending:** conferir caminho/metadados e reler conteúdo. Calcular base64 canônico da origem e do destino pelo envelope binário comprovado no PoC; usar a condição case-sensitive com mesmo comprimento descrita em 02. Se formato não foi comprovado, ocorrer erro, ou resultado for falso, manter `Pending`/`UNRESOLVED` ou `MISMATCH`, não sobrescrever, não marcar Complete e não avançar cursor/checkpoint. Tamanho sozinho nunca é suficiente.
6. **JSON de controle inválido:** desativar fluxo, fazer cópia do arquivo danificado e de cópias versionadas, interromper. Reconstituir por evidência do histórico de execução/OneDrive e readback; após reparar, executar lote de verificação antes de reativar.
7. **Sweep atrasado:** informar cursor atual, páginas/hora observadas e estimativa baseada em medição real. Não apagar cursor nem iniciar outro sweep em paralelo.
8. **Histórico precisa ser repetido:** desativar o contínuo e esperar terminal; preservar `DataCorteUtc` original; repetir usando chaves registradas; só considerar reset de checkpoint após relatório e razão documentada.

## Operação recorrente e relatório

Relatório por execução deve conter: flow/run ID, horários UTC, checkpoint antes/depois, janela `[start,end)`, estado de cada nextLink (presente/ausente, sem expor URLs inteiras no relatório), estado do sweep, páginas e mensagens, anexos por tipo, salvos, ignorados por chave, `Pending`, falhas por status, últimas conclusões completas e versão do registro. Não incluir IDs completos em relatório compartilhado, body, assunto, remetente, tokens nem bytes.

Critério do contínuo saudável: execução dentro da frequência efetiva, checkpoint avançando somente em janelas sem falhas, reconciliação integral terminando no alvo mensurado, nenhum `Pending` envelhecido sem análise, e nenhum erro de conexão repetido. A plataforma documenta que flows com erros contínuos ou throttling podem ser desligados após 14 dias; monitorar as notificações administrativas. Fonte: [Power Automate limits and config](https://learn.microsoft.com/en-us/power-automate/limits-and-config).


