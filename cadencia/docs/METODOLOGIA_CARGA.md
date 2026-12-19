# TSS, carga aguda, carga crônica e balanço de carga

Implementação: `public/training-load.mjs`. Testes: `node --test tests/training-load.test.mjs`.

O Cadência distingue **atividades realizadas**, registradas no diário, de **sessões planejadas**, utilizadas somente em projeções futuras. O método, a referência individual e as limitações acompanham cada resultado. Um número desconhecido permanece desconhecido; ele não é substituído por zero.

Esta versão utiliza TSS por potência e estimativas de TSS por ritmo ou frequência cardíaca. O antigo método `normalized-block-load-v1` continua identificado como carga planejada do método anterior nos registros que já o armazenam. Valores antigos não são renomeados para TSS nem recalculados silenciosamente.

## 1. Escolha da referência e do método

| Modalidade | Prioridade e entradas necessárias | Referência individual | Método registrado |
|---|---|---|---|
| Ciclismo | Potência normalizada informada e duração | FTP, em watts | `tss-power-np-v1` |
| Ciclismo | Potência média ou blocos completos de potência | FTP, em watts | `tss-power-average-estimate-v1` |
| Corrida | Ritmo confiável, completo e duração | LTP: ritmo de limiar, em segundos/km | `tss-pace-estimate-v1` |
| Corrida | FC quando o ritmo não é utilizável ou falta LTP | LTHR: FC de limiar, em bpm | `tss-hr-estimate-v1` |
| Natação | Ritmo confiável por bloco ou média, informado ou obtido da distância e do tempo | CSS em segundos por 100 m | `tss-pace-css-estimate-v1` |
| Musculação e outras atividades | FC média ou FC em todos os blocos | LTHR, em bpm | `tss-hr-estimate-v1` |

No ciclismo, FC e CP não substituem FTP como referência de TSS. Na corrida, VDOT e velocidade crítica não são convertidos automaticamente em uma avaliação medida de LTP. LTP e LTHR devem ser registrados explicitamente, com data e procedência.

O sistema usa um único método para toda a atividade. Se alguns blocos têm ritmo e os demais só têm FC, não se somam resultados de dois métodos sem identificação. Quando existe FC completa, a atividade inteira pode usar FC. Quando existe uma média explícita válida da atividade inteira, ela pode ser usada em lugar de blocos incompletos, com aviso.

## 2. Ciclismo com potência normalizada

A equação pública de TSS por potência é [1]:

\[
IF=\frac{NP}{FTP},\qquad
TSS=\frac{t\,NP\,IF}{FTP\,3600}\,100
   =100h\left(\frac{NP}{FTP}\right)^2,
\]

em que \(t\) é a duração em segundos, \(h=t/3600\), e NP e FTP estão em watts. Uma hora a NP de 200 W, com FTP de 250 W, produz **64 pontos**. Uma hora a NP igual ao FTP produz 100 pontos.

Neste sistema, a NP é informada no registro da atividade; não há importação de arquivos de potência nem reconstrução de NP a partir de uma série de amostras. A origem da NP deve corresponder à atividade registrada. A fórmula está implementada, mas o valor de entrada continua dependendo do dado fornecido.

A documentação oficial descreve o cálculo de NP como média móvel de 30 segundos, elevação dos valores à quarta potência, média e raiz quarta. Também recomenda cautela ao interpretar NP de esforços menores que dez minutos [2]. Por isso, informar apenas potência média não autoriza tratá-la como NP.

### Potência média e blocos constantes

Sem NP válida, a estimativa usa:

\[
\widehat{TSS}_{potência}=100\sum_b h_b
\left(\frac{P_b}{FTP}\right)^2.
\]

Cada \(P_b\) é a potência média informada do bloco. Sem blocos completos, uma potência média explicitamente informada para a atividade inteira pode ser utilizada como um bloco único. Essa estimativa não incorpora a normalização da variabilidade da potência e é marcada como `estimated: true`.

Potência medida igual a zero é um dado válido, por exemplo em um trecho sem pedalar. Diferencia-se de potência ausente: zero explícito pode produzir carga zero; ausência de potência produz indisponibilidade.

## 3. Corrida por ritmo

Com ritmo de limiar \(p_{limiar}\) e ritmo do bloco \(p_b\), ambos em segundos por quilômetro:

\[
\widehat{TSS}_{ritmo}=100\sum_b h_b
\left(\frac{p_{limiar}}{p_b}\right)^2.
\]

O quociente está nessa ordem porque menor tempo por quilômetro representa maior velocidade. Com LTP de 300 s/km, uma hora a 600 s/km resulta em **25 pontos**.

