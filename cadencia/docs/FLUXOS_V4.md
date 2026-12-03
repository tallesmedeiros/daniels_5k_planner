# Cadencia 4 — prescrição, execução e retorno

A versão 4 acrescenta várias sessões por dia, treinos combinados, comparação entre prescrição e execução e comentários por sessão. O planejamento continua aceitando 2–52 semanas e exige pelo menos três sessões de corrida/bicicleta por semana para publicar. Musculação e outras atividades podem ser prescritas, mas não substituem esse mínimo.

## 1. Organizar várias sessões no mesmo dia

Em **Meu perfil → Minha disponibilidade**, o atleta pode marcar **Corrida**, **Bicicleta** e **Força** de forma independente em cada dia. Se a disponibilidade de força ainda não foi definida, ative **Informar também minha disponibilidade de força / musculação** para preencher essa coluna. Selecionar duas modalidades significa que ambas estão disponíveis; não obriga a realizar as duas e não reserva o dia para uma única sessão.

| Disponibilidade informada | Possibilidades de prescrição no mesmo dia |
|---|---|
| Corrida e bicicleta | Somente corrida, somente bicicleta ou uma sessão de cada. |
| Corrida e força | Corrida, força ou ambas em sessões independentes. |
| Corrida, bicicleta e força | Uma, duas ou as três modalidades, conforme a decisão do treinador. |
| Somente força | Sessão de força; esse treino não substitui o mínimo semanal de corrida/bicicleta. |

As preferências são informativas e permanecem disponíveis depois de adicionar um treino. Elas não criam um limite de uma sessão por dia nem movem automaticamente os treinos existentes. Perfis antigos sem o campo de força mostram essa preferência como **não informada**, até o atleta defini-la.

No calendário semanal ou mensal, use **Adicionar sessão** no dia escolhido e escolha a modalidade. Para corrida, a biblioteca continua disponível; bicicleta e força também podem ser montadas diretamente no editor. Repita a inclusão para acrescentar outra modalidade ao mesmo dia. Cada sessão conserva um identificador próprio, modalidade, blocos, orientações e carga. A nova sessão não substitui a anterior. O horário é opcional e representa o horário local informado pelo treinador. A interface organiza as sessões do dia e permite selecioná-las individualmente.

A frequência semanal pode ser configurada de 3 a 28 sessões de corrida/bicicleta. O limite total é de 28 sessões por semana, incluindo outras modalidades. É um limite operacional do software, não uma recomendação de treinamento. Os planos antigos com uma sessão por dia continuam válidos.

Musculação e outras modalidades usam sessões manuais por duração, com PSE ou frequência cardíaca. As orientações podem descrever exercícios, séries e cuidados definidos pelo treinador. PSE não é convertida automaticamente em TSS; a estimativa por FC exige LTHR e representa carga cardiovascular, não carga muscular ou mecânica.

## 2. Montar um treino combinado

Adicione as etapas ao mesmo dia e use a ação de combinar sessões. Informe o nome do combinado, selecione as etapas, ajuste a ordem e o tempo de transição antes de cada etapa. A primeira etapa tem transição zero.

Exemplo:

| Ordem | Etapa | Transição anterior |
|---|---|---|
| 1 | Bicicleta · 60 minutos | 0 minutos |
| 2 | Corrida · 20 minutos | 3 minutos |

Um combinado pode conter de 2 a 10 etapas. Todas ficam na mesma semana e dia. Cada etapa mantém prescrição, carga, execução e comentários próprios; o agrupamento não cria uma carga adicional. As transições são orientações de organização e não geram TSS automaticamente.

Mover uma etapa para outro dia move o conjunto. Ao remover uma etapa, as restantes são renumeradas; se restar somente uma, ela volta a ser uma sessão independente. Também é possível desfazer o combinado sem excluir suas sessões. Alterações em rascunho chegam ao atleta somente após nova publicação.

## 3. Publicar e abrir o acompanhamento

Use **Salvar rascunho** e **Revisar e publicar** como nas versões anteriores. Para registrar execução, é necessária uma publicação, inclusive para atletas independentes.

