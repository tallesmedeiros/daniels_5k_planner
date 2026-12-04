# Índice de aderência à prescrição

O Cadencia confronta a atividade realizada com a **prescrição congelada na publicação do planejamento**. O resultado `adherence-v1` é um índice de concordância de 0 a 100, acompanhado de componentes, cobertura de dados e limitações. Não é uma correlação de Pearson, uma medida clínica, uma previsão de desempenho nem um modelo validado de resposta fisiológica.

## Significado do resultado

- **100:** todos os alvos comparáveis e observáveis concordam com a prescrição, dentro das faixas explicitamente prescritas e da resolução disponível dos blocos/amostras.
- **0:** atividade de modalidade diferente, sessão explicitamente registrada como não realizada, ou discrepância máxima em todos os componentes observáveis. Coincidências reais de duração ou distância podem produzir uma nota intermediária mesmo quando outros aspectos foram muito diferentes.
- **Sem dados:** nenhuma atividade, vínculo excluído/indisponível, estrutura inválida ou ausência completa de medidas comparáveis. Ausência de informação não é execução zero.
- **Parcial:** há componentes sem dados, cobertura temporal incompleta ou apenas médias agregadas de intensidade. A nota utiliza os componentes observáveis e fica limitada a 99. Não equivale a verificar toda a sessão.

A cobertura numérica mede a proporção ponderada dos canais/trechos verificáveis. A confiança também considera a resolução: uma atividade com duração, distância e ritmo médio pode ter cobertura numérica de 100%, mas permanece **parcial**, pois a média não descreve as oscilações internas. Não se deve comparar uma nota parcial com uma completa sem considerar essa diferença.

## Componentes e pesos

| Componente | Peso | Quando é aplicável |
|---|---:|---|
| Tempo total | 20 | Todos os trechos têm duração prescrita ou inferível pela distância e faixa de ritmo. |
| Distância total | 15 | Todos os trechos têm distância prescrita ou inferível pela duração e faixa de ritmo. |
| Ritmo por trecho | 25 | Há faixa de ritmo explícita ou alvo por zona congelado na publicação. |
| FC por trecho | 15 | Há faixa de FC explícita ou alvo de FC congelado. |
| Estímulos e sequência | 15 | Há intervalos ou múltiplos trechos estruturados. |
| Pausas programadas | 10 | A prescrição inclui recuperações. |
| Intensidade não comparável | 25 | Há PSE, potência ou zona sem canal/alvo suportado por esta versão; aparece indisponível, reduzindo cobertura. |

Os pesos não são percentuais fixos e são normalizados conforme os componentes aplicáveis. A FC não é inventada a partir do ritmo; ter uma FC registrada não cria um alvo cardíaco que o treinador não prescreveu. A versão atual atende prioritariamente à corrida. Treinos de força com PSE e ciclismo com potência continuam visíveis, mas a intensidade correspondente é marcada como não comparável por este índice.

Um subtotal de distância ou duração não é apresentado como meta de toda a sessão. Quando faltam alvos para completar o total, esse componente é omitido; as medidas prescritas de cada trecho continuam sendo confrontadas na análise de sequência. Os mesmos dados podem informar mais de uma dimensão (por exemplo, duração total e duração dos estímulos); isso é intencional e deve ser considerado ao interpretar o índice.

## Fórmula

Para uma medida observada \(x\) e uma faixa prescrita \([a,b]\), encontra-se o ponto mais próximo \(t=\min(b,\max(a,x))\). A concordância é:

\[
q(x;[a,b],\tau)=\max\left(0,1-\frac{|x-t|}{\tau t}\right).
\]

Um valor dentro da faixa recebe concordância 1. Fora dela, a nota diminui linearmente até zero. A tolerância de discrepância máxima \(\tau\) é 0,50 para duração/distância e 0,30 para ritmo/FC. Esses parâmetros são escolhas de engenharia transparentes, não limiares fisiológicos validados. Um ritmo mais rápido ou uma FC maior que a faixa também reduzem a nota; excesso não é automaticamente melhor execução.

Cada componente possui concordância \(q_j\), peso \(w_j\) e cobertura observada \(c_j\in[0,1]\). A nota e a cobertura são:

\[
S=100\frac{\sum_j w_jc_jq_j}{\sum_jw_jc_j},\qquad
C=100\frac{\sum_jw_jc_j}{\sum_jw_j}.
\]

Se o denominador observado for zero, a nota fica indisponível. Componentes sem dados não recebem uma penalidade fictícia de zero. A nota é exibida com uma casa decimal; o arredondamento nunca transforma um resultado imperfeito em 100. Notas parciais são limitadas a 99.

## Intervalos, pausas e ordem