O resultado é denominado **TSS estimado por ritmo**, não rTSS oficial. O criador do rTSS descreve ajustes associados à inclinação, variações de intensidade e duração sustentada, que não são reproduzidos por essa equação simplificada [3]. Não há cálculo de NGP nem uso de altimetria nesta versão.

Se o ritmo for marcado como não confiável, estiver incompleto ou não houver LTP vigente, o sistema tenta usar FC para a atividade inteira. Sem FC e LTHR utilizáveis, retorna carga indisponível com o motivo. Não utiliza VDOT ou velocidade crítica como substitutos silenciosos do limiar registrado.

## 4. Estimativa por frequência cardíaca

A estimativa utiliza a tabela publicada por Joe Friel para relacionar duração e zonas de FC a pontos por hora [1], com zonas de corrida relativas ao LTHR descritas no guia oficial [4]. Para musculação e outras atividades, o mesmo quadro é adotado como uma aproximação cardiovascular explícita do produto.

| Zona | Relação FC/LTHR utilizada no Cadência | Pontos por hora |
|---|---:|---:|
| 1 | menor que 0,85 | 30 |
| 2 | de 0,85 até abaixo de 0,90 | 55 |
| 3 | de 0,90 até abaixo de 0,95 | 70 |
| 4 | de 0,95 até abaixo de 1,00 | 80 |
| 5a | de 1,00 até abaixo de 1,03 | 100 |
| 5b | de 1,03 até 1,06, inclusive | 120 |
| 5c | maior que 1,06 | 140 |

A tabela publicada distingue intensidades baixa, média e alta na zona 1, e baixa/alta na zona 2. Como a entrada do Cadência não identifica essas subdivisões, utiliza **30 e 55 pontos/h como valores representativos**, respectivamente. Essa escolha é um pressuposto documentado, não uma reprodução exata do algoritmo hrTSS.

Para blocos com FC completa:

\[
\widehat{TSS}_{FC}=\sum_b h_b\,r\!\left(\frac{FC_b}{LTHR}\right),
\]

em que \(r\) é a taxa da tabela. Sem blocos completos, a FC média explicitamente registrada para a atividade inteira determina uma única zona. Uma hora a FC igual ao LTHR resulta em 100 pontos. Uma hora na zona 2 resulta em 55 pontos.

É uma aproximação: a FC responde com atraso a mudanças rápidas de esforço e a média não preserva toda a distribuição da intensidade. A documentação oficial distingue hrTSS das medidas por potência e ritmo e aponta limitações em esforços muito variáveis [5]. Na musculação, esta medida não quantifica volume de séries, carga externa, tensão mecânica ou esforço muscular localizado.

O perfil guarda um LTHR para o fluxo de corrida/outras atividades desta versão. Não se aplica esse limiar ao ciclismo; os cálculos de ciclismo continuam dependentes de FTP.

## 5. Sessões planejadas

O planejador aceita os 166 modelos originais, sessões personalizadas antigas e a nova estrutura com blocos independentes. A fonte aparece como `planned` e o resultado é sempre uma estimativa.

- Corrida por distância: a duração pode ser inferida do ritmo prescrito, \(t=d\,p/1000\), com distância em metros e ritmo em s/km.
- Ciclismo por distância: sem duração, a carga fica indisponível. Potência não determina velocidade.
- Faixas de ritmo, potência ou FC: utiliza-se o ponto médio da faixa; isso supõe execução próxima desse alvo.
- Intervalos: \(n-1\) recuperações quando não existe recuperação após a última repetição; \(n\) quando ela é incluída. Recuperação explicitamente zero não acrescenta duração.
- Prescrições percentuais de CP podem ser convertidas em watts usando uma CP vigente. A carga é então normalizada pelo **FTP**, que também deve existir. Essa conversão não iguala as duas métricas.
- Sem um canal completo de intensidade e duração para toda a sessão, o total fica indisponível; não se apresenta uma soma parcial como se fosse total.

As zonas E/M/T/I/R são aproximações do projeto. Na corrida, suas velocidades correspondem a 0,75/0,90/1,00/1,08/1,18 da velocidade de limiar. No ciclismo, suas potências correspondem a 0,65/0,85/1,00/1,10/1,30 do FTP. Esses coeficientes não são apresentados como tabelas oficiais universais.

Em uma sessão de corrida prescrita por FC, blocos leves E sem alvo explícito de FC podem ser estimados pela zona 1, a 30 pontos/h, com aviso. A sessão precisa conter pelo menos um alvo explícito de FC: possuir LTHR sozinho não converte automaticamente todos os modelos de corrida em prescrições cardíacas. Blocos de FC por distância sem ritmo continuam indisponíveis por não permitirem inferir duração.

