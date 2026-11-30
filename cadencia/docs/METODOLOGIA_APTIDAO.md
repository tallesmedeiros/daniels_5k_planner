# Aptidão, intensidades e carga planejada no Cadência

Versão do método: `normalized-block-load-v1`. Implementação: `public/fitness.mjs`. Classificação da biblioteca: `public/catalog.mjs`. Verificação numérica: `node --test tests/fitness.test.mjs`.

Este documento distingue avaliações registradas, estimativas derivadas dos resultados do atleta e decisões de prescrição do treinador. A carga representa a sessão **planejada**. Não mede a sessão executada, a resposta fisiológica individual, fadiga acumulada ou adaptação futura.

## 1. Métricas separadas e procedência

| Identificador | Métrica | Unidade armazenada | Entrada calculada disponível |
|---|---|---|---|
| `VDOT` | Índice de desempenho de corrida | pontos | Distância e tempo de prova |
| `CS` | Velocidade crítica | m/s | Tempos e distâncias de pelo menos dois esforços |
| `CP` | Potência crítica de ciclismo | W | Tempos e potências médias de pelo menos dois esforços |
| `FTP` | Potência de limiar funcional de ciclismo | W | Potência média de 20 minutos, com fator configurável |

Todas também aceitam registro manual. A aplicação deve conservar data da avaliação, autor, método, entradas e observações no histórico. Alterar uma avaliação por observação de melhora deve gerar um novo registro; não muda o significado do método empregado. Uma atualização manual não significa que um novo teste foi realizado.

VDOT é tratado como índice de desempenho. Não é apresentado como VO₂máx medido. CP e FTP são referências distintas: o estudo de Karsten e colaboradores encontrou diferenças individuais suficientes para desaconselhar o uso intercambiável [4]. A aplicação não copia uma métrica para a outra nem usa CP como substituto silencioso de FTP.

## 2. VDOT por resultado de prova

Para distância \(d\), em metros, e tempo \(t\), em minutos:

\[
v=\frac{d}{t},\qquad
C(v)=-4{,}60+0{,}182258v+0{,}000104v^2,
\]

\[
f(t)=0{,}8+0{,}1894393e^{-0{,}012778t}
          +0{,}2989558e^{-0{,}1932605t},
\qquad \widehat{VDOT}=\frac{C(v)}{f(t)}.
\]

A aproximação Daniels–Gilbert já empregada pelo gerador Python deste projeto foi preservada. Os coeficientes também estão descritos no método de um estudo primário disponível no repositório do CDC [2]. Um resultado de 5.000 m em 20 minutos produz aproximadamente **49,8062 pontos**.

A entrada da API é `raceTimeSeconds`; a conversão para minutos ocorre internamente. O sistema limita essa estimativa a provas entre 1.500 m e 42.195 m e rejeita resultados numericamente incompatíveis com os limites da aplicação. O resultado deve representar o desempenho atual: percurso, clima, esforço e condições do atleta afetam sua interpretação. A orientação oficial do V.O2 recomenda resultado recente e representativo nessa faixa de distâncias [1].

### Conversão aproximada para zonas de corrida

O sistema inverte \(C(v)\) para encontrar a velocidade correspondente a uma fração \(q\) do VDOT:

\[
v(q)=\frac{-0{,}182258+\sqrt{0{,}182258^2+
4(0{,}000104)(4{,}60+q\cdot VDOT)}}{2(0{,}000104)}.
\]

Esse resultado está em m/min; é convertido para m/s no cálculo. O ritmo é \(1.000/v\), em segundos por quilômetro, quando \(v\) está em m/s.

| Zona | Significado usado na interface | Fração aproximada \(q\) |
|---|---|---:|
| E | Leve | 0,715 |
| M | Ritmo de maratona | 0,850 |
| T | Limiar | 0,900 |
| I | Intervalado | 0,985 |
| R | Repetições | 1,075 |

Esses são **coeficientes simplificados do projeto**, não uma reprodução das tabelas oficiais V.O2 nem uma validação individual de zonas. A referência do cálculo de carga por VDOT é a velocidade da zona T calculada acima. O treinador pode prescrever ritmo diretamente para evitar depender da conversão de uma zona genérica.

## 3. Velocidade crítica e potência crítica

