# Avaliações de aptidão: registro, sugestões e testes agendados

O painel de aptidão reúne três decisões diferentes: registrar um resultado conhecido, revisar uma estimativa calculada a partir de atividades e agendar uma avaliação. **Agendar um teste não cria um resultado e uma sugestão do algoritmo não se torna avaliação vigente sem confirmação do responsável pela prescrição.**

Uma avaliação dentro do prazo configurado está **atualizada administrativamente**. Isso não demonstra, por si só, qualidade do protocolo, esforço máximo ou validade fisiológica. O prazo padrão de 84 dias é uma configuração do Cadencia. O treinador deve considerar método, contexto e evolução do atleta.

## Registro e procedência

O valor deve conservar métrica, unidade, data do desempenho, método, entradas do cálculo, observações e autor. Uma estimativa aceita precisa continuar identificada como estimativa. A data de aceitação não substitui a data da atividade que fundamenta o valor.

Um novo resultado acrescenta uma avaliação ao histórico. Não deve reescrever avaliações anteriores, a prescrição publicada ou os valores de referência guardados com aquela publicação. Resultados manuais de laboratório, de protocolos externos ou de julgamento profissional devem indicar essa origem nas observações.

## Protocolos do catálogo

Os procedimentos abaixo são opções para seleção e supervisão pelo treinador. Não representam uma recomendação automática de que todo atleta realize esforço máximo. Aquecimento, condições, recuperação e familiarização precisam ser adequados ao atleta; registre as adaptações para que avaliações futuras sejam comparáveis.

| Modalidade | Parâmetro | Procedimento e dado a registrar | Interpretação |
|---|---|---|---|
| Corrida | VDOT | Contrarrelógio de 5 km em percurso medido; registrar distância e tempo total, sem excluir pausas. | Índice de desempenho calculado; não é VO₂máx medido. A orientação V.O2 aceita prova ou contrarrelógio recente e representativo de 1.500 m à maratona [1]. |
| Ciclismo | FTP | Contrarrelógio contínuo de 20 minutos, com potência confiável; registrar a potência média do esforço. | Aproximação de 95% dessa média. O fator depende do protocolo e do atleta; FTP não deve ser intercambiado com CP ou lactato medido [2]. |
| Ciclismo | CP | Três contrarrelógios de 12, 7 e 3 minutos, com 30 minutos de repouso passivo entre esforços na variante publicada; registrar a potência média de cada um. | O Cadencia ajusta trabalho–tempo. O estudo citado comparou modelos e selecionou potência–inverso do tempo; o cálculo do aplicativo não é reprodução exata daquele ajuste [2]. |
| Corrida | CS | Três contrarrelógios de 12, 7 e 3 minutos em pista medida, com 60 minutos de repouso passivo entre esforços na variante publicada; registrar cada distância. | O Cadencia ajusta distância–tempo. O artigo usou velocidade–inverso do tempo. Manter protocolo e modelo nas comparações; mudar as durações pode alterar a estimativa [3]. |
| Corrida | LTP | Contrarrelógio solo de 30 minutos; registrar o ritmo médio de **todo o esforço** em segundos/km. | Aproximação de ritmo funcional de limiar segundo o procedimento de Friel, não medida de lactato [4]. |
| Corrida | LTHR | Contrarrelógio solo de 30 minutos; marcar uma volta após 10 minutos e registrar a FC média dos **20 minutos finais**. | Aproximação de campo, específica da modalidade. O esforço abrange todos os 30 minutos; os primeiros dez não são aquecimento [5]. O catálogo está limitado à corrida porque o perfil ainda mantém uma única referência LTHR. |

Os testes CP/CS são conjuntos de esforços, não apenas a soma de seus minutos intensos: o agendamento precisa considerar as recuperações, além de aquecimento e volta à calma. Não confundir três contrarrelógios com o protocolo distinto de três minutos *all-out*.

As instruções e os links do protocolo permanecem disponíveis ao abrir o compromisso no calendário. Depois do teste, o resultado precisa ser registrado/revisado; a chegada da data agendada não comprova que ele foi executado.

## Estimativas extraídas das atividades

As atividades servem como evidências para uma sugestão revisável. A implementação atual oferece candidatos de **VDOT e FTP**, considerando os últimos **56 dias**. Cada modalidade exige pelo menos **três sessões com dez minutos ou mais em dias distintos**. São aceitos registros locais e arquivos enviados ao Cadencia; as atividades recebidas por integrações externas ficam excluídas deste fluxo para não criar avaliações permanentes a partir de dados sujeitos a regras específicas de privacidade e remoção.

A quantidade de sessões, isoladamente, não comprova esforço máximo. Pausas, blocos recuperativos, inclinação, vento, medição incorreta e exercícios submáximos podem tornar uma entrada inadequada. O treinador precisa confirmar o caráter máximo e as condições do esforço, aceitar as limitações e registrar uma justificativa. A API recalcula a sugestão ao confirmar; se a evidência mudou ou deixou de atender aos critérios, exige uma nova revisão.

Regras de interpretação para as sugestões disponíveis:

- **VDOT:** os candidatos usam tempo e distância de blocos de esforço ou, quando não existem blocos, da atividade completa. A distância deve estar entre 1.500 m e 42.195 m. Um trecho de treino fácil não deve ser tratado como resultado de prova somente por conter distância suficiente. O treinador confirma continuidade, representatividade e condições antes de aceitar.
- **FTP:** 95% da potência média de um bloco de exatamente 20 minutos é um candidato, não uma detecção de limiar fisiológico. Uma atividade completa de exatamente 20 minutos também pode fornecer essa entrada se não houver blocos. Não se usa potência normalizada nem a média de treinos mais longos como substituto.
- **FC e LTP:** LTHR e LTP não são inferidos automaticamente das sessões usuais. Exigem registro manual fundamentado ou teste específico. Para LTHR, não se usa FC máxima nem fórmula por idade.
- **CS/CP:** não há sugestões automáticas dessas métricas neste fluxo. O treinador pode agendar o protocolo ou inserir avaliação conhecida. A existência de uma curva que se ajusta aos pontos não comprova que eles representam esforços máximos; o ajuste exato de dois pontos tampouco valida o protocolo.

Entre as entradas elegíveis de cada métrica, o algoritmo apresenta o maior valor calculado para revisão. Isso não implica que a maior estimativa seja sempre a mais representativa. Distância identificada como estimada, ritmo marcado como não confiável, interrupções explícitas e lacunas maiores que 60 segundos entre amostras impedem a sugestão. A evidência mantém a atividade, sua versão, o bloco e a data; uma avaliação mais recente não é substituída por uma sugestão antiga.

O mínimo de sessões empregado pelo software é uma regra de triagem do produto, **não um critério científico universal**. Um estudo com 23 corredores recreacionais investigou CS e potência crítica de corrida a partir dos melhores trechos de 3, 7 e 12 minutos em seis semanas de treino habitual. Esse resultado sustenta a investigação de estimativas com dados detalhados, mas não valida qualquer fórmula aplicada a três sessões nem a conversão de FC em limiar [6].

O algoritmo deve explicar a indisponibilidade quando faltarem dados, em vez de apresentar zero ou inventar uma avaliação. A confirmação humana registra a interpretação do treinador; não transforma o método de campo em medição laboratorial.

## Modalidades e limites atuais

`VDOT`, `CS` e `LTP` são referências de corrida no modelo atual; `FTP` e `CP`, de ciclismo. As modalidades são registradas no agendamento para evitar confusão.

O campo legado `LTHR` representa uma única referência no perfil. A FC de limiar de corrida e ciclismo pode ser diferente: mantenha a modalidade nas observações e confira a aplicação antes de trocar essa referência. Por essa razão, o catálogo oferece o teste de LTHR somente para corrida. Essa limitação não deve ser interpretada como equivalência entre as modalidades [4].

A disponibilidade de natação e musculação no calendário não cria automaticamente métricas de aptidão dessas modalidades. Registre a CSS manualmente em minutos e segundos por 100 m, com a origem e a data da avaliação. Ela possui histórico e prazo de reavaliação próprios, separados da CS de corrida. O sistema ainda não calcula CSS a partir de um protocolo agendado. A força máxima por exercício (1RM) continua sem campo específico.

## Referências

Fontes originais ou documentação dos autores consultadas em 4 de dezembro de 2026:

1. **V.O2.** [Adjusting Your Training Paces On V.O2](https://support.vdoto2.com/2022/03/adjusting-your-training-paces-on-v-o2/). Orientação oficial para atualização do índice com resultado recente e representativo.
2. **Karsten, B. et al.** Relationship Between the Critical Power Test and a 20-min Functional Threshold Power Test in Cycling. *Frontiers in Physiology*, 2021, 11:613151. [DOI: 10.3389/fphys.2020.613151](https://www.frontiersin.org/journals/physiology/articles/10.3389/fphys.2020.613151/full).
3. **Triska, C. et al.** Different durations within the method of best practice affect the parameters of the speed-duration relationship. *European Journal of Sport Science*, 2018, 18(3):332–340. [DOI: 10.1080/17461391.2017.1418025](https://pubmed.ncbi.nlm.nih.gov/29334328/).
4. **Friel, J.** [Joe Friel’s Quick Guide to Setting Zones](https://www.trainingpeaks.com/learn/articles/joe-friel-s-quick-guide-to-setting-zones/). Procedimentos autorais de campo; seção específica de ritmo usa todos os 30 minutos.
5. **Friel, J.** [Determining your LTHR](https://joefrieltraining.com/determining-your-lthr/). Fonte do procedimento solo e da janela de FC dos 20 minutos finais.
6. **Hunter, B.; Ledger, A.; Muniz-Pumares, D.** Remote Determination of Critical Speed and Critical Power in Recreational Runners. *International Journal of Sports Physiology and Performance*, 2023, 18(12):1449–1456. [DOI: 10.1123/ijspp.2023-0276](https://pubmed.ncbi.nlm.nih.gov/37888148/).

As equações existentes, unidades e avisos do ajuste estão em [METODOLOGIA_APTIDAO.md](METODOLOGIA_APTIDAO.md).