Musculação e outras modalidades entram no diário de atividades realizadas. A estrutura atual do calendário de planejamento permanece destinada a corrida e ciclismo.

## 6. ATL, CTL e TSB por dia

Seja \(L_d\) a soma das cargas das atividades realizadas no dia \(d\). As recorrências utilizadas são as publicadas pelo TrainingPeaks [6,7]:

\[
ATL_d=ATL_{d-1}+\frac{L_d-ATL_{d-1}}{7},
\qquad
CTL_d=CTL_{d-1}+\frac{L_d-CTL_{d-1}}{42}.
\]

Os pesos são **1/7 e 1/42**. Não são médias móveis simples de sete e 42 dias nem a alternativa matemática \(1-e^{-1/\tau}\). O efeito de uma carga antiga decai gradualmente; ele não desaparece abruptamente no oitavo ou no quadragésimo terceiro dia.

O TSB apresentado para cada dia utiliza os estados do fim do dia anterior [8]:

\[
TSB_d=CTL_{d-1}-ATL_{d-1}.
\]

Assim, a carga realizada hoje modifica CTL e ATL de hoje e afeta o TSB de amanhã. Partindo de zero, um primeiro dia com 100 pontos produz CTL ≈ 2,381, ATL ≈ 14,286 e TSB do próprio dia igual a zero. No dia seguinte, antes da nova carga, TSB ≈ −11,905.

ATL, CTL e TSB são índices de histórico de carga. Não medem diretamente aptidão fisiológica, fadiga clínica ou prontidão individual para competir. Alterações de método e qualidade das entradas precisam acompanhar sua interpretação.

### Histórico completo e referência inicial

A janela visível do gráfico controla apenas a apresentação. O cálculo utiliza o histórico anterior disponível, evitando reiniciar os índices quando o usuário troca de 30 para 90 ou 180 dias.

Uma referência inicial opcional informa CTL e ATL ao **fim** de uma data. A recorrência começa no dia seguinte. Atividades anteriores ou da própria data da referência não são somadas novamente ao estado informado. Dias anteriores a essa referência não recebem valores retroativamente inventados.

Sem referência inicial, mas com atividades realizadas, o sistema inicia CTL/ATL em zero no dia anterior à primeira atividade disponível e avisa que o histórico prévio não foi informado. Os valores iniciais dependem dessa hipótese e se tornam mais representativos à medida que o histórico é preenchido.

Sem atividades realizadas e sem referência inicial, os indicadores observados permanecem indisponíveis. Uma projeção futura pode começar de zero apenas como hipótese explícita, marcada como `projection-bootstrap`; ela não representa um histórico real de condicionamento.

### Dias vazios e dados desconhecidos

Um dia sem registros é considerado zero, com aviso para verificar a completude do diário. Isso é diferente de um dia com uma atividade registrada cuja carga não pode ser calculada.

Quando uma atividade tem carga desconhecida, a carga total do dia é desconhecida, mesmo que outras atividades desse dia tenham valores válidos. O subtotal conhecido pode ser apresentado separadamente. CTL e ATL tornam-se indeterminados a partir desse dia; os TSB seguintes também. O TSB do próprio dia ainda pode ser conhecido porque depende somente do dia anterior.

Para resolver esse estado, deve-se corrigir/complementar o registro ou estabelecer uma referência inicial posterior com procedência. Uma sessão futura sem carga calculável afeta somente a projeção a partir de sua data.

### Projeções

Somente um plano selecionado alimenta a projeção. Sessões planejadas em datas passadas ou hoje não entram na soma das atividades realizadas. A projeção começa estritamente depois de hoje, evitando contar uma sessão planejada e sua realização duas vezes.

Dias futuros sem sessões são tratados como descanso projetado. As curvas futuras são hipóteses de planejamento; mudam quando o plano ou as referências de intensidade são alterados.

## 7. Persistência, datas e validação

Ao salvar uma atividade, o servidor seleciona avaliações vigentes na sua data e conserva entradas, método, referências e resultado. A alteração posterior de um limiar não reescreve silenciosamente o diário. Uma edição/reavaliação da atividade é explícita e versionada.

Datas seguem `AAAA-MM-DD`. O dia atual e a validade temporal das avaliações seguem `America/Sao_Paulo`; a aritmética das séries usa dias de calendário, sem depender do fuso do dispositivo. O prazo padrão de reavaliação é **12 semanas (84 dias)** e pode ser configurado por métrica.

