# Cadencia Studio 3 — atividades, TSS e evolução da carga

A tela **Carga e evolução** reúne atividades realizadas, carga diária e gráficos de ATL, CTL e TSB. Ela pode ser utilizada mesmo sem um plano cadastrado. O histórico de atividades e a projeção de treinos futuros são apresentados separadamente.

Os fluxos de cadastro, conexão com treinador, disponibilidade e biblioteca continuam descritos em [FLUXOS_V2.md](FLUXOS_V2.md). Para as fórmulas, hipóteses e referências dos novos cálculos, consulte [METODOLOGIA_CARGA.md](METODOLOGIA_CARGA.md).

## 1. Registrar os limiares do atleta

No perfil do atleta, registre as avaliações com sua data e justificativa. O treinador responsável pode atualizar os valores; o atleta sem treinador também pode manter suas próprias avaliações. Um atleta vinculado continua podendo registrar as atividades realizadas, mas a gestão dos limiares cabe ao treinador.

| Referência | Campo e unidade | Uso no novo cálculo |
|---|---|---|
| LTP | Ritmo de limiar da corrida, em min:seg/km na interface. | Comparar o ritmo da corrida com o ritmo de limiar. |
| LTHR | Frequência cardíaca de limiar, em bpm. | Estimar carga por frequência cardíaca na corrida, musculação e outras atividades. |
| FTP | Potência de limiar funcional, em watts. | Calcular TSS de ciclismo com potência normalizada ou estimar pela potência média. |

LTP e LTHR são registros manuais. O sistema não transforma automaticamente VDOT ou velocidade crítica em um LTP avaliado, nem utiliza potência crítica no lugar de FTP para o novo TSS. As quatro métricas anteriores permanecem disponíveis no perfil e no histórico.

O prazo inicial de reavaliação continua em **84 dias**, configurável para cada métrica. Ele é uma configuração do sistema, não uma periodicidade universal de testes.

## 2. Registrar uma atividade realizada

1. Abra **Carga e evolução** para o atleta desejado.
2. Escolha registrar uma atividade.
3. Informe nome, data, modalidade e duração.
4. Preencha os dados de intensidade disponíveis, conforme a tabela abaixo.
5. Confira o método, o resultado e eventuais avisos antes de salvar.
6. Confirme que a atividade aparece na lista e na carga diária correspondente.

| Modalidade | Dados de intensidade | Método escolhido |
|---|---|---|
| Corrida com ritmo utilizável | Ritmo e LTP. | TSS estimado por ritmo. |
| Corrida sem ritmo utilizável | Frequência cardíaca e LTHR. | TSS estimado por frequência cardíaca, com indicação do motivo da alternativa. |
| Ciclismo | Potência normalizada (NP) e FTP. | TSS pela fórmula de potência normalizada. |
| Ciclismo sem NP | Potência média e FTP. | TSS estimado; a potência média não é apresentada como NP. |
| Musculação | Frequência cardíaca e LTHR. | TSS estimado por frequência cardíaca. |
| Outras modalidades | Frequência cardíaca e LTHR. | TSS estimado por frequência cardíaca. |

Na corrida, marque o ritmo como não confiável quando os dados não forem utilizáveis para o cálculo. Se houver frequência cardíaca e LTHR suficientes, toda a atividade usa o método por frequência cardíaca. O sistema não mistura silenciosamente os métodos de ritmo e frequência cardíaca em diferentes trechos da mesma atividade.

No ciclismo, a potência normalizada tem preferência sobre a média quando ambas são informadas. Sem FTP ou sem dados de potência suficientes, a carga fica indisponível; não há substituição automática por CP ou frequência cardíaca.

O registro deve corresponder a uma data já ocorrida; a validação utiliza a data corrente de São Paulo. Atividades futuras pertencem ao planejamento. É possível salvar uma atividade sem todos os dados necessários ao cálculo: ela fica registrada com a carga indisponível e o motivo visível.

Atleta e treinador responsável podem registrar, corrigir e excluir atividades realizadas. Uma correção feita sobre uma versão desatualizada é recusada, para não apagar silenciosamente a alteração de outra pessoa.

## 3. Entender o resultado de TSS

TSS combina duração e intensidade relativa ao limiar. Os métodos precisam ser considerados ao comparar valores:

- **Potência normalizada + FTP:** aplica a fórmula pública de TSS de potência aos valores fornecidos. O sistema não calcula NP a partir de uma série bruta de um dispositivo.
- **Potência média ou blocos planejados:** produz uma estimativa, pois não reproduz a variabilidade de uma atividade medida com NP.
- **Ritmo + LTP:** produz uma estimativa por intensidade relativa. Não implementa exatamente o algoritmo proprietário rTSS nem calcula ritmo normalizado por inclinação.
- **Frequência cardíaca + LTHR:** produz uma estimativa por zonas e duração. Não implementa exatamente o algoritmo proprietário hrTSS. Utilizar uma frequência cardíaca média resume a atividade e não recupera o tempo real em cada zona.

