# Geração assistida da próxima semana

O assistente do Cadencia prepara uma **proposta de prescrição**, a partir dos registros que o treinador tem autorização para consultar. O resultado precisa ser revisado pelo treinador e aplicado ao rascunho; a publicação continua sendo uma ação separada. Não é uma previsão de lesão, diagnóstico de fadiga, demonstração de recuperação completa nem garantia de adaptação.

A decisão final considera também informações que podem não estar no sistema: doença, lesão, limitações funcionais, sono, estresse, viagem, condições ambientais, provas e resposta individual. O programa não presume que dados ausentes sejam normais.

## O que a literatura permite afirmar

O consenso do Comitê Olímpico Internacional recomenda acompanhamento individual, flexibilidade na prescrição e combinação de medidas internas e externas. Nenhum indicador isolado identifica consistentemente má adaptação ou lesão [1]. A análise de carga deve ajudar a interpretar a resposta do atleta, sem substituir essa avaliação.

A revisão de Halson distingue o trabalho realizado da resposta interna ao esforço e ressalta a individualização e as limitações dos marcadores de fadiga [2]. Por isso, duração, modalidade e frequência devem aparecer junto aos índices de carga; PSE e desconforto fornecem contexto adicional quando registrados.

A crítica metodológica de Impellizzeri e colaboradores mostra que associações entre razão aguda/crônica e lesão não estabelecem uma regra causal de prevenção [3]. O Cadencia não usa uma faixa de ACWR para classificar uma semana como segura. Um valor de TSB também não representa, por si só, prontidão fisiológica ou autorização para elevar carga.

No ensaio randomizado de Buist e colaboradores, com corredores iniciantes, o programa baseado na regra de aumento de 10% não reduziu a incidência de lesões em comparação com o programa de referência [4]. Isso não implica que toda progressão seja equivalente; impede tratar um percentual fixo como limite universal comprovado.

**Os percentuais, janelas e pontos de corte da implementação são escolhas explícitas do produto.** Servem para produzir uma primeira proposta verificável. Não foram calibrados para prever resultados clínicos nem validados prospectivamente como prescrição individual ótima.

## Qualidade e significado dos dados

- **Realizado e prescrito são distintos.** Uma sessão planejada não aumenta a carga realizada. O assistente considera as atividades efetivamente registradas e preserva as publicações anteriores.
- **Sem registro não significa descanso confirmado.** O histórico pode estar incompleto. Dias sem atividade entram na série matemática conforme a convenção existente do diário, mas essa convenção não comprova que o atleta ficou sem treinar.
- **Carga indisponível não é zero.** Se faltam canais, referência de aptidão ou dados adequados, o subtotal conhecido não deve aparecer como carga total. O assistente deve informar a cobertura e a limitação.
- **Possíveis duplicatas aguardam revisão.** O assistente aplica os mesmos critérios do diário sobre os registros visíveis ao treinador. Os registros do par ficam fora da frequência, dos minutos, do TSS e da evidência de intensidade. Os indicadores de carga das semanas afetadas ficam incompletos até revisar o diário. Com histórico elegível insuficiente, o assistente recorre ao rascunho ou à proposta inicial, conforme o modo de geração.
- **Modalidades não são equivalentes.** Pontos obtidos no ciclismo não demonstram tolerância ao mesmo número de pontos correndo. Os volumes e frequências de corrida e ciclismo são tratados separadamente.
- **Musculação não se reduz a FC.** O TSS cardiovascular existente não quantifica séries, carga externa, tensão mecânica ou esforço muscular localizado. Também não permite criar automaticamente uma sessão individualizada de força.
- **Disponibilidade é específica do dia e da modalidade.** Dias habitualmente utilizados ajudam a ordenar escolhas dentro da disponibilidade atual; o hábito não deve autorizar treinar em um dia expressamente indisponível.
- **Dados privados continuam privados.** O assistente só analisa o histórico compartilhável com o treinador. A presença de integrações não garante que todo o treino realizado esteja disponível para esta análise.

Os métodos de TSS por potência, ritmo e FC, as referências exigidas e suas aproximações estão em [METODOLOGIA_CARGA.md](METODOLOGIA_CARGA.md). VDOT, FTP e demais avaliações conservam sua data e procedência; o assistente não fabrica limiares para completar dados faltantes.