As repetições são expandidas em ordem cronológica: estímulo → recuperação → estímulo. Não se agrupam todos os estímulos antes de todas as pausas. A opção de incluir ou excluir a última recuperação e a recuperação explicitamente igual a zero são preservadas, tanto para modelos atuais quanto para prescrições antigas.

Quando a atividade contém blocos explicitamente identificados (`work`, `recovery`, `warmup`, `cooldown`), um alinhamento sequencial associa blocos compatíveis. Blocos faltantes e adicionais reduzem a concordância; alterar a ordem não conserva automaticamente a nota. A dose de cada trecho confronta duração e/ou distância. Identificadores de voltas automáticas não são tratados como uma declaração de repetições.

Quando há amostras temporais, a análise percorre a série na ordem prescrita. Um trecho por tempo usa seu intervalo temporal; um trecho por distância avança até atingir a distância acumulada correspondente. O ritmo e a FC são confrontados ao longo das amostras de cada trecho, ponderados pelo tempo. Assim, uma corrida constante não é equivalente a um intervalado apenas por ter o mesmo tempo e distância totais.

Uma recuperação personalizada possui duração/distância, mas não necessariamente uma intensidade explícita. O ritmo leve usado para estimar TSS é uma suposição do modelo de carga e **não se torna um alvo da pausa**. Portanto, uma recuperação parada pode estar correta. Com blocos identificados, verifica-se a dose da recuperação; com amostras sem identificação, uma redução de velocidade em relação ao estímulo anterior serve como evidência estrutural: redução de 10% ou mais recebe concordância integral, redução menor recebe valor proporcional e ausência de redução recebe zero. Essa inferência é explicada no resultado e não substitui uma marcação explícita das voltas.

Somente médias gerais de uma atividade intervalada não permitem verificar a sequência, os estímulos e as pausas. Nesse caso, esses componentes ficam indisponíveis, mesmo quando os totais coincidem exatamente.

## Qualidade e procedência dos dados

- A FC é confrontada somente onde existe um alvo e o canal está disponível. A inércia da FC em intervalos curtos, o atraso do sensor e erros de medição podem reduzir a concordância; a interpretação final permanece com o treinador.
- O ritmo usa distância por tempo decorrido. Pausas preservam o tempo decorrido; tempo em movimento não substitui silenciosamente esse intervalo.
- Lacunas entre amostras maiores que 60 segundos, ou explicitamente marcadas como descontinuidade de gravação (`gapBefore`), não são preenchidas com ritmo/FC inventados. Mesmo uma lacuna curta entre segmentos não comprova que o atleta ficou parado. O tempo permanece no registro e a cobertura dos canais diminui.
- Medidas redundantes incompatíveis não podem produzir uma nota perfeita: a análise rejeita discrepância entre distância medida do bloco e seu ritmo superior a 1%, e entre a soma completa das distâncias dos blocos e o total superior ao maior valor entre 5 m e 1%.
- Um bloco com distância zero não recebe um ritmo positivo apenas porque esse ritmo foi informado em outro campo.
- Zonas utilizam os alvos congelados na publicação, nunca as avaliações atuais do atleta. Alterar o limiar posteriormente não reescreve a prescrição analisada.
- Atividades associadas são concatenadas na ordem fornecida pelo servidor; tempos entre arquivos separados não são inventados.
- O módulo limita cada análise a 50 atividades, 200 mil amostras no total, 20 mil por atividade e 10 mil trechos prescritos. O alinhamento de blocos tem limite de 2 milhões de células; acima disso utiliza a sequência temporal disponível.

## Faixas visuais

| Índice | Classificação | Cor |
|---|---|---|
| 0 a menor que 40 | Muito baixa | Vermelho `#b42318` |
| 40 a menor que 60 | Baixa | Laranja `#b54708` |
| 60 a menor que 80 | Moderada | Ocre `#8b6508` |
| 80 a menor que 90 | Alta | Verde `#267848` |
| 90 a 100 | Muito alta | Verde escuro `#146647` |
| Sem nota | Sem dados | Cinza `#667085` |

Os rótulos e valores acompanham as cores, para que a leitura não dependa apenas da percepção cromática. As cores descrevem concordância com a prescrição, não a qualidade absoluta do treino ou o estado de saúde do atleta.

## Resumos do treinador

Os resumos semanais e mensais usam a nota de cada sessão individual. Sessões sem análise não entram como zero na média; devem aparecer na contagem de pendências. Uma sessão explicitamente não realizada entra com nota zero. Notas parciais são identificadas e a cobertura média acompanha o resultado, para não esconder falta de dados atrás de uma média elevada. Publicações históricas não devem duplicar a mesma sessão no período atual.

Consulte os detalhes e os dados originais ao revisar uma nota. Condições ambientais, terreno, tráfego, sintomas, ajustes deliberados do treinador e variações de medição não são inferidos automaticamente por esta versão.
