# Perfil do corredor

O perfil do corredor reúne, num texto livre do próprio atleta, o que costuma mudar a forma de planejar: limitações para treinar, questões médicas, lesões anteriores, vida familiar e profissional, estresse, sono e medicação de uso regular. A partir desse relato, o Cadencia sugere uma categoria de corredor. Depois que ela é confirmada, o gerador de semanas passa a considerá-la junto com o nível e a disponibilidade.

## Fluxo

1. **Relato.** Em **Meu perfil**, o atleta escreve até 6.000 caracteres. Só o atleta edita o texto. O treinador vinculado pode lê-lo.
2. **Consentimento.** O envio ao serviço de IA exige uma autorização específica, separada do cadastro (ver Privacidade). Sem ela, o texto fica guardado e nada é enviado.
3. **Sugestão.** Com a autorização, o texto é analisado ao salvar. O modelo devolve as restrições encontradas, a gravidade de cada uma, o trecho literal do relato que justifica cada achado e se há sinais que pedem liberação médica.
4. **Confirmação.** O treinador revisa a sugestão, ajusta a categoria e as restrições e confirma. O atleta sem treinador confirma a própria categoria. **Só a categoria confirmada afeta o planejamento.**
5. **Calibração.** O treinador pode trocar cada ajuste padrão por outro valor, só para aquele atleta. A tabela de calibração não aparece para o atleta.
6. **Proposta de semana.** O gerador lê a categoria confirmada e a calibração e explica, na proposta, o que mudou por causa do perfil.

Se o atleta altera o relato depois da confirmação, a categoria continua valendo, mas o perfil e a proposta de semana avisam que ela é anterior ao texto atual.

## Categorias

| Categoria | Quando |
|---|---|
| Iniciante sem limitações | Nível Iniciante e nenhuma restrição confirmada |
| Iniciante com restrições | Nível Iniciante e ao menos uma restrição |
| Intermediário sem limitações | Nível Intermediário e nenhuma restrição |
| Intermediário com restrições | Nível Intermediário e ao menos uma restrição |
| Alto rendimento sem limitações | Nível Avançado e nenhuma restrição |
| Alto rendimento com restrições | Nível Avançado e ao menos uma restrição |
| Requer liberação médica | Sinais que pedem avaliação médica antes de treinar com intensidade |

O nível vem do campo **Nível de experiência** do perfil, não do texto. O modelo de linguagem só identifica restrições e a necessidade de liberação médica; a categoria resulta dessas duas informações por regra fixa. A categoria confirmada define também a dose inicial do gerador (Iniciante, Intermediário ou Avançado). "Requer liberação médica" usa a dose de iniciante.

### Tipos de restrição

| Tipo | Exemplos |
|---|---|
| Musculoesquelética | Lesão atual ou recorrente, dor ao correr, cirurgia ortopédica recente |
| Condição médica | Doença crônica, condição cardiovascular, respiratória ou metabólica |
| Medicação | Uso regular com efeito no treino; indica se altera a frequência cardíaca |
| Sono | Sono curto ou de má qualidade, turnos |
| Estresse | Estresse alto e persistente, trabalho ou família muito exigentes |
| Tempo | Rotina irregular, pouco tempo disponível |

Cada restrição tem gravidade baixa, moderada ou alta.

## Ajustes do planejamento

Os ajustes partem de um padrão geral (sem efeito) e cada restrição confirmada pode torná-los mais conservadores. Quando há várias restrições, vale, para cada ajuste, o valor mais conservador: o menor volume, a menor progressão, o maior número de dias livres, e assim por diante. A tabela do treinador mostra de qual restrição veio cada padrão.