Abra **Execução e comentários** no plano ou na sessão. O painel informa a publicação selecionada e permite trocar de sessão e de versão publicada. A prescrição exibida é a que foi publicada naquela versão, mesmo que o treinador já tenha alterado o rascunho.

Ao republicar, o sistema conserva as versões anteriores e seus registros. O novo planejamento não herda silenciosamente a execução da versão anterior. Se necessário, o usuário escolhe a nova publicação e confirma os vínculos correspondentes. Uma atividade pode constar nas versões da mesma sessão lógica, mas não ser associada a outra sessão. O histórico diário de carga continua contando cada atividade apenas uma vez.

Retirar a publicação deixa o plano sem publicação ativa. O atleta conserva acesso ao histórico publicado para consultar execução e comentários; o rascunho permanece privado. A interface identifica esse acesso como histórico.

## 4. Registrar o que foi realizado

Escolha o estado da sessão:

| Estado | Uso |
|---|---|
| Ainda não informado | Não há uma informação conclusiva sobre a execução. |
| Concluído | O usuário informa que concluiu o treino. |
| Parcialmente realizado | Apenas parte do treino foi realizada. |
| Substituído | Outra atividade foi feita no lugar da prescrição. |
| Não realizado | O usuário confirma que o treino não foi realizado. |

Uma sessão pode ser marcada como concluída sem atividade associada. Nesse caso, o status é registrado, mas os dados de comparação ficam indisponíveis. O sistema não inventa duração, intensidade ou carga a partir desse status.

Selecione uma ou mais atividades do mesmo atleta para associar à sessão. Para associar outra modalidade, marque **Substituído**. Atividades já associadas a outra sessão não podem ser reutilizadas. O motivo das alterações pode ser registrado no campo de observações da execução.

Também é possível criar uma atividade no próprio painel. Informe os dados medidos, confira a prévia da carga e salve no diário. Depois, associe-a à sessão e salve a execução. Essas ações são distintas: salvar no diário já inclui a atividade no histórico de carga; associar estabelece a comparação com a prescrição.

O registro de execução e o retorno ficam disponíveis na data do treino ou depois dela. Comentários são permitidos antes do treino. Atividades realizadas não podem ter data futura.

## 5. Comparar prescrito e realizado

O painel apresenta duração, distância, intensidade e carga, com a diferença quando os valores são completos e comparáveis.

- **Prescrição:** usa os blocos e a carga congelados na publicação. Uma avaliação posterior não muda essa referência.
- **Realizado:** usa as atividades vinculadas no estado atual do diário. Corrigir uma atividade atualiza a comparação; não altera a prescrição.
- **Distância:** pode ser informada diretamente. Quando inferida por duração e ritmo, é identificada como estimativa. Ritmo marcado como não confiável não é usado para inferir distância.
- **Totais incompletos:** não são apresentados como totais completos. Subtotais conhecidos e limitações aparecem nos avisos.
- **Métodos de carga:** índices antigos não são renomeados para TSS. Métodos diferentes, como ritmo e FC, são identificados, sem calcular uma diferença que sugira equivalência. Variantes de potência podem ser comparadas com a indicação de estimativa.
- **Substituição de modalidade:** não apresenta diferenças de distância e carga como se as modalidades fossem equivalentes.
- **Atividade excluída:** o vínculo fica identificado como indisponível, e o total da execução passa a ser incompleto. O usuário pode remover explicitamente o vínculo.

Os estados de execução não alteram diretamente TSS, ATL, CTL ou TSB. Esses índices continuam dependendo do diário de atividades. Evita-se somar a prescrição novamente quando sua execução é registrada.

O resumo de acompanhamento considera apenas sessões até a data atual. Apresenta separadamente concluídas, parciais, substituídas, não realizadas e ainda não informadas. Os percentuais usam como denominador todas as sessões até essa data; a taxa de registro ajuda a interpretar lacunas. Sessões futuras não entram no denominador.

## 6. Retorno do atleta

O atleta pode informar, opcionalmente:

- PSE de 0 a 10.
- Desconforto de 0 a 10.
- Dificuldade percebida: mais fácil, como esperado ou mais difícil.
- Cumprimento do objetivo: sim, parcialmente ou não.
- Observação em texto, com até 2.000 caracteres.

Zero é uma resposta válida; campo vazio significa ausência de informação. Esses dados são relatos do atleta, sem diagnóstico automático.

Somente o atleta pode preencher ou modificar seu retorno. O treinador pode consultar o relato, ajustar o estado/vínculos da execução e responder por comentário, mas não sobrescrever respostas do atleta. O servidor aplica essa regra, independentemente da interface.

## 7. Conversa por sessão

Atleta e treinador responsável podem acrescentar comentários de até 2.000 caracteres. Cada mensagem exibe autor, papel e data/hora. Comentários são vinculados à sessão e à publicação selecionada e apresentados como texto, sem executar HTML.

As mensagens são acrescentadas ao histórico; não há edição ou exclusão de comentários nesta entrega. Recarregue o painel para consultar novas respostas: não há envio de e-mail, notificação push ou atualização em tempo real implementados por este recurso.

## 8. Permissões e preservação de dados

| Situação | Acompanhamento |
|---|---|
| Atleta sem treinador | Publica os próprios planos, registra execução, retorno e comentários. |
| Atleta vinculado | Consulta publicações do treinador, registra execução/retorno e comenta. Não edita a prescrição. |
| Treinador responsável e autor do plano | Registra execução e associa atividades; lê o retorno e comenta. |
| Outro treinador/atleta | Sem acesso ao plano e ao acompanhamento alheio. |
| Plano próprio anterior ao vínculo | Permanece privado ao atleta e somente para consulta, inclusive seu acompanhamento. |

Alterações concorrentes de execução são rejeitadas com conflito de versão. O usuário deve recarregar e revisar antes de salvar novamente. A associação de atividades é protegida por transação e unicidade no banco.

## 9. Atualizar uma instalação existente

A versão **4.0.1** acrescenta disponibilidade de força e simplifica a inclusão de sessões por modalidade. Essa correção utiliza o perfil JSON existente, sem nova migração. Clientes antigos que enviam apenas corrida/bicicleta preservam uma disponibilidade de força já salva; enviar `availability: null` continua limpando explicitamente todas as preferências.

Faça backup do PostgreSQL e publique o código novo preservando as variáveis e o volume de dados. Execute as migrações pelo procedimento habitual. A migração **`004_execution_feedback.sql`** adiciona as novas tabelas sem reescrever as migrações anteriores.

A última publicação disponível de cada plano v3 é recuperada no histórico. Na primeira inicialização, seus modelos de sessão são congelados a partir do catálogo instalado. Publicações v3 anteriores que já haviam sido substituídas ou retiradas não podem ser reconstruídas se não estiverem mais no banco. A partir da v4, cada nova publicação é preservada.

Os planos continuam no formato JSON `schema: 1`, com campos opcionais de horário e combinado. A v4 lê planos antigos; versões anteriores da aplicação podem rejeitar arquivos novos que contenham várias sessões por dia ou modalidades adicionais. Conserve o backup antes de atualizar; reverter somente o código não reverte o banco.

## 10. API acrescentada

| Operação | Rota |
|---|---|
| Consultar acompanhamento | `GET /api/plans/:id/execution?publicationVersion=N` |
| Salvar execução/retorno | `PUT /api/plans/:id/executions/:sessionId` |
| Acrescentar comentário | `POST /api/plans/:id/executions/:sessionId/comments` |

Gravações exigem autenticação, origem autorizada e token CSRF. Execuções exigem a versão publicada e a versão corrente do registro (`0` para criação). Os vínculos usam somente atividades existentes do mesmo atleta. O servidor resolve a prescrição e a carga do snapshot; não aceita valores de prescrição fornecidos pelo cliente.

A API v3 de atividades permanece disponível e passa a aceitar `input.distanceMeters` opcional, positivo e de até 2.000.000 metros. Distância ausente não impede registrar uma atividade com duração válida.