O modelo de dois parâmetros é ajustado por mínimos quadrados ordinários:

\[
d_i=CS\,t_i+D',\qquad
W_i=CP\,t_i+W',\qquad W_i=P_i\,t_i.
\]

No primeiro modelo, \(d_i\) é a distância em metros e \(t_i\) o tempo em segundos. A inclinação é a CS em m/s; o intercepto \(D'\), em metros. No segundo, \(P_i\) é a potência média em watts e \(W_i\) o trabalho em joules. A inclinação é a CP em watts; \(W'\) é expresso em joules.

O ajuste implementado é linear distância–tempo ou trabalho–tempo. Modelos alternativos e escolhas de ajuste podem produzir resultados diferentes; a comparação longitudinal deve manter o método e um protocolo coerentes, como discutido no estudo de Patoz e colaboradores [3]. A implementação não infere que os esforços foram máximos; essa informação exige supervisão e registro pelo treinador.

Regras computacionais:

- De 2 a 20 esforços, com durações distintas de 30 a 7.200 segundos.
- Distância/trabalho total crescente e velocidade/potência média decrescente com a duração.
- Inclinação positiva, intercepto positivo e inclinação abaixo de todas as intensidades médias dos esforços.
- Com dois esforços, o ajuste é exato por construção; o aviso explica que isso não demonstra qualidade independente.
- Com três ou mais esforços e \(R^2<0{,}98\), aparece aviso para revisão. O limiar 0,98 é uma regra de triagem do software, não um critério universal de validade fisiológica.
- Esforços fora de 2–20 minutos geram aviso de adequação do protocolo; os limites mais amplos da entrada não são recomendação de teste.

Exemplos para conferir unidades:

| Métrica | Esforços | Estimativa | Intercepto |
|---|---|---:|---:|
| CS | 900 m em 180 s; 2.700 m em 600 s | 4,285714 m/s | 128,571429 m |
| CP | 400 W durante 180 s; 300 W durante 600 s | 257,142857 W | 25.714,285714 J |

## 4. FTP estimado por 20 minutos

\[
\widehat{FTP}=k\,\overline{P}_{20\mathrm{min}},\qquad k=0{,}95\text{ por padrão}.
\]

A conversão de 95% é documentada pelo TrainingPeaks [5] e foi empregada no estudo comparativo de CP/FTP [4]. Trata-se de uma aproximação dependente do protocolo e do atleta, não de uma identidade fisiológica. A API aceita fator explícito entre 0,80 e 1,00 e o registra nos detalhes da avaliação. Um teste com média de 300 W e fator 0,95 resulta em **285 W**. Uma avaliação manual permite registrar um valor obtido por outro protocolo, mantendo sua procedência.

## 5. Carga planejada por blocos

Para cada bloco \(b\), considera-se sua duração prevista \(h_b\), em horas, a intensidade prescrita \(I_b\) e a referência individual \(I_{ref}\):

\[
L=100\sum_b h_b\left(\frac{I_b}{I_{ref}}\right)^2.
\]

O sistema chama o resultado de **pontos de carga planejada**. A equação é uma normalização transparente escolhida para este produto. Ela não implementa TSS/rTSS: não há série temporal de potência, potência normalizada, correção de inclinação ou reprodução de algoritmo proprietário. A documentação oficial de TSS descreve variáveis que não estão disponíveis neste planejador [6].

| Modalidade e referência selecionada | \(I_b\) | \(I_{ref}\) |
|---|---|---|
| Corrida por VDOT | Velocidade prescrita ou derivada da zona | Velocidade T aproximada pelo VDOT |
| Corrida por CS | Velocidade prescrita ou derivada da zona | CS registrada |
| Ciclismo por FTP | Potência prescrita ou derivada da zona | FTP registrado |
| Ciclismo por CP | Potência prescrita ou derivada da zona | CP registrada |

Uma hora a 240 W com FTP de 300 W produz \(100(240/300)^2=64\) pontos. Mantida a mesma sessão, um FTP de 320 W produz 56,25 pontos. Uma prescrição relativa de 80% do FTP mantém 64 pontos por hora quando o FTP muda, pois a potência-alvo absoluta muda com ele. Essa diferença entre prescrição absoluta e relativa é intencional.