| Ajuste | Padrão geral | Efeito no gerador |
|---|---|---|
| Volume da semana | 100 % | Multiplica o volume calculado |
| Aumento máximo por semana | 5 % | Teto da progressão nas fases preparatórias; 0 mantém o volume |
| Sessões de qualidade | 1 | 0 deixa a semana só com treinos leves |
| Corridas por semana (teto) | sem limite | Corridas acima do teto viram aeróbio de baixo impacto |
| Dias livres | 1 | Dias sem nenhuma sessão gerada |
| Semana de recuperação a cada | não usa | Nessas semanas, volume reduzido e sem qualidade |
| Volume da semana de recuperação | 70 % | Usado só nas semanas de recuperação |
| Substitutos de baixo impacto | nenhum | Ordem de preferência para trocar corridas |
| Não controlar a intensidade pela FC | não | Orientação por PSE, ritmo ou potência |

### Padrões por restrição

| Restrição | Baixa | Moderada | Alta |
|---|---|---|---|
| Musculoesquelética | progressão 2,5 % | progressão 2,5 %, até 3 corridas, substitutos de baixo impacto | volume 90 %, sem progressão, sem qualidade, até 2 corridas, substitutos |
| Condição médica | progressão 2,5 % | volume 90 %, progressão 2,5 % | volume 80 %, sem progressão, sem qualidade |
| Medicação | — | progressão 2,5 % | sem progressão, sem qualidade |
| Sono | — | volume 95 %, recuperação a cada 4 semanas | volume 90 %, sem qualidade, 2 dias livres, recuperação a cada 3 semanas |
| Estresse | — | volume 95 %, recuperação a cada 4 semanas | volume 90 %, sem qualidade, 2 dias livres, recuperação a cada 3 semanas |
| Tempo | — | progressão 2,5 % | progressão 2,5 %, 2 dias livres |

Medicação marcada como "altera a frequência cardíaca" (por exemplo, betabloqueadores) liga o ajuste "não controlar a intensidade pela FC" em qualquer gravidade. "Requer liberação médica" fixa sem progressão e sem qualidade.

Os substitutos padrão são, nesta ordem: bicicleta, spinning, elíptico e corrida em piscina funda. Remo ergômetro também pode ser escolhido. A corrida trocada vira uma sessão leve, por PSE, com a **mesma duração**. O tempo equivale; a carga não, porque o impacto e a especificidade mudam. As corridas longas e de qualidade são as últimas a serem trocadas. Bicicleta e spinning entram como ciclismo e contam para a regra de publicação (três sessões de corrida ou ciclismo por semana). Elíptico, piscina funda e remo entram como "outra modalidade" e não contam; a proposta avisa quando isso acontece. Sem substituto escolhido, as corridas acima do teto saem da proposta e o tempo não é redistribuído.

A disponibilidade informada pelo atleta continua sendo o teto de sessões por semana. O perfil só reduz.

### Natureza dos números

Os valores da tabela são **heurísticas conservadoras do Cadencia**, não limites clínicos nem um modelo validado de risco de lesão. Servem como ponto de partida, para o treinador calibrar. A literatura não sustenta um limiar universal de progressão: a "regra dos 10 %" não reduziu lesões num ensaio com iniciantes [1], e a associação entre progressão rápida e lesão parece variar com o tipo de lesão [2]. O consenso do COI sobre carga recomenda progressões graduais e individualizadas, com atenção a sono, estresse e lesões anteriores [3].

## A análise automática

