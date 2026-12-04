# Aderência automática à prescrição — versão 4.1

O **índice de aderência à prescrição** compara cada sessão publicada com a atividade realizada e apresenta uma nota de 0 a 100, uma faixa de cor, a cobertura dos dados e os critérios considerados. Atleta e treinador consultam o resultado das atividades compartilháveis. Dados recebidos pela API Strava e seus indicadores derivados ficam restritos ao próprio atleta; veja [STRAVA.md](STRAVA.md).

O índice mede concordância com as instruções registradas. Não é uma correlação estatística de Pearson, uma medida de qualidade fisiológica do treino ou uma recomendação de intensidade. A fórmula e suas limitações estão em [METODOLOGIA_ADERENCIA.md](METODOLOGIA_ADERENCIA.md).

## Importar e analisar uma atividade

1. Abra **Carga e evolução** e selecione o atleta, quando estiver na conta do treinador.
2. Clique em **Importar arquivo** e escolha um arquivo **TCX**, **GPX** ou **JSON do Cadencia**.
3. Confira data, modalidade, duração, distância, FC disponível e os avisos da prévia. Selecione a modalidade correta, principalmente quando o GPX não a informar.
4. Selecione **Salvar e analisar**. A atividade é gravada e a análise automática é executada no servidor, na mesma operação de gravação.
5. Havendo uma única sessão publicada compatível com atleta, modalidade e data, a atividade será associada automaticamente. Se houver várias candidatas, selecione a sessão e clique em **Vincular e analisar**.
6. Consulte a nota detalhada em **Execução e comentários** do planejamento. A análise não substitui o relato do atleta nem marca automaticamente o treino como concluído.

Uma atividade também pode ser registrada manualmente. O cálculo é executado ao salvar; a capacidade de avaliar intervalos depende dos dados disponíveis. Ao detalhar blocos, informe a duração, a distância/ritmo e a FC medidos, além do tipo: aquecimento, estímulo, recuperação ou desaquecimento. Voltas automáticas do relógio não são necessariamente os intervalos prescritos.

Se fechar a seleção de sessão antes de concluir, a atividade continua salva. Abra seus **Detalhes → Analisar / vincular** para retomar. Para uma sessão substituída ou realizada em outra data, use o vínculo explícito em **Execução e comentários**; o sistema não adivinha essas mudanças.

## Arquivos e qualidade dos dados

- Limite de **10 MB** por arquivo e **20.000 amostras** por atividade. Arquivos excessivos são recusados com orientação; a série não é truncada silenciosamente.
- TCX pode conter distância, FC, pontos temporais e voltas. GPX fornece posição e horário; FC só é usada se estiver presente nas extensões do arquivo.
- O tempo decorrido preserva pausas e lacunas. Um intervalo sem medições não recebe uma FC ou um ritmo inventados.
- A data da atividade usa o calendário de **America/Sao_Paulo**. Confira a data na prévia, especialmente para atividades próximas da meia-noite.
- Arquivos FIT não são lidos nesta versão. Exporte a atividade como TCX no aplicativo de origem. Polar AccessLink v3 está implementado e depende de configuração; Garmin aguarda o contrato técnico de entrega do aplicativo. Consulte [INTEGRACOES.md](INTEGRACOES.md). Strava exige autorização específica e configuração, e vem desabilitado; veja [STRAVA.md](STRAVA.md).
- No conector Polar v3, a série por taxa de gravação não localiza explicitamente todas as pausas. O Cadencia conserva as amostras, mas usa medidas agregadas na aderência e identifica a análise parcial, sem afirmar execução exata de intervalos.
- JSON aceita um objeto com `name`, `performedOn` e `input`, ou o mesmo objeto envolvido em `activity`. O servidor valida todas as medidas, mesmo quando o arquivo já passou pela prévia.

Exemplo mínimo de JSON de uma atividade realizada:

```json
{
  "name": "Corrida contínua",
  "performedOn": "2026-12-01",
  "input": {
    "sport": "run",
    "durationSeconds": 1800,
    "distanceMeters": 6000,
    "paceSecondsPerKm": 300,
    "averageHeartRate": 145,
    "blocks": [
      {"kind": "work", "durationSeconds": 1800, "distanceMeters": 6000,
       "paceSecondsPerKm": 300, "heartRate": 145}
    ]
  }
}
```

## Como interpretar o resultado

| Nota | Faixa | Cor indicativa |
|---|---|---|
| 0–39 | Muito baixa | Vermelho |
| 40–59 | Baixa | Laranja |
| 60–79 | Moderada | Amarelo/ocre |
| 80–89 | Alta | Verde |
| 90–100 | Muito alta | Verde escuro |
| Sem nota | Dados insuficientes | Cinza |

A interface inclui número e rótulo, sem depender apenas da cor. O gradiente permite localizar visualmente a nota na escala.

Os critérios incluem tempo, distância, ritmo, FC, estímulos e pausas quando existem alvos comparáveis. FC não é penalizada arbitrariamente em uma sessão prescrita somente por ritmo. Zonas usam os alvos congelados na publicação; novas avaliações do atleta não alteram retroativamente essa referência.

**100** exige correspondência completa dos critérios observáveis, dentro das faixas prescritas. Dados parciais ou apenas médias podem gerar uma nota parcial, limitada abaixo de 100. **0** representa ausência de concordância segundo os critérios avaliados; também é usado para uma modalidade substituta ou para uma sessão explicitamente informada como não realizada. Sem atividade ou com dados insuficientes, a nota permanece indisponível.

A cobertura indica quanto dos critérios pôde ser avaliado. Leia também os avisos de resolução: médias podem estar disponíveis para todos os canais e ainda não mostrar as oscilações dentro da sessão. Uma nota alta com análise parcial não é prova de execução exata.

## Resumos semanais e mensais

No painel inicial, selecione **Semana** ou **Mês** e uma data de referência. A semana vai de segunda a domingo; o mês segue o calendário. O painel mostra a média por sessão avaliada, a quantidade esperada até hoje, as avaliadas e as pendentes, com detalhamento por atleta e acesso às sessões.

- Sessões futuras não entram no denominador.
- Sessões sem nota não são convertidas em zero nem entram na média.
- Uma sessão explicitamente não realizada tem nota zero.
- Publicações antigas não são contadas novamente como novos treinos no resumo atual. Quando uma sessão já analisada é republicada, seu resultado anterior continua ligado à prescrição original; o painel identifica a publicação analisada. Uma avaliação explícita de uma publicação nova usa os alvos dessa nova versão.
- A média de notas avalia aderência; não é a porcentagem de treinos concluídos. O registro de conclusão e o retorno do atleta permanecem separados.

## Atualização e validação

Preserve o banco, faça backup e aplique a migração aditiva **`005_session_adherence.sql`** após as migrações anteriores. Ela acrescenta os registros de associação automática e análise. Não altere migrações já executadas. No Docker Compose fornecido, a inicialização executa as migrações pendentes.

Antes de disponibilizar aos atletas, confira pelo menos: um treino contínuo, um intervalado com recuperação, uma atividade sem FC, duas sessões de corrida no mesmo dia, edição/exclusão de atividade, visão do atleta e visão do treinador. Compare as notas e os critérios com os dados conhecidos de cada caso. Consulte [VALIDACAO.md](VALIDACAO.md) para a cobertura automatizada e os limites da verificação.