A carga por frequência cardíaca de musculação e outras atividades permite incluí-las na série, mas não mede diretamente carga mecânica, repetições, massa levantada ou dano muscular. Comparações entre modalidades e métodos devem considerar essas diferenças.

Dados insuficientes não produzem um número inventado. **Carga indisponível é diferente de carga zero.**

## 4. Preservar o histórico

Ao salvar uma atividade, o servidor seleciona a avaliação mais recente cuja data não seja posterior à atividade. O resultado, o método e os limiares utilizados ficam guardados com o registro.

Por exemplo: uma corrida de 10 de novembro utiliza o limiar válido em 10 de novembro. Uma avaliação feita em 20 de novembro não deve ser aplicada automaticamente àquela corrida apenas porque ela foi cadastrada depois.

Atualizar o perfil não modifica silenciosamente as atividades já salvas. Se uma informação estava incorreta, edite a atividade e confirme a nova gravação; essa operação recalcula explicitamente a carga com os dados e avaliações aplicáveis à data e exige a versão atual do registro.

Os planos publicados também preservam a carga registrada na publicação. Cargas calculadas pelo método da versão 2 mantêm sua identificação original: não são rebatizadas como TSS. Novas estimativas seguem a metodologia da versão 3.

## 5. Ler ATL, CTL e TSB

Os três índices são calculados a cada dia a partir da carga diária. As constantes adotadas pelo sistema são 7 dias para ATL e 42 dias para CTL.

| Índice | Como a série é construída | Leitura permitida |
|---|---|---|
| ATL | Valor anterior atualizado com 1/7 da diferença para a carga do dia. | Índice de carga recente. |
| CTL | Valor anterior atualizado com 1/42 da diferença para a carga do dia. | Índice de carga acumulada em prazo maior. |
| TSB | CTL do dia anterior menos ATL do dia anterior. | Diferença entre as duas séries antes da carga do dia. |

A interface utiliza os termos fadiga, forma e prontidão como nomes dos índices. Eles não são avaliações clínicas ou medições diretas desses estados. Nenhum valor ou sinal de TSB, isoladamente, diagnostica excesso de treinamento nem determina se o atleta deve treinar ou competir.

O gráfico permite consultar datas e valores, mostrar ou ocultar séries e alterar a janela exibida. A tabela oferece os mesmos dados numericamente. Mudar o período visível não reinicia o histórico: o cálculo considera os registros anteriores disponíveis.

### Base inicial e dados ausentes

Quando há atividades, mas não há uma base informada, o sistema inicia ATL e CTL em zero antes do primeiro registro. Isso descreve o histórico disponível no sistema e pode subestimar a carga de um atleta que já treinava.

Se possuir valores iniciais justificados, o treinador — ou o próprio atleta sem treinador — pode informar **ATL, CTL e uma data de base**. Essa data representa o estado ao fim do dia; a atualização diária começa no dia seguinte. A base não deve ser tratada como medição feita pelo Cadencia.

Sem atividades anteriores, não existe histórico observado a apresentar. Uma projeção pode começar de zero, identificada como cenário inicial.

Um dia sem atividade cadastrada recebe carga zero como hipótese de ausência de treino registrado. Já uma atividade cadastrada com carga indisponível torna indeterminados os índices a partir daquele ponto; o sistema não a trata como descanso. Corrija os dados ou estabeleça uma nova base justificada posterior para recuperar uma sequência determinada.

## 6. Projetar a carga de um planejamento

Selecione **um plano** para projetar a evolução. A projeção utiliza somente suas sessões em datas posteriores ao dia atual e aparece separada do histórico, com linhas tracejadas.

O treinador utiliza o rascunho do plano ao qual tem acesso. O atleta vinculado utiliza a versão publicada pelo treinador. Um plano antigo do próprio atleta segue as permissões de leitura já existentes. Planos diferentes não são somados automaticamente.

Treinos planejados no passado não contam como realizados. Um treino previsto para hoje também não é acrescentado à carga real do dia: registre a atividade realizada para que ela entre no histórico. Isso evita somar planejamento e execução como se fossem duas atividades.

A projeção estima novamente a carga futura com a metodologia atual e os limiares disponíveis. Ela pode mudar quando o planejamento ou as avaliações mudam. Isso não altera o resultado preservado de uma atividade nem a carga congelada em uma publicação anterior.

Se uma sessão futura não tiver dados suficientes, o trecho correspondente da projeção passa a indeterminado. O motivo deve ser corrigido no perfil ou no planejamento; a sessão não recebe zero por falta de dados.

## 7. Alcance desta versão

O calendário de planejamento continua destinado a **corrida e ciclismo** e mantém suas regras de publicação. **Musculação e outras modalidades são suportadas no registro de atividades realizadas**, contribuindo para TSS, ATL, CTL e TSB pelo método de frequência cardíaca quando os dados forem suficientes.

A entrada de atividades é manual. Sincronização automática com relógios, importação de arquivos de dispositivos, geração automática de planos e diagnóstico de recuperação não fazem parte desta entrega.

Para instalar ou atualizar, consulte [PUBLICACAO.md](PUBLICACAO.md). Para os testes efetivamente executados, consulte [VALIDACAO.md](VALIDACAO.md).