## Regras operacionais da versão `assisted-week-v2`

A análise é determinística: os mesmos dados, a mesma semana e a mesma data de referência produzem a mesma proposta. Não há modelo de linguagem, treinamento de rede neural ou inferência de dados não registrados neste fluxo.

Para corrida, a proposta adapta a organização de Jack Daniels em treinos leves, longos e de qualidade, conforme o período da preparação. Para ciclismo, adapta a ênfase de Joe Friel em endurance na base, estímulos mais específicos na construção e redução de volume no polimento. O Cadencia usa suas próprias regras para encaixar as sessões na disponibilidade do atleta e limitar o volume e a intensidade. [Jack Daniels](https://news.vdoto2.com/2018/06/ask-dr-jack-daniels-crowdsourced-edition/) · [Joe Friel](https://joefrieltraining.com/kiss-periodization/) · [Faixas de potência de Friel](https://joefrieltraining.com/ride-inside-workouts/)

| Decisão | Regra da implementação | Significado |
|---|---|---|
| Semana a preparar | Período de sete dias do rascunho, com início hoje ou em uma data futura. A primeira opção é uma semana elegível ainda vazia. | Usa a data inicial do plano, sem presumir que toda semana começa na segunda-feira. |
| Histórico realizado | Para um alvo nos próximos 14 dias, considera até quatro períodos completos de referência e requer pelo menos dois com duas ou mais atividades para usar essa fonte. A modalidade precisa aparecer em duas semanas ativas e na última semana completa. | Os registros acessíveis ao treinador ajudam a dimensionar a proposta. Fora dessa janela, aparecem como contexto para revisão. |
| Semanas planejadas | Na falta de referência realizada adequada, examina modalidade, dias, classificação e duração de até quatro semanas anteriores do rascunho. | A intenção do plano orienta a distribuição. A duração e o TSS realizados continuam baseados nos registros de atividades. |
| Proposta inicial | Sem semanas anteriores úteis para a modalidade, a proposta parte de sessões leves por duração e PSE, com frequência e minutos conservadores ajustados ao nível, aos dias informados e à fase. | A proposta pode ser revisada e ajustada antes de salvar. A falta de disponibilidade impede sugerir dias para aquela modalidade. |
| Modalidades | Gera sessões de corrida e ciclismo. A musculação ocupa um dia compatível como reserva sem duração, intensidade ou exercícios. | O treinador pode converter a reserva em uma sessão prescrita. A reserva fica fora do TSS, da execução e da aderência. A disponibilidade de natação continua visível no calendário. |
| Volume com histórico realizado | O ponto de partida é o menor valor entre a mediana dos minutos ativos e os minutos da última semana completa. Em Base ou Introdução à qualidade, dados recentes comparáveis e sem sinais para redução podem permitir até 5% a mais de duração dentro do orçamento de TSS observado. | O aumento de duração é um limite operacional sujeito à revisão. Uma semana planejada, isoladamente, não autoriza aumentar o volume. |
| Orçamento de TSS | Quando o histórico tem carga calculável e método/referência comparáveis à avaliação atual, usa o menor TSS entre a mediana semanal da modalidade e a última semana completa, com o fator de ajuste. | Manter minutos não autoriza elevar silenciosamente a dose estimada. Se necessário, a proposta retira qualidade e reduz duração; não transfere a carga retirada para outro dia ou modalidade. |
| Frequência | Limitada pela mediana da frequência observada, pela última semana completa, pela disponibilidade e por até seis sessões por modalidade. | O limite é um teto do produto; não é uma meta mínima. |
| Duração de cada sessão | Usa a mediana observada naquele dia da semana e modalidade; dias novos usam a mediana da última semana. A duração máxima da última semana e os orçamentos de minutos/TSS continuam limitando a proposta. | Preserva a distinção entre dias curtos e longos. O volume de um dia indisponível não é concentrado nas sessões restantes. |
| Distribuição | Até duas sessões geradas por dia e pelo menos um dia sem sessões geradas ou teste agendado. | Dias habituais ajudam a ordenar escolhas dentro da disponibilidade atual. |
| Polimento | Fator de 0,70 sobre o volume inicial. Se a referência for uma semana já planejada em polimento, o fator de polimento não se acumula. | Redução de produto aplicada na transição para essa fase. |
| Elevação recente | Duração ou TSS comparável dos últimos sete dias acima de 1,20 da referência, globalmente ou na modalidade: fator de no máximo 0,90 e retirada de qualidade na modalidade afetada. | Sinal para revisão; o quociente não é ACWR validado nem risco de lesão. |
| Retorno que merece atenção | Desconforto informado, PSE de pelo menos 8/10 ou dois retornos com dificuldade maior/objetivo não cumprido: fator de no máximo 0,85. | Uma sessão difícil pode ter sido intencional; a sugestão exige interpretação do treinador. |
| Sete dias sem registro | Fator de no máximo 0,75, inclusive quando a ausência é específica de uma modalidade. | Pode representar pausa ou diário incompleto, não recuperação comprovada. |
| Desconforto para revisão prévia | Um retorno de pelo menos 5/10, ou dois de pelo menos 3/10, nos últimos 14 dias impede aplicar a geração. | O treinador deve avaliar o relato individualmente. Os pontos de corte não são diagnóstico. |
| Sessões de qualidade | No máximo uma na proposta. Intensidade quantificada exige referência vigente e esforços realizados comparáveis. Com dados apenas planejados, nas fases de construção o assistente pode manter um dia de qualidade em PSE moderada. Um novo estímulo moderado exige pelo menos dois dias com duração conhecida na modalidade em cada uma das duas semanas anteriores. | A fase orienta a ênfase. Testes próximos e sinais de carga ou de retorno podem retirar qualidade ou impedir a aplicação. |
| Teste de aptidão agendado | O dia fica reservado, e os vizinhos não recebem qualidade. | A carga do teste não é inventada nem somada ao TSS proposto. |

Quando mais de uma redução é acionada, usa-se o **menor fator**, sem multiplicar descontos sucessivos. A revisão considera os 14 dias recentes de retorno do atleta; o algoritmo não interpreta texto livre para diagnosticar dor ou doença.

As referências para esforços realizados dependem da fase. Base é leve. Introdução à qualidade admite trabalho moderado, e Limiar, Específico e Polimento admitem esforços de limiar quando há evidência. Intervalados admite trabalho ao nível de I. Repetições de corrida admite R, e essa fase no ciclismo usa I como teto. O histórico pode justificar um estímulo mais leve. A tabela descreve a triagem de evidências, e o ciclismo quantificado usa faixas percentuais da FTP:

| Zona | Corrida: velocidade relativa ao limiar | Ciclismo: potência relativa à FTP | Trecho mínimo para evidência da zona |
|---|---:|---:|---:|
| M | 0,90 | 0,85 | 6 min |
| T | 1,00 | 1,00 | 6 min |
| I | 1,08 | 1,10 | 3 min |
| R | 1,18 | 1,30 | 1 min |

É exigida evidência compatível em pelo menos duas atividades, além das demais condições de qualidade e de carga. Essas razões e durações são regras da implementação; os rótulos não validam individualmente as zonas. Um bloco sintético derivado de potência normalizada (NP) não demonstra que aquela potência foi sustentada continuamente: NP pode contribuir para o orçamento de TSS, mas não justifica a escolha da zona dos intervalos.

O orçamento por modalidade e as decisões efetivas aparecem com a proposta. Uma referência ausente, vencida até o fim da semana de destino ou incompatível com os métodos/limiares do histórico impede inventar ritmo/potência: a proposta fica em duração e PSE leve, com carga indisponível quando o método não a permite. A rotina de musculação é um espaço para repetir o que o treinador já orientou, não uma seleção automática de exercícios, séries, repetições ou pesos.

Se só couberem menos de três sessões de corrida/ciclismo, o gerador não cria carga adicional para satisfazer a regra geral de publicação. O treinador deve resolver esse conflito no planejamento. Da mesma forma, a proposta não considera outras atividades futuras não presentes nos dados de entrada; antes de publicar, confira treinos independentes, competições e outros planos do atleta.

## Perfil do corredor

Quando o atleta tem uma categoria de corredor **confirmada**, o gerador aplica, depois das regras acima, os ajustes dessa categoria e a calibração do treinador: fator de volume, teto de progressão, número de sessões de qualidade, dias livres, semanas de recuperação periódicas, teto de corridas com troca por aeróbio de baixo impacto da mesma duração e orientação de intensidade sem FC. A disponibilidade continua sendo o teto de sessões; o perfil só reduz. Uma categoria apenas sugerida não muda a proposta, que só avisa que há uma sugestão pendente. Regras, valores e limites estão em [PERFIL_CORREDOR.md](PERFIL_CORREDOR.md).

## Indicadores de carga acumulada

O Cadencia já representa a carga recente e a carga de prazo mais longo por médias exponenciais diárias. Na notação em que \(L_t\) é a carga conhecida do dia:

\[
ATL_t=ATL_{t-1}+\frac{L_t-ATL_{t-1}}{7},
\qquad
CTL_t=CTL_{t-1}+\frac{L_t-CTL_{t-1}}{42}.
\]

O TSB exibido para o início de um dia é calculado antes da carga desse dia:

\[
TSB_t=CTL_{t-1}-ATL_{t-1}.
\]

Essas constantes são parâmetros do modelo. CTL não é uma medição direta de aptidão e ATL não é uma medição direta de fadiga. A inicialização, a disponibilidade de histórico e mudanças nos métodos/referências afetam a interpretação. Não se deve transformar o sinal do TSB em diagnóstico de sobrecarga.

## Revisão e publicação

A proposta deve tornar verificáveis o período analisado, a fase usada, os dias escolhidos, os volumes por modalidade, a carga calculável e os motivos de ajustes. O treinador compara a sugestão com a resposta do atleta antes de aplicá-la.

Aplicar a proposta altera o rascunho aberto no navegador. O treinador pode gerar outra semana em seguida e usar **Salvar rascunho** ao terminar. **Revisar e publicar** entrega a prescrição ao atleta. A aplicação recalcula a prévia com a versão salva de referência, o documento do rascunho e os dados disponíveis. Se alguma dessas informações mudar, o treinador precisa revisar outra proposta.

A análise automática não recupera treinos desconhecidos, não corrige o diário e não confirma que a aptidão registrada ainda representa o atleta. A qualidade da proposta depende desses dados e da revisão humana.

## Referências

1. **Soligard, T. et al.** How much is too much? (Part 1) International Olympic Committee consensus statement on load in sport and risk of injury. *British Journal of Sports Medicine*, 2016, 50:1030–1041. [DOI: 10.1136/bjsports-2016-096581](https://doi.org/10.1136/bjsports-2016-096581); [texto do consenso](https://www.ostrc.no/globalassets/publications/soligard_2016_bjsm_how-much-is-too-much.-ioc-consensus-statement-on-load-in-sport-and-risk-of-injury.pdf). A referência sustenta individualização e monitoramento conjunto; suas sugestões históricas de ACWR não são adotadas como faixas clínicas pelo gerador.
2. **Halson, S. L.** Monitoring Training Load to Understand Fatigue in Athletes. *Sports Medicine*, 2014, 44(Suppl 2):139–147. [DOI/texto: 10.1007/s40279-014-0253-z](https://link.springer.com/article/10.1007/s40279-014-0253-z).
3. **Impellizzeri, F. M.; Tenan, M. S.; Kempton, T.; Novak, A.; Coutts, A. J.** Acute:Chronic Workload Ratio: Conceptual Issues and Fundamental Pitfalls. *International Journal of Sports Physiology and Performance*, 2020, 15(6):907–913. [DOI: 10.1123/ijspp.2019-0864](https://doi.org/10.1123/ijspp.2019-0864); [resumo indexado](https://pubmed.ncbi.nlm.nih.gov/32502973/).
4. **Buist, I. et al.** No effect of a graded training program on the number of running-related injuries in novice runners: a randomized controlled trial. *American Journal of Sports Medicine*, 2008, 36(1):33–39. [DOI: 10.1177/0363546507307505](https://doi.org/10.1177/0363546507307505); [artigo no repositório da Universidade de Groningen](https://pure.rug.nl/ws/files/2727628/Buist_2008_Am_J_Sports_Med.pdf).