- **Modelo:** `claude-opus-5-6` por padrão, pela API da Anthropic, com o SDK oficial (`@anthropic-ai/sdk`). Troque em `RUNNER_PROFILE_MODEL`.
- **Retenção de dados:** `claude-opus-5-6` exige que a organização da API tenha retenção de dados de 30 dias. Sob retenção zero (ZDR), use `RUNNER_PROFILE_MODEL=claude-opus-5-5`.
- **Saída estruturada:** a resposta segue um esquema JSON fixo (tipos, gravidades, trechos, liberação médica). Uma resposta que não cumpre o esquema é pedida de novo uma vez.
- **Recusa e fallback:** a requisição ativa o fallback no servidor da Anthropic (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`), que encaminha a outro modelo quando o primeiro recusa. Se ainda assim houver recusa, o Cadencia registra o erro e a categoria é escolhida manualmente.
- **Trechos verificados:** cada restrição precisa citar um trecho que exista no relato, ignorando maiúsculas, acentos e espaços. Achados sem trecho verificável são descartados, e a tela informa quantos foram.
- **Termos de atenção:** palavras como "dor no peito", "desmaio", "arritmia" ou "gravidez" geram um aviso ao treinador quando a análise não pediu liberação médica. É uma busca por palavras: não entende negações ("nunca tive desmaio").
- **Limite:** 10 análises por atleta por dia.
- **Prompt:** versão `runner-profile-prompt-v1`, em `server/runner-profile-classifier.mjs`. O texto do atleta vai entre marcadores e é tratado como dado, não como instrução.

A sugestão é uma leitura do texto, não um diagnóstico. O modelo pode errar, omitir ou exagerar uma restrição; por isso a categoria só vale depois da confirmação.

## Privacidade (LGPD)

O relato contém dados pessoais sensíveis referentes à saúde (art. 5º, II, e art. 11 da LGPD).

- **Consentimento específico e destacado.** A caixa de autorização diz o que é enviado, a quem (a API da Anthropic, contratada pela instalação) e para quê. Ela é separada de qualquer outro aceite e fica registrada com data e versão (`runner-profile-consent-v1`).
- **Mínimo necessário.** Vai só o texto do relato. Nome, e-mail, identificadores e dados do treinador não são enviados.
- **Revogação.** Desmarcar a autorização e salvar apaga a sugestão gerada e impede novas análises. A categoria confirmada pelo treinador continua, porque é uma decisão dele.
- **Eliminação.** **Apagar relato e categoria** remove o relato, a sugestão, a categoria e a calibração.
- **Acesso.** Só o atleta e o treinador vinculado veem o relato. A calibração é visível só para o treinador.

Quem opera a instalação deve verificar se o contrato com a Anthropic e a política de privacidade cobrem esse tratamento, inclusive a transferência internacional de dados (art. 33).

## Configuração

```sh
RUNNER_PROFILE_LLM_ENABLED=true
ANTHROPIC_API_KEY=...            # segredo; nunca no repositório
RUNNER_PROFILE_MODEL=claude-opus-5-6
```

Sem `RUNNER_PROFILE_LLM_ENABLED=true` ou sem a chave, o relato e o consentimento continuam funcionando, nada é enviado e o treinador escolhe a categoria manualmente. A migração aditiva é `019_runner_profiles.sql`.

## API

| Método | Rota | Quem |
|---|---|---|
| GET | `/api/athletes/:id/runner-profile` | Atleta e treinador vinculado |
| PUT | `/api/athletes/:id/runner-profile/narrative` | Atleta |
| POST | `/api/athletes/:id/runner-profile/analysis` | Atleta e treinador |
| PUT, DELETE | `/api/athletes/:id/runner-profile/confirmation` | Treinador; atleta sem treinador |
| PUT | `/api/athletes/:id/runner-profile/calibration` | Treinador |
| DELETE | `/api/athletes/:id/runner-profile` | Atleta |

## Referências

1. **Buist, I. et al.** No effect of a graded training program on the number of running-related injuries in novice runners: a randomized controlled trial. *American Journal of Sports Medicine*, 2008, 36(1):33–39.
2. **Nielsen, R. O. et al.** Excessive progression in weekly running distance and risk of running-related injuries: an association which varies according to type of injury. *Journal of Orthopaedic & Sports Physical Therapy*, 2014, 44(10):739–747.
3. **Soligard, T. et al.** How much is too much? (Part 1) International Olympic Committee consensus statement on load in sport and risk of injury. *British Journal of Sports Medicine*, 2016, 50:1030–1041.