Os pontos de referências ou modalidades diferentes não devem ser tratados como equivalentes fisiológicos. Ao trocar a base de cálculo, a comparação histórica exige considerar essa mudança. A aplicação deve apresentar qual referência e qual avaliação foram utilizadas e conservar o resultado da versão publicada quando aplicável.

### Conversões e pressupostos explícitos

- Blocos por tempo usam a duração informada. Blocos de corrida por distância usam \(t=d/v\).
- Faixas de ritmo usam o ponto médio em segundos por quilômetro antes da conversão em velocidade. Faixas de potência ou percentual usam sua média aritmética.
- Cada bloco novo pode ter prescrição própria; aquecimento e desaquecimento explícitos não são substituídos por uma zona padrão.
- Recuperações de intervalos são estimadas em zona E. Sem recuperação após a última repetição, são \(n-1\) pausas; com recuperação final, são \(n\). Recuperação explicitamente igual a zero não acrescenta tempo.
- Na estrutura personalizada antiga, aquecimento, recuperação e desaquecimento são estimados em E. O resultado contém aviso desses pressupostos.
- Modelos originais da biblioteca preservam a zona de cada segmento, inclusive a zona de recuperação.
- Na base CS, E/M/T/I/R usam respectivamente 0,75/0,90/1,00/1,08/1,18 da CS. Nas bases FTP e CP usam 0,65/0,85/1,00/1,10/1,30 da referência escolhida. São coeficientes de projeto para estimativa; os mesmos multiplicadores de CP e FTP não tornam as referências intercambiáveis.
- Percentuais de potência exigem a indicação `FTP` ou `CP`. Uma sessão com percentuais de ambas as bases é recusada pelo estimador, para evitar mistura implícita.

### Quando a carga fica indisponível

Não se devolve zero como se fosse uma carga medida quando faltam dados. O retorno é `available: false`, `points: null` e uma explicação quando:

- A avaliação selecionada não existe, está fora dos limites ou tem data inválida/futura.
- Algum bloco usa apenas frequência cardíaca ou PSE, sem velocidade/potência inferível.
- Há ciclismo por distância sem duração: potência, isoladamente, não determina velocidade.
- Blocos, unidades, faixas ou referências são incoerentes.

Quando qualquer bloco impede o cálculo, a sessão inteira fica indisponível; o sistema não exibe um total parcial como se fosse completo. Avaliação antiga gera aviso de reavaliação, mas não invalida numericamente o cálculo.

## 6. Prazo de reavaliação e consistência das entradas

O padrão é **12 semanas (84 dias)**, ajustável de 1 a 730 dias. É uma configuração administrativa inicial definida para o sistema, não uma recomendação universal de frequência de testes. O treinador deve ajustá-la ao planejamento e ao método de avaliação. A data de vencimento é a data da avaliação acrescida do prazo; ao atingir essa data, o estado passa de `current` para `due`.

Datas de avaliação seguem `AAAA-MM-DD`, validadas como datas reais. O dia atual é determinado no fuso `America/Sao_Paulo`, o mesmo usado na validação de datas futuras do servidor. O alerta muda à meia-noite local; não é antecipado pela mudança de dia em UTC. Depois de identificar as datas locais, a diferença é calculada em dias de calendário, sem depender da quantidade de horas de cada dia. Datas futuras, 31 de novembro ou 29 de fevereiro em ano não bissexto são inválidas. O módulo rejeita números não finitos, valores textuais que parecem números, métricas desconhecidas e resultados fora dos limites operacionais abaixo.

| Métrica | Intervalo numérico aceito |
|---|---:|
| VDOT | 5–150 pontos |
| CS | 0,1–15 m/s |
| FTP | 1–2.000 W |
| CP | 1–2.000 W |

Esses limites impedem entradas evidentemente inadequadas para o software; não constituem validação clínica ou garantia de que um resultado individual está correto.

## 7. Tipos e níveis das sessões

Os 166 modelos originais recebem metadados sem alterar seus blocos. A biblioteca oferece os tipos `easy`, `long`, `tempo`, `interval`, `fartlek` e `repetition`, apresentados em português. A classificação usa título, descrição, fase, zonas e estrutura dos segmentos. Fartlek considera alternância descrita ou estrutura com múltiplas zonas; zonas R/I/T indicam respectivamente repetições, intervalados e limiar quando não há identificação mais específica.

