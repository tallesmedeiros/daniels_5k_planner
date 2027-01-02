# Cadencia Studio — versão 4.7.0

Aplicação de planejamento de treinos e acompanhamento de carga, com cadastro independente de atletas e treinadores, vínculo por código e dados armazenados em PostgreSQL. A interface, a API e o banco são preparados para hospedagem independente.

Comece pelo [guia de publicação](docs/PUBLICACAO.md). As novidades de calendário, execução e comentários estão em [FLUXOS_V4.md](docs/FLUXOS_V4.md). Consulte [FLUXOS_V3.md](docs/FLUXOS_V3.md) para registro de atividades, TSS e gráficos de evolução; [FLUXOS_V2.md](docs/FLUXOS_V2.md) descreve cadastro, vínculo, calendário e biblioteca. As metodologias estão em [METODOLOGIA_APTIDAO.md](docs/METODOLOGIA_APTIDAO.md) e [METODOLOGIA_CARGA.md](docs/METODOLOGIA_CARGA.md).

## 🏊 Natação e calendário no celular · 4.7

1. Em **Perfil e aptidão**, informe o ritmo crítico de natação (CSS) em minutos e segundos por 100 m. Para prescrever por ritmo manual, PSE ou FC, você pode pular essa etapa.
2. Selecione **Adicionar sessão → Natação**. Escolha uma piscina de 20, 25 ou 50 m ou águas abertas. Em cada bloco, defina o estilo, a distância ou o tempo e a intensidade. Confira os valores iniciais antes de publicar.
3. Para montar uma série como **4 × 100 m crawl com 20 s de pausa**, selecione **Intervalado**, use 4 repetições de 100 m e informe 20 na recuperação em segundos. Deixe desmarcada a última recuperação para incluir apenas três pausas. **Usar CSS** copia o ritmo avaliado para o bloco, que continua editável.
4. Salve o rascunho e publique após a revisão. O atleta pode registrar a sessão no diário, informar a distância em metros e o ritmo por 100 m ou associar uma atividade importada. Consulte os [critérios de estimativa da carga](docs/METODOLOGIA_CARGA.md).

A natação pode coexistir com outras sessões no mesmo dia. A publicação continua exigindo três sessões semanais de corrida ou ciclismo em cada semana liberada; o treinador pode liberar o plano semana a semana. A geração assistida de semana ainda deixa a prescrição de natação a cargo do treinador. Atividades antigas classificadas como “Outra atividade” mantêm o histórico original.

📱 **Em telas de até 760 px**, a visão mensal organiza os dias em uma agenda vertical. Toque na sessão para abrir seus detalhes. O treinador pode usar **⋯ → Mover para outra data** ou **Copiar sessão** e depois **⋯ → Colar sessão neste dia** no destino. Mover uma etapa transfere o combinado inteiro. Copiar cria uma sessão independente.

**Atualização de instalações existentes.** Faça o backup habitual do PostgreSQL antes de atualizar. A migração `017_swimming.sql` é aplicada pelo sistema de migrações e amplia os valores aceitos para modalidades e avaliações. Preserve o volume de dados.

**Testes de calendário.** Após instalar as dependências com `npm ci`, instale o Chromium com `npx playwright install chromium` e execute `npm run test:browser`. O conjunto inclui edição, arraste, cópia, movimentação por data, publicação e uso da agenda por toque.

## Biblioteca, zonas e cadastro profissional