Entradas estruturais inválidas — modalidade, duração, estrutura dos blocos, data ou referência inicial — geram erro de validação. A duração máxima de uma atividade é 24 horas. De um a 200 blocos podem ser informados, com soma das durações igual à duração da atividade, admitindo diferença de até um segundo por arredondamento. Dentro dessa tolerância, as durações dos blocos são normalizadas proporcionalmente para preservar o total declarado.

Canal ausente ou inutilizável gera `available: false`, `points: null` e motivo. A janela de consulta tem até 730 dias, mas o histórico anterior continua sendo considerado. A precisão interna das recorrências é preservada; o retorno apresenta índices com seis casas decimais e o total de TSS com duas.

## Referências primárias e oficiais

1. Friel, J. **Estimating Training Stress Score (TSS)**. TrainingPeaks. Equação de TSS e tabela de estimativa por FC/PSE. https://www.trainingpeaks.com/learn/articles/estimating-training-stress-score-tss/ — tabela: https://wpassets.trainingpeaks.com/wp-content/uploads/2017/01/estimatingTSS-1.png
2. Epton, T. **Understanding Normalized Power Calculations to Coach Cyclists**. TrainingPeaks. Algoritmo de NP e limites de interpretação. https://www.trainingpeaks.com/coach-blog/normalized-power-how-coaches-use/
3. McGregor, S. **Running Training Stress Score (rTSS) Explained**. TrainingPeaks. Descrição pelo criador do método, incluindo ajustes que a estimativa simplificada deste sistema não reproduz. https://www.trainingpeaks.com/learn/articles/running-training-stress-score-rtss-explained/
4. Friel, J. **Joe Friel’s Quick Guide to Setting Zones**. TrainingPeaks. Zonas de FC e limiares. https://www.trainingpeaks.com/learn/articles/joe-friel-s-quick-guide-to-setting-zones/
5. TrainingPeaks Help Center. **Training Stress Scores (TSS) Explained**. Entradas e diferenças entre métodos. https://help.trainingpeaks.com/hc/en-us/articles/204071944-Training-Stress-Scores-TSS-Explained
6. TrainingPeaks Help Center. **Fatigue (ATL)**. https://help.trainingpeaks.com/hc/en-us/articles/204071894-Fatigue-ATL
7. TrainingPeaks Help Center. **Fitness (CTL)**. https://help.trainingpeaks.com/hc/en-us/articles/204071884-Fitness-CTL
8. TrainingPeaks Help Center. **Form (TSB)**. https://help.trainingpeaks.com/hc/en-us/articles/204071764-Form-TSB

TSS, NP, IF, rTSS e hrTSS são denominações associadas aos métodos do TrainingPeaks. A identificação das fontes e fórmulas não implica integração, afiliação ou certificação do Cadência por essa plataforma.

## Natação e ritmo crítico (CSS)

O Cadencia usa uma estimativa própria para a natação. A CSS é informada como ritmo, em segundos por 100 m. O alvo do bloco usa minutos e segundos por 100 m. O diário e os arquivos JSON preservam o campo comum `paceSecondsPerKm`. Por exemplo, 1 min 40 s por 100 m corresponde a 100 na avaliação CSS e a 1.000 em `paceSecondsPerKm`.

Para cada trecho nadado de duração $t_i$ em segundos e ritmo $p_i$ em segundos por 100 m, o sistema estima

$$
C = 100 \sum_i \frac{t_i}{3600} \left(\frac{CSS}{p_i}\right)^2.
$$

Na prescrição, usa-se o ponto médio da faixa de ritmos e, quando preciso, $t_i = d_i p_i / 100$ para distância em metros. As pausas por tempo contam na duração e não acrescentam carga por ritmo. Na execução, uma pausa passiva é identificada por um bloco de recuperação com distância zero. Uma recuperação nadada sem ritmo não fornece duração suficiente para estimar a carga planejada. Para definir o ritmo da recuperação, use um bloco próprio.

Em uma série de 4 × 100 m a 1 min 40 s por 100 m, com CSS de 1 min 40 s e três pausas de 20 s, o tempo total é de 460 s. A carga estimada é de 11,11 pontos para os 400 s nadados. Uma média global que inclui pausas pode produzir outra estimativa. A precisão depende dos dados disponíveis.

Para a atividade realizada, se faltar CSS ou ritmo confiável, o sistema tenta a estimativa cardíaca com FC e LTHR disponíveis. O perfil possui uma única LTHR. Confira sua aplicabilidade à modalidade. Sem referência utilizável, a carga permanece indisponível. A PSE não é convertida em pontos. Esta estimativa não foi validada experimentalmente.