Os níveis são rótulos editoriais iniciais:

- Leves com parte principal até 50 minutos e 8 km: iniciante, intermediário e avançado.
- Longos com parte principal até 60 minutos e 10 km: os três níveis, com indicação de adaptação ao histórico.
- Pelo menos 8 km de qualidade, 18 km totais, 90 minutos ou 16 repetições na parte principal: avançado.
- Demais sessões: intermediário e avançado.

Somente as medidas efetivamente prescritas são usadas. Uma distância não é convertida em minutos para classificação; os limites são heurísticos e não avaliam tolerância individual. Para duração e distância mistas, cada medida é acumulada em sua unidade. Os rótulos não substituem a seleção e a adaptação do treinador.

Cada sessão expõe `rationale` e `classificationSource: 'heuristic-v1'`. Metadados explícitos e válidos do autor são preservados. O treinador pode personalizar a sessão e seus níveis na biblioteca individual do aluno, sem modificar o modelo global.

## 8. Contrato técnico resumido

```js
calculateAssessment({ metric, method, value, efforts,
  raceDistanceMeters, raceTimeSeconds, meanPower20min, factor });
// { metric, value, unit, method, details: { warnings, ... } }

assessmentStatus({ assessedAt }, { now: new Date(), reviewDays: 84 });
// { status: 'missing' | 'invalid' | 'current' | 'due',
//   ageDays, reviewDays, dueAt }

estimateSessionLoad(session, {
  VDOT: { value: 50, assessedAt: '2026-11-30' },
  FTP: { value: 300, assessedAt: '2026-11-30' }
}, { template, runBasis: 'VDOT', bikeBasis: 'FTP' });
// { available, points, durationMinutes, basis, method,
//   referenceValue?, referenceIntensity?, blocks, warnings, reason? }
```

Métodos públicos principais: `manual`, `race` para VDOT, `critical` para CS/CP e `ftp20` para FTP. `calculateAssessment` lança erro com `status: 422` para entrada inválida; `estimateSessionLoad` retorna indisponibilidade com motivo. Os resultados de avaliação são arredondados a seis casas decimais; os totais de carga e duração, a duas. O servidor deve recalcular avaliações e cargas a partir das entradas validadas, sem confiar em totais enviados pelo navegador.

## Referências consultadas

1. V.O2. **Adjusting Your Training Paces On V.O2**. Orientação oficial sobre resultado recente, alteração manual e condições do desempenho. https://support.vdoto2.com/2022/03/adjusting-your-training-paces-on-v-o2/
2. Lan, F.-Y. et al. **A Mediterranean Lifestyle Is Associated With Lower Hypertension Prevalence and Better Aerobic Capacity Among New England Firefighter Recruits**. *Journal of Occupational and Environmental Medicine*, 62(7), 466–471, 2020. Método que explicita os coeficientes usados na estimativa por tempo de corrida; não valida as zonas particulares deste sistema. https://stacks.cdc.gov/view/cdc/99827/cdc_99827_DS1.pdf
3. Patoz, A. et al. **Critical speed estimated by statistically appropriate fitting procedures**. *European Journal of Applied Physiology*, 2021. DOI: 10.1007/s00421-021-04675-8. https://pmc.ncbi.nlm.nih.gov/articles/PMC8192409/
4. Karsten, B. et al. **Relationship Between the Critical Power Test and a 20-min Functional Threshold Power Test in Cycling**. *Frontiers in Physiology*, 2021. DOI: 10.3389/fphys.2020.613151. https://pubmed.ncbi.nlm.nih.gov/33551839/
5. TrainingPeaks. **How to Calculate Threshold Values for Power, Heart Rate, or Pace**. Documentação oficial. https://help.trainingpeaks.com/hc/en-us/articles/204071934-How-to-Calculate-Threshold-Values-for-Power-Heart-Rate-or-Pace
6. Friel, J. / TrainingPeaks. **Estimating Training Stress Score (TSS)**. Documentação das variáveis de TSS, citada para distinguir esse indicador da carga planejada aqui implementada. https://www.trainingpeaks.com/learn/articles/estimating-training-stress-score-tss/