- No planejamento, use **Salvar sessões na biblioteca** para escolher as prescrições do rascunho que deseja reutilizar. A opção **Salvar sessões desta semana** restringe a seleção à semana aberta. O lote cria cópias dos treinos, incluindo as zonas aplicadas.
- O perfil do atleta mostra as **zonas calculadas** (ritmos de Daniels pelo VDOT, níveis de Coggan pelo FTP e 5 zonas de FC pela FC de limiar), atualizadas a cada avaliação e disponíveis no editor. Veja `docs/ZONAS_PADRAO.md`.
- Em **Perfil e aptidão → Zonas de treino**, crie perfis por modalidade com limites próprios. No editor, use **Aplicar zona do atleta** por bloco. A sessão guarda os alvos e a versão da zona aplicada.
- Em **Biblioteca → Gerar sessão**, escolha modalidade, método e duração. Abra a prévia no editor para ajustar e salvar. A biblioteca também pode ser usada sem planejamento aberto.
- Em **Biblioteca → Ciclismo**, escolha entre 21 modelos, com recuperação, longos, limiar, VO₂máx, capacidade anaeróbia e sprints. Escolha a referência de intensidade em **Ver sessão**. [Como usar a biblioteca de ciclismo](docs/FLUXOS_V2.md#biblioteca-de-ciclismo)
- O cadastro de treinador inclui uma ficha profissional, diploma e certificações opcionais. Os atletas podem usar o convite existente ou **Buscar treinador**, consultar o currículo e solicitar vínculo. O diretório mostra os treinadores verificados que optaram por aparecer. [Operação da verificação](docs/PUBLICACAO.md#verificação-profissional)

## Mensagens entre atleta e treinador

Em **Mensagens**, o atleta pode enviar uma mensagem ao treinador habilitado com quem tem vínculo ativo. O ícone indica quantas mensagens recebidas ainda estão para ler. Abra a mensagem para ler e responder ou use **Enviadas** para consultar o que você mandou. Cada pessoa pode excluir a própria cópia. As mensagens já enviadas continuam no histórico de cada pessoa, inclusive depois de encerrar o vínculo ou durante uma revisão profissional do treinador.

## 🗓️ Novidades da versão 4.6 — edição direta no calendário

| Ação | Como usar no calendário semanal ou mensal |
| --- | --- |
| **Abrir e editar** | Clique na sessão. O editor abre diretamente, mantendo a visualização atual após aplicar ou cancelar. Quem possui acesso somente para consulta vê os detalhes. |
| **Mover** | No computador, arraste a sessão e solte no dia de destino. No mês, é possível mover também entre semanas visíveis do planejamento. Sessões que já estavam no destino são preservadas. |
| **Copiar e colar** | Clique com o botão direito na sessão e selecione **Copiar sessão**; depois, abra o menu do dia desejado e selecione **Colar sessão neste dia**. Os botões **⋯** oferecem as mesmas ações, inclusive por toque. |
| **Usar o teclado** | Abra a sessão com Enter ou Espaço. Para o menu, use o botão **⋯**, a tecla Menu ou **Shift + F10**; navegue com as setas e feche com Esc. |

Ao arrastar uma etapa de um **treino combinado**, todas as etapas são movidas juntas, preservando ordem, horários e transições. Copiar uma etapa cria uma **sessão independente**, com a mesma prescrição e um novo identificador; não copia resultados, cargas realizadas, comentários ou associações com atividades. A cópia pode ser colada várias vezes e editada separadamente. Ela fica disponível no plano aberto, inclusive ao alternar entre semana e mês, e é descartada ao trocar de planejamento, sair da conta ou recarregar a página.

Mover e colar alteram **somente o rascunho** e oferecem a ação **Desfazer** enquanto a alteração continuar sendo a mais recente. Use **Salvar** para persistir e **Revisar e publicar** para atualizar o que o atleta recebe. O limite continua sendo 28 sessões por semana; a operação inteira é recusada se um combinado ultrapassar esse limite. O histórico de versões publicadas e de execuções permanece preservado.

## ✨ Próxima semana assistida

O treinador pode gerar propostas usando o rascunho aberto, inclusive logo após acrescentar semanas. Se a nova duração ultrapassar a soma dos mesociclos atuais, escolha a fase das semanas acrescidas no editor ou distribua-as manualmente entre os mesociclos. As sessões também podem ser montadas manualmente no calendário.

1. Selecione **Gerar próxima semana** no calendário. O assistente prefere uma semana elegível ainda vazia.
2. Confira a fase, os dias disponíveis, a origem das referências e as sessões sugeridas. Uma semana preenchida exige confirmação adicional para substituição.
3. Aplique a proposta ao rascunho e repita para as próximas semanas. Use **Salvar rascunho** para gravar as alterações e **Revisar e publicar** quando estiver satisfeito.

O assistente usa o histórico realizado quando há evidência recente suficiente. Também pode usar sessões das semanas anteriores do rascunho ou montar uma proposta inicial conservadora com a disponibilidade e o nível do atleta. A corrida segue princípios de Jack Daniels, e o ciclismo segue princípios de Joe Friel. A musculação entra como reserva de dia para o treinador definir a sessão.

Os indicadores ajudam a comparar o diário e a proposta; não diagnosticam sobrecarga nem garantem prevenção de lesões. Os critérios e as fontes estão em [METODOLOGIA_SEMANA_ASSISTIDA.md](docs/METODOLOGIA_SEMANA_ASSISTIDA.md).

## 🧭 Novidades da versão 4.4

- **Gerenciar planejamentos:** os cartões do painel exibem **Editar planejamento** e **Excluir planejamento**. A exclusão exige confirmação, remove o plano e seu histórico associado, mas preserva as atividades realizadas e suas cargas.
- **Aptidão com ações diretas:** a caixa do calendário permite **inserir um valor**, **examinar estimativas dos treinos** ou **agendar um teste**. O treinador atual gerencia as avaliações; atletas independentes gerenciam as próprias.
- **Estimativas com procedência:** VDOT e FTP podem receber sugestões quando há pelo menos três sessões elegíveis em dias diferentes nos últimos 56 dias e um esforço compatível com o método. A aceitação exige revisão do esforço e justificativa. Sem dados adequados, o sistema explica a indisponibilidade. Sugestões não são medições laboratoriais.
- **Testes no calendário:** seis protocolos de campo para corrida e ciclismo, com instruções e fontes. O agendamento não cria avaliação automaticamente; a conclusão exige um resultado registrado. Os testes também aparecem em uma agenda própria, inclusive fora das datas do plano. Consulte [protocolos, regras e limitações](docs/PROTOCOLOS_AVALIACAO.md).
- **Disponibilidade visual:** 🏃 corrida, 🚴 ciclismo, 🏊 natação e 🏋️ musculação no calendário semanal e mensal, com legenda e descrições acessíveis. O atleta pode selecionar várias modalidades no mesmo dia.
- **Reconhecimento dos usuários:** foto ou avatar opcional no cadastro de atleta e treinador, com alteração posterior em **Minha conta → Alterar foto / avatar**. A foto é ajustada no navegador para 256 × 256 pixels; não depende de serviço externo.

O cálculo de sugestões usa registros locais e arquivos enviados ao Cadencia. Atividades de integrações externas não são convertidas em avaliações permanentes neste fluxo, para conservar as regras de remoção dos dados dos provedores. CP, CS, LTP e LTHR usam registro de avaliação ou teste específico. Natação e musculação têm disponibilidade no calendário, mas ainda não possuem métricas de aptidão próprias neste catálogo.

## 📈 intervals.icu: histórico de carga e bem-estar

- O atleta conecta a própria conta do intervals.icu em **Integrações**, pela autorização OAuth do Cadencia (nunca pela chave pessoal), e escolhe importar 1, 3, 6, 12 ou 24 meses. Os limiares do intervals.icu aparecem como referência.
- O Cadencia importa CTL, ATL, rampa, VFC, FC de repouso, sono e outros registros diários, além de um resumo de cada atividade. Os gráficos e médias aparecem em **Carga e evolução**.
- O treinador vê o histórico apenas com consentimento do atleta, revogável a qualquer momento.
- **Continuar a curva:** o CTL e o ATL importados podem virar a condição inicial do Cadencia, no dia anterior à primeira atividade registrada aqui.
- Importação em segundo plano: inicial ao conectar, webhooks do intervals.icu e um polling diário de reserva. Nenhuma tela consulta o intervals.icu ao vivo.
- Desconectar revoga o acesso; o histórico importado só é apagado quando o atleta pede.
- Somente leitura. Os valores importados não são somados às cargas do Cadencia. Começa desabilitado.

Consulte [INTERVALS.md](docs/INTERVALS.md) para configuração, metodologia e limites. A política de privacidade está em [PRIVACIDADE.md](docs/PRIVACIDADE.md) e é servida em `/privacidade`. Migrações: `018_intervals.sql`, `020_intervals_oauth_only.sql` e `021_intervals_sync.sql`.

## 🧭 Perfil do corredor

- No **Meu perfil**, o atleta descreve com as próprias palavras limitações, questões médicas, lesões anteriores, vida familiar e profissional, estresse, sono e medicação de uso regular.
- Com um consentimento específico, o relato é enviado sem nome e sem e-mail à API do Claude, que sugere uma de sete categorias e lista as restrições, cada uma com o trecho do relato que a justifica.
- A sugestão só vale depois da **confirmação do treinador** (ou do próprio atleta, se ele treina sem treinador). Dali em diante, o gerador de semanas usa a categoria: menos volume e progressão mais lenta, teto de corridas com troca por bicicleta, spinning, elíptico ou corrida em piscina funda, dias livres, semanas de recuperação e intensidade sem FC quando a medicação a altera.
- O treinador calibra cada ajuste para o atleta, numa tabela que só ele vê.
- Começa desligado. Sem a chave da API, o relato fica guardado e a categoria é escolhida manualmente.

A análise usa a chave `ANTHROPIC_API_KEY`, configurada como segredo no servidor. Consulte [PERFIL_CORREDOR.md](docs/PERFIL_CORREDOR.md) para categorias, heurísticas, privacidade e limites. A migração aditiva é `019_runner_profiles.sql`.

## ⌚ Novidades da versão 4.3

- Polar AccessLink v3: autorização, notificações assinadas, importação em fila e desconexão. Requer cadastro do aplicativo e configuração; começa desabilitado.
- Preferências do atleta para escolher a plataforma por modalidade, separando corrida/ciclismo indoor, e os dispositivos que podem fornecer atividades.
- Filtros aplicados também ao Strava. Escolher uma única plataforma por modalidade evita receber cópias de fontes diferentes; a opção Todas pode importar essas cópias.
- Compartilhamento dos dados Polar com treinador mediante consentimento explícito; registros sincronizados são somente leitura.
- Garmin: cliente OAuth PKCE oficial preparado, com testes. **Transferência de atividades pendente da documentação técnica do aplicativo no portal Garmin**, explicitamente indisponível na interface.

Consulte [INTEGRACOES.md](docs/INTEGRACOES.md). O adaptador Polar v3 recupera somente atividades enviadas após o registro na aplicação e ainda disponíveis nos últimos 30 dias; não oferece histórico prévio de seis meses. A migração aditiva é `007_device_integrations.sql`, aplicada após as anteriores.

## Recursos da versão 4.2

- Painel Strava exclusivo do atleta, com autorização individual e desconexão.
- Recebimento automático por notificações e histórico opcional de **1, 2, 3 ou 6 meses**.
- Fila persistente, renovação de tokens e prevenção de atividades duplicadas.
- Dados obtidos pela API e seus indicadores visíveis apenas ao próprio atleta.

**A integração vem desabilitada.** O uso de histórico e indicadores depende de autorização específica do Strava, ainda não obtida para esta instalação. A autorização individual do atleta não substitui essa condição. Consulte [STRAVA.md](docs/STRAVA.md) para configuração, restrições e operação; os testes usam dados simulados.

## Treinos realizados e prontidão

- Nos calendários semanal e mensal, filtre **Planejado e realizado**, **Planejado** ou **Realizado**. Abra **Histórico de treinos** para consultar períodos anteriores e atividades de atletas sem plano. Cada registro indica a origem e oferece acesso ao diário.
- Com a integração autorizada e configurada, a conexão ao Strava sugere **3 meses**. O atleta confirma o período e acompanha o progresso. Uma falha pode ser retomada no mesmo lote.
- Em **Carga e evolução**, o painel identifica ATL como carga recente, CTL como carga de longo prazo e TSB como balanço de carga. O volume registrado compara as modalidades separadamente. Possíveis cópias de origens diferentes ficam sinalizadas e a carga do dia aguarda revisão do diário.
- Em **Prontidão**, o atleta registra sono, fadiga e desconforto. Pode compartilhar o check-in e a PSE elegível com o treinador atualmente vinculado e revogar esse acesso. O treinador pode usar os relatos e os registros aos quais tem acesso para decidir se precisa rever uma sessão.

## Recursos da versão 4.1

- Importação de atividades TCX/GPX/JSON, com séries temporais de ritmo e FC quando presentes.
- Índice automático de aderência de 0 a 100, detalhamento por critérios e cobertura de dados; intervalos e recuperações confrontados em ordem.
- Associação automática somente quando há uma sessão publicada compatível; seleção explícita em dias com várias candidatas.
- Notas compartilhadas entre atleta e treinador e resumos semanais/mensais por atleta e por sessão.

Consulte [FLUXOS_ADERENCIA.md](docs/FLUXOS_ADERENCIA.md) e [METODOLOGIA_ADERENCIA.md](docs/METODOLOGIA_ADERENCIA.md). O índice é uma regra explicável de concordância com a prescrição, não correlação estatística nem avaliação clínica.

## Recursos da versão 4

- Várias sessões por dia, com horário opcional, e treinos combinados com etapas ordenadas e transições. A inclusão pelo dia permite escolher diretamente a modalidade.
- Prescrição de musculação e outras modalidades por duração e PSE/FC. O mínimo de publicação continua sendo três sessões de corrida/bicicleta por semana.
- Comparação entre treino publicado e atividades realizadas, com duração, distância, intensidade e carga; estados concluído, parcial, substituído, não realizado e ainda não informado.
- Retorno exclusivo do atleta com PSE, desconforto, dificuldade, cumprimento do objetivo e observações.
- Comentários por sessão/publicação, com autor e data, acessíveis ao atleta e ao treinador responsável.
- Histórico das publicações e prevenção de dupla associação de atividades.

Consulte o [guia da versão 4](docs/FLUXOS_V4.md) para uso, permissões, limites e atualização.

## Funcionalidades

- Cadastro de atleta ou treinador com e-mail e senha. O atleta pode começar sem treinador e vincular uma conta depois.
- Código pessoal de vínculo, gerado pelo treinador para o e-mail do atleta, com validade de sete dias e uso único.
- Calendário semanal e mensal com disponibilidade independente de corrida, bicicleta e força, informada pelo atleta, e período de preparação definido por semana. Uma preferência não impede acrescentar outra sessão no mesmo dia.
- Biblioteca organizada por tipo de treino, com rótulos de nível e indicação da origem da classificação.
- Editor de múltiplos blocos para personalizar sessões contínuas e intervaladas, incluindo aquecimento, estímulos, recuperações e desaquecimento.
- Biblioteca particular de sessões do atleta, separada da biblioteca geral.
- Perfil com VDOT, FTP, potência crítica, velocidade crítica, ritmo de limiar (LTP) e frequência cardíaca de limiar (LTHR), com datas e histórico de avaliações.
- Indicadores de avaliação ausente ou vencida, com prazo inicial de 84 dias configurável por métrica.
- Registro de atividades realizadas de corrida, ciclismo, musculação e outras modalidades, mesmo sem um plano cadastrado.
- TSS por potência normalizada e FTP no ciclismo; estimativas por ritmo/LTP na corrida, com alternativa por frequência cardíaca/LTHR quando o ritmo não é utilizável.
- Estimativa de carga por frequência cardíaca/LTHR para musculação e outras atividades.
- Gráficos interativos e tabela de ATL, CTL e TSB, distinguindo histórico de atividades e projeção de um plano futuro.
- Separação entre rascunho e versão publicada, controle de acesso no servidor e proteção contra sobrescrita de versões concorrentes.
- Recuperação de senha por SMTP opcional; o treinador também pode gerar links de recuperação para atletas já vinculados.
- Docker Compose, configuração Render, migrações e testes automatizados.

## Papéis e vínculo

O cadastro de treinador cria um espaço próprio, sem acesso a alunos de outro treinador. O atleta informa seu perfil e sua disponibilidade. Enquanto estiver sem treinador, pode organizar seus próprios planos. Após aceitar um código e estabelecer o vínculo, a prescrição dos planos passa ao treinador responsável; o atleta continua podendo consultar seus treinos e atualizar suas preferências.

O código é exibido ao treinador para que ele o entregue ao atleta. Criar um código não envia automaticamente uma mensagem ou e-mail. O atleta pode inseri-lo na entrada inicial ou mais tarde. Um vínculo existente não é substituído silenciosamente por outro código.

## Cálculos e limites do escopo

A versão 3 utiliza **FTP** no TSS do ciclismo, preferindo potência normalizada (NP); potência média e blocos planejados produzem estimativas. Na corrida, o cálculo por ritmo exige **LTP**. Quando o ritmo não é utilizável, frequência cardíaca e **LTHR** permitem uma estimativa alternativa. Musculação e outras atividades realizadas utilizam frequência cardíaca e LTHR. Esses métodos de ritmo e frequência cardíaca não são implementações exatas dos algoritmos proprietários rTSS/hrTSS.

VDOT, velocidade crítica e potência crítica permanecem no perfil para prescrição e acompanhamento. Não substituem automaticamente LTP ou FTP no novo cálculo de TSS. LTP e LTHR são registrados manualmente, com data e justificativa. O prazo inicial de reavaliação continua em 84 dias, configurável por métrica.

Cada atividade salva conserva o resultado e os limiares válidos na data em que foi realizada. Alterar posteriormente uma avaliação não recalcula silenciosamente esse histórico. A correção de uma atividade é explícita e controlada por versão. Sem os dados necessários, a carga fica indisponível, em vez de receber zero.

ATL usa a recorrência diária de 7 dias; CTL, a de 42 dias. TSB corresponde à diferença entre CTL e ATL do dia anterior. São índices calculados a partir do histórico disponível, não diagnósticos de fadiga, prontidão ou excesso de treinamento. Sem uma base anterior informada, a série começa em zero e pode não representar a carga acumulada antes dos primeiros registros.

A projeção utiliza somente as sessões futuras de um plano escolhido. Treinos planejados no passado não se tornam atividades realizadas automaticamente. Dias sem registros são considerados sem carga conhecida; uma atividade existente com carga indisponível interrompe a determinação dos índices até que os dados sejam corrigidos ou uma nova base justificada seja informada.

Um plano publicado conserva seus treinos e a carga registrada naquela publicação. Publicações antigas mantêm o método anterior identificado; ele não é renomeado para TSS. Novos cálculos utilizam a metodologia da versão 3. O calendário agora também permite prescrever musculação e outras modalidades. A carga por FC representa esforço cardiovascular; PSE não é convertida automaticamente em TSS.

Os rótulos de nível dos modelos gerais são editoriais. O gerador Python `daniels_5k_planner`, sincronização com relógios/Intervals.icu e cobrança de assinaturas não estão integrados nesta versão.

## Executar localmente com Docker

Requisitos: Docker com Compose. Para rodar os testes fora do contêiner, instale também Node.js 24 e npm. Execute os comandos na pasta da aplicação: `cadencia/` no repositório `daniels_5k_planner`, ou na pasta `cadencia-studio-publicacao/` extraída do ZIP independente.

```bash
cp .env.example .env
```

Preencha `POSTGRES_PASSWORD`, `ADMIN_EMAIL`, `ADMIN_NAME` e `ADMIN_PASSWORD` no `.env`. A senha inicial deve ter pelo menos 12 caracteres. Para a senha do banco, use uma sequência hexadecimal aleatória, evitando caracteres especiais na URL de conexão.

```bash
docker compose up --build -d
docker compose logs --tail=100 app
```

Abra <http://localhost:3000>. A conta inicial do treinador é criada quando o banco está vazio. O cadastro independente permite criar outras contas pela interface. Para encerrar preservando os dados:

```bash
docker compose down
```

O volume `cadencia_db` guarda o banco local. Não use `docker compose down -v` se precisar preservar esses dados.

## Atualizar uma instalação anterior

Faça um backup e conserve as variáveis de ambiente da instalação. Publique o código novo no mesmo serviço e execute as migrações com `npm run migrate` antes da nova versão iniciar. As migrações adicionais mantêm usuários, avaliações e planos existentes. A versão 4 acrescenta `004_execution_feedback.sql`; a versão 4.1 acrescenta `005_session_adherence.sql` para associação e análise automática, após as migrações anteriores. A versão 4.2 acrescenta `006_strava.sql` para a integração opcional, que permanece desabilitada por padrão. A versão 4.3 acrescenta `007_device_integrations.sql` para as conexões e filtros. A versão 4.4 acrescenta `008_fitness_tests.sql` para agendamentos de avaliação; fotos e avatares utilizam o perfil existente. Não substitua nem reescreva migrações já aplicadas. A última publicação existente é recuperada; versões históricas já descartadas na v3 não podem ser reconstruídas. Consulte [FLUXOS_V4.md](docs/FLUXOS_V4.md).

Na configuração Render fornecida, a etapa de migração já faz parte do deploy. Consulte o procedimento detalhado de atualização no [guia](docs/PUBLICACAO.md). Instalações vindas da versão 1 passam também a oferecer cadastro público de novas contas. Confira o isolamento entre treinadores, as atividades e as cargas históricas após atualizar.

## Testes

```bash
npm ci
npm test
```

Os resultados executados e os limites de verificação estão em [VALIDACAO.md](docs/VALIDACAO.md). Testes locais não comprovam DNS, entrega de e-mail ou funcionamento no provedor: esses pontos devem ser conferidos após a instalação.

## Estrutura

| Caminho | Finalidade |
|---|---|
| `public/` | Interface, estilos, catálogo, cálculos compartilhados e validadores. |
| `server/` | API, autenticação, permissões, avaliações, atividades e conexão com o banco. |
| `migrations/` | Evolução versionada da estrutura do PostgreSQL. |
| `tests/` | Testes automatizados. |
| `Dockerfile` | Imagem da aplicação. |
| `compose.yaml` | Aplicação e PostgreSQL para uso local. |
| `render.yaml` | Blueprint para o pacote independente na raiz de um repositório. No repositório Python, use o Blueprint externo da raiz, com `rootDir: cadencia`. |
| `.env.example` | Modelo das variáveis, sem credenciais. |
| `docs/` | Publicação, fluxos de uso, metodologia e validação. |

## Publicação

O repositório escolhido é [tallesmedeiros/daniels_5k_planner](https://github.com/tallesmedeiros/daniels_5k_planner). A aplicação web fica em **`cadencia/`**, preservando os arquivos Python existentes. O fluxo de publicação é **GitHub → Render Web Service → PostgreSQL gerenciado**.

| Organização do código | Blueprint Path no Render | Root Directory do serviço |
|---|---|---|
| Aplicação em `cadencia/` dentro de `daniels_5k_planner` | `render.yaml` da raiz do repositório. | `cadencia`, declarado como `rootDir: cadencia` nesse Blueprint. |
| ZIP independente colocado na raiz de outro repositório | `render.yaml` do pacote. | Vazio, usando a raiz do repositório. |

O Blueprint externo contém os mesmos recursos do pacote e acrescenta `rootDir: cadencia` ao serviço web. Os caminhos `dockerfilePath: ./Dockerfile` e `dockerContext: .` continuam relativos à pasta da aplicação. **Blueprint Path e Root Directory são configurações distintas.** Apenas apontar para `cadencia/render.yaml` não muda a pasta de execução; esse caminho alternativo exige adaptar também o `rootDir` do YAML escolhido. Consulte o [guia de publicação](docs/PUBLICACAO.md) e a [documentação de subdiretórios do Render](https://render.com/docs/monorepo-support).

A aplicação e a API usam o mesmo endereço HTTPS. Os Blueprints configuram recursos pagos; confira o preço apresentado pelo provedor antes de criar os recursos. Hospedagem, domínio e e-mail são configurados na sua conta. Colocar a aplicação no GitHub não a publica automaticamente na internet.
