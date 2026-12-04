# 🏃‍♂️🚴 Cadencia — Studio de treinamento

Este repositório contém o **Cadencia Studio 4.3.0**, site de planejamento e acompanhamento de treinos, e o gerador Python Daniels 5K Planner.

O **Cadencia Studio 4.3.0** é uma aplicação web para atletas e treinadores de corrida e ciclismo. Organize a preparação em semanas e mesociclos, personalize treinos por blocos, registre atividades realizadas e acompanhe **TSS, ATL, CTL e TSB** pelo navegador.

Este repositório também reúne o **Daniels 5K Planner**, um gerador Python de planos de corrida para 5 km. Os dois componentes têm usos e instalações próprios.

| Quero… | Por onde começar |
|---|---|
| 🖥️ Experimentar no meu computador | [Instalação local com Docker](#instalacao-local) |
| 🌍 Disponibilizar para meus atletas | [Servidor próprio/VPS](#servidor-vps) ou [Render](#render) |
| 🧑‍🏫 Entender como usar | [Primeiros passos](#primeiros-passos) |
| 🐍 Gerar planos em Python ou notebooks | [Daniels 5K Planner](#python) |
| 🛠️ Contribuir com o código | [Desenvolvimento](#desenvolvimento) |

> 💡 **Para usar apenas a aplicação web, você não precisa instalar Python.** Com Docker, a aplicação e o PostgreSQL são instalados juntos. O gerador Python permanece independente da interface web nesta versão.

<a id="sumario"></a>
## 🧭 Navegação

- [Funcionalidades](#funcionalidades) · [Primeiros passos](#primeiros-passos) · [Indicadores de carga](#indicadores)
- [Escolha sua instalação](#instalacao) · [Docker local](#instalacao-local) · [Node.js sem Docker](#instalacao-node)
- [Servidor próprio/VPS](#servidor-vps) · [Render](#render) · [Configurações e e-mail](#configuracao)
- [Backups e atualizações](#manutencao) · [Solução de problemas](#problemas)
- [Gerador Python](#python) · [Desenvolvimento e documentação](#desenvolvimento)

<a id="funcionalidades"></a>
## ✨ O que o software oferece

### 🧑‍🏫 Para treinadores

- **Grupo próprio de atletas:** contas independentes e vínculo por código associado ao e-mail do atleta.
- **Planejamento por semanas e mesociclos:** duração configurável, fases de preparação e ênfase por semana.
- **Calendário semanal e mensal:** consulte a disponibilidade independente de corrida, bicicleta e força; inclua uma ou várias modalidades no mesmo dia.
- **Biblioteca de treinos:** sessões leves, longas, tempo run/limiar, intervalados, fartleks e velocidade/repetições, com filtros por nível.
- **Editor visual por blocos:** combine aquecimento, estímulos, recuperações e desaquecimento, usando tempo ou distância e orientações de execução.
- **Prescrição de intensidade:** zonas, ritmo, percepção subjetiva de esforço (PSE), frequência cardíaca ou potência, conforme a modalidade.
- **Rascunho e publicação:** prepare alterações e publique uma versão quando estiver pronta para o atleta.
- **Aderência automática à prescrição:** nota de 0 a 100 por sessão, com critérios, cobertura dos dados e cores por faixa; resumos semanais e mensais no painel.
- **Avaliações com histórico:** registre VDOT, FTP, potência crítica, velocidade crítica e limiares, com data, método e justificativa.

### 🏃 Para atletas

- **Comece com ou sem treinador:** enquanto estiver sem vínculo, organize seus próprios planos e avaliações.
- **Consulte seus treinos:** veja a versão publicada pelo treinador e as orientações de cada sessão.
- **Informe sua disponibilidade:** marque corrida, bicicleta e força independentemente em cada dia; é possível selecionar várias modalidades juntas.
- **Importe seu treino:** arquivos TCX, GPX ou JSON do Cadencia; a análise começa ao salvar e fica visível para atleta e treinador.
- **Registre atividades realizadas:** corrida, ciclismo, musculação e outras modalidades, mesmo sem um plano cadastrado.
- **Acompanhe sua carga:** gráficos interativos e tabelas mostram o histórico e a projeção de um plano futuro.
- **Reutilize sessões:** sem treinador, salve e reutilize modelos na sua biblioteca particular. Após o vínculo, essa biblioteca é gerida pelo treinador.

### 🔐 Para quem hospeda

- Aplicação e API no mesmo endereço, com dados persistidos em **PostgreSQL**.
- Autenticação e permissões verificadas no servidor, com isolamento entre treinadores e seus atletas.
- Controle de versões para evitar sobrescritas de alterações concorrentes.
- Migrações versionadas, testes automatizados, Docker Compose e configuração para Render.
- Recuperação de senha por e-mail quando um serviço SMTP estiver configurado.

### 📌 Escopo da versão atual

| Item | Comportamento atual |
|---|---|
| Perfis | Atleta e treinador. `ADMIN_*` cria o treinador inicial; não há painel administrativo separado. |
| Plano web | De **2 a 52 semanas**. |
| Publicação | Exige pelo menos **3 sessões por semana**, somando corrida e bicicleta. Rascunhos podem estar incompletos. |
| Calendário | **Várias sessões por dia**, combinados e prescrição de corrida, bicicleta, força e outras atividades. |
| Atividades realizadas | Corrida, ciclismo, musculação e outras modalidades. |
| Disponibilidade | Corrida, bicicleta e força independentes por dia; marcar duas modalidades permite prescrever uma delas ou ambas. |
| Reavaliação | Prazo inicial de **84 dias**, configurável por métrica. |
| Dispositivos e plataformas | Importação TCX/GPX/JSON, registro manual e conector Polar AccessLink v3. Strava depende de autorização específica e configuração. Garmin tem cliente OAuth preparado; transferência ainda pendente do contrato técnico do aplicativo. Consulte [integrações e filtros](cadencia/docs/INTEGRACOES.md). Intervals.icu e leitura FIT não integrados. |
| Geração na interface | Planejamento pela biblioteca e pelo editor. O gerador Python não está integrado à interface. |
| Outros recursos | Cobrança de assinaturas, diário de sono/estresse e agenda de competições ainda não implementados. |

<a id="primeiros-passos"></a>
## 👋 Primeiros passos

Depois de instalar, abra o endereço do sistema no navegador. No ambiente local, use **[http://localhost:3000](http://localhost:3000)**.

### Sou treinador

1. Entre com a conta inicial da instalação ou crie uma conta de treinador pela interface.
2. Em **Adicionar atleta**, informe os dados do atleta e gere o código de vínculo.
3. Entregue o código ao atleta para que ele o insira na própria conta. A geração do código não envia e-mail automaticamente.
4. Após o vínculo, confira a disponibilidade e registre as avaliações necessárias à prescrição e ao cálculo de carga.
5. Use **Criar plano**, defina semanas e mesociclos e adicione sessões da **Biblioteca**.
6. Ajuste os blocos e as orientações. Use **Salvar rascunho** enquanto estiver trabalhando.
7. Confira todas as semanas e selecione **Revisar e publicar**.
8. Acompanhe os registros em **Carga e evolução**, as notas em **Execução e comentários** e os resumos de aderência no painel inicial.

### Sou atleta

1. Crie sua conta e preencha **Meu perfil** e sua disponibilidade.
2. Se tiver treinador, use **Inserir código do treinador** com a conta do mesmo e-mail informado por ele. O código vale por **7 dias** e tem uso único.
3. Se preferir treinar sem treinador, use **Criar plano** e monte suas semanas pela **Biblioteca**.
4. Consulte o **Calendário** e leia as orientações de cada sessão.
5. Depois de treinar, use **Carga e evolução → Importar arquivo** ou registre a atividade manualmente. A associação automática usa modalidade e data; escolha a sessão quando houver ambiguidade.
6. Consulte seu histórico e os indicadores ao longo das semanas.

> 📝 **Salvar e publicar são ações diferentes.** Alterar um rascunho não muda o que o atleta vê. Publique novamente para disponibilizar a nova versão.

Após o vínculo, o treinador gerencia a prescrição e as avaliações. Planos próprios anteriores continuam privados e passam a ser somente leitura; não são transferidos automaticamente. O atleta continua atualizando preferências e registrando atividades.

<a id="indicadores"></a>
## 📊 Entendendo a carga de treinamento

| Indicador | Significado no sistema |
|---|---|
| **TSS** | Carga de uma sessão, calculada ou estimada conforme duração, intensidade e limiares disponíveis. |
| **ATL** | Índice de carga recente, com constante de tempo de 7 dias. |
| **CTL** | Índice de carga de prazo mais longo, com constante de tempo de 42 dias. |
| **TSB** | Diferença entre CTL e ATL do dia anterior. |

**Quais dados preciso informar?**

- 🚴 **Ciclismo:** FTP e, preferencialmente, potência normalizada (NP). A potência média permite uma estimativa identificada como tal.
- 🏃 **Corrida:** ritmo e ritmo de limiar (**LTP**). Quando o ritmo não é utilizável, frequência cardíaca e frequência cardíaca de limiar (**LTHR**) permitem uma estimativa alternativa.
- 🏋️ **Musculação e outras atividades:** frequência cardíaca e LTHR para estimar a carga.

VDOT, velocidade crítica e potência crítica também ficam no perfil, mas não substituem automaticamente LTP ou FTP nesses cálculos. Os métodos por ritmo e frequência cardíaca são estimativas do projeto, não reproduções exatas dos algoritmos proprietários rTSS/hrTSS.

O sistema diferencia **atividade realizada** de **treino planejado**. Uma sessão não se torna realizada automaticamente. Cada atividade conserva o método e os limiares usados; atualizar uma avaliação não reescreve silenciosamente o histórico.

Sem dados suficientes, a carga fica **indisponível**, em vez de zero. Sem base anterior informada, os índices começam em zero. Dias sem registros representam ausência de carga conhecida; atividades com carga indisponível afetam a continuidade dos índices. Os indicadores apoiam o acompanhamento, mas não constituem diagnóstico de fadiga ou prontidão.

📖 Consulte as [fórmulas e hipóteses da carga](cadencia/docs/METODOLOGIA_CARGA.md) e a [metodologia de aptidão](cadencia/docs/METODOLOGIA_APTIDAO.md).

<a id="instalacao"></a>
## 🚀 Escolha sua instalação

| Opção | Indicada para | Requisitos |
|---|---|---|
| **Docker local** | Conhecer o sistema e usar no próprio computador | Git e Docker com Compose |
| **Node.js + PostgreSQL** | Desenvolver ou administrar os componentes manualmente | Node.js 24, npm e PostgreSQL |
| **VPS com Docker e HTTPS** | Hospedar em servidor sob sua administração | Servidor Linux, Docker, domínio e proxy HTTPS |
| **Render** | Hospedar usando serviços gerenciados | Contas GitHub e Render; recursos de hospedagem pagos |

A aplicação usa **JavaScript, Node.js 24.x, Express e PostgreSQL**. Os arquivos de Docker e Render utilizam PostgreSQL **17**. Consulte [package.json](cadencia/package.json) para as dependências.

## ⌚ Integrações e seleção de atividades — versão 4.3

O atleta pode escolher uma plataforma por modalidade: corrida, corrida indoor, ciclismo, ciclismo indoor, musculação, natação e outras. Também pode limitar a importação aos dispositivos identificados pela origem. A autorização é da conta; a seleção de atividades é aplicada pelo Cadencia. Selecionar uma única origem por modalidade ajuda a evitar cópias do mesmo treino recebidas por plataformas diferentes.

- **Polar Flow:** conector AccessLink v3 implementado com autorização, notificações assinadas e fila de importação. Requer aplicativo e credenciais. Busca somente atividades disponibilizadas após o registro no aplicativo e presentes na janela de 30 dias da API.
- **Garmin Connect:** cliente OAuth oficial preparado e testado. **A transferência ainda não está implementada**, pois depende do contrato técnico de entrega disponibilizado ao aplicativo no portal Garmin. A interface identifica essa pendência.
- **Strava:** integração anterior preservada, agora com os mesmos filtros. Mantém a condição de autorização específica e privacidade descrita abaixo.

As novas conexões começam desabilitadas. Compartilhar dados Polar com o treinador exige consentimento explícito do atleta. Consulte [configuração, limites e dispositivos](cadencia/docs/INTEGRACOES.md) e [pendência Garmin](cadencia/docs/GARMIN_API.md).

## 🔗 Conexão com o Strava

A versão 4.2 acrescenta um painel do atleta para autorizar acesso ao Strava, receber novas atividades automaticamente e escolher histórico de **1, 2, 3 ou 6 meses**. A fila evita duplicações, renova tokens e permite desconectar com remoção dos dados sincronizados.

**A integração permanece desabilitada:** o uso de histórico e indicadores depende de autorização específica do Strava, ainda não obtida para esta instalação. Os testes usam dados simulados. Nesta implementação, dados da API e indicadores derivados ficam visíveis somente ao próprio atleta. Consulte [configuração e condições de ativação](cadencia/docs/STRAVA.md).

## 🆕 Prescrição, execução e retorno

A versão 4 permite várias sessões por dia, treinos combinados com etapas e transições e prescrição de musculação/outras modalidades. O atleta associa atividades realizadas à sessão publicada, informa conclusão, PSE e desconforto e troca comentários com o treinador. A comparação preserva a prescrição original e identifica estimativas e dados ausentes.

Consulte o [guia completo dos novos fluxos](cadencia/docs/FLUXOS_V4.md). A atualização usa as migrações aditivas `004_execution_feedback.sql` e `005_session_adherence.sql`; faça backup antes de instalar. A importação e o índice de aderência estão descritos em [FLUXOS_ADERENCIA.md](cadencia/docs/FLUXOS_ADERENCIA.md).

## Publicar o site Cadencia

<a id="instalacao-local"></a>
## 🖥️ Instalação local com Docker

### 1. Baixe o projeto

```bash
git clone https://github.com/tallesmedeiros/daniels_5k_planner.git
cd daniels_5k_planner/cadencia
```

Já tem uma cópia? Abra a pasta **`cadencia/`** dentro dela. Todos os comandos desta seção são executados nessa pasta.

### 2. Crie sua configuração

```bash
cp .env.example .env
```

Abra `.env` em um editor e preencha:

```dotenv
POSTGRES_PASSWORD=SUBSTITUA_POR_UMA_SENHA_HEXADECIMAL_ALEATORIA
ADMIN_EMAIL=seu-email@exemplo.com
ADMIN_NAME="Seu nome"
ADMIN_PASSWORD=SUBSTITUA_POR_UMA_SENHA_EXCLUSIVA
```

Use uma senha inicial com **pelo menos 12 caracteres**. Para gerar a senha hexadecimal do banco:

```bash
docker run --rm node:24-bookworm-slim node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Copie o resultado para `POSTGRES_PASSWORD`. Troque todos os marcadores `SUBSTITUA_...`. Se uma senha contiver `#` ou `$`, envolva seu valor em aspas simples no `.env` para evitar comentários ou interpolação pelo Compose.

O Compose configura a conexão interna: **não é necessário preencher `DATABASE_URL` nessa modalidade**. Guarde `.env` fora do GitHub; ele contém credenciais e já está ignorado pelo Git.

### 3. Inicie a aplicação e o banco

```bash
docker compose up --build -d
docker compose ps
docker compose logs --tail=100 app
```

Na primeira execução, o Docker baixa as imagens, instala as dependências e prepara o banco. Aguarde a mensagem **“Cadencia disponível na porta 3000.”**

### 4. Abra e entre

- Aplicação: **[http://localhost:3000](http://localhost:3000)**.
- Verificação da API e do banco: **[http://localhost:3000/api/health](http://localhost:3000/api/health)**, com resposta `{"status":"ok"}`.
- Login inicial: os valores de `ADMIN_EMAIL` e `ADMIN_PASSWORD`.

Use `localhost` exatamente como configurado: `127.0.0.1` é outra origem para as verificações de autenticação. A porta do Compose fica acessível somente pelo próprio computador.

### 5. Pare e retome

```bash
# Parar, preservando o banco
docker compose down

# Retomar a instalação existente
docker compose up -d
```

> 💾 O volume nomeado `cadencia_db` guarda os dados; normalmente o Docker acrescenta o nome do projeto ao volume real. **Não use `docker compose down -v` para uma parada comum**, pois essa opção remove os volumes e pode apagar o banco.

A conta inicial é criada somente quando não há usuários no banco. Alterar `ADMIN_PASSWORD` depois não altera a senha dessa conta. Neste Compose, mantenha a variável preenchida: o arquivo exige seu valor mesmo após a criação da conta.

<a id="instalacao-node"></a>
## 🧰 Alternativa: Node.js e PostgreSQL, sem Docker

Tenha **Node.js 24.x**, npm e PostgreSQL disponível, com banco e usuário próprios. O usuário precisa criar e alterar tabelas para executar as migrações.

Em Linux com PostgreSQL instalado, um exemplo de criação interativa é:

```bash
sudo -u postgres createuser --pwprompt cadencia
sudo -u postgres createdb --owner=cadencia cadencia
```

Na pasta `cadencia/`, crie `.env` a partir de `.env.example` se ainda não existir. Além das credenciais do treinador inicial, ajuste a conexão com seu banco:

```dotenv
NODE_ENV=development
PORT=3000
APP_ORIGIN=http://localhost:3000
DATABASE_URL=postgresql://cadencia:SENHA_DO_BANCO@localhost:5432/cadencia
DATABASE_SSL=disable
```

Substitua usuário, senha, endereço, porta e banco conforme sua instalação. Senhas com caracteres reservados precisam ser codificadas para URL; uma senha hexadecimal evita essa necessidade.

```bash
npm ci
node --env-file=.env server/database.mjs
npm run dev
```

Abra [http://localhost:3000](http://localhost:3000). Encerre com `Ctrl+C`.

**Por que esse comando de migração?** `npm start` e `npm run migrate` não carregam `.env` automaticamente. O comando acima carrega o arquivo; `npm run dev` já inclui essa opção. Em hospedagens que injetam as variáveis no processo, use `npm run migrate` e `npm start` normalmente. A inicialização também aplica migrações pendentes.

<a id="servidor-vps"></a>
## 🌍 Servidor próprio ou VPS, com HTTPS

Este exemplo usa **Linux, Docker Compose e Caddy instalado no próprio servidor**. O Caddy recebe o acesso público em HTTPS e encaminha as solicitações ao Cadencia em `127.0.0.1:3000`.

### 1. Prepare o servidor

- Tenha acesso SSH e permissão para administrar Docker e serviços.
- Instale Git, [Docker Engine com Compose](https://docs.docker.com/engine/install/) e [Caddy pelo pacote oficial da distribuição](https://caddyserver.com/docs/install).
- Aponte o DNS do domínio para o servidor. Substitua **`treinos.seudominio.com.br`** pelo seu domínio real em todos os exemplos.
- Libere **80 e 443** no firewall do servidor e do provedor. Preserve o acesso SSH. Se houver registro IPv6/AAAA, ele também deve apontar corretamente.

### 2. Baixe e configure

Execute os passos 1 e 2 da [instalação local](#instalacao-local) no servidor, com credenciais exclusivas. Permaneça em `daniels_5k_planner/cadencia` e restrinja o acesso à configuração:

```bash
chmod 600 .env
```

### 3. Ative o modo de produção

Crie **`compose.override.yaml`** ao lado de `compose.yaml`, ajustando o domínio:

```yaml
services:
  app:
    environment:
      NODE_ENV: production
      APP_ORIGIN: https://treinos.seudominio.com.br
```

Execute cada bloco a partir da raiz do repositório. Os resultados de validação e seus limites estão em [VALIDACAO.md](cadencia/docs/VALIDACAO.md).

---

# 🏃‍♂️ Daniels 5K Planner

Bem-vindo ao **Daniels 5K Planner**, um micro toolkit em Python que converte tempos de prova em planos semanais para 5 km segundo a metodologia de Jack Daniels. O projeto é modular e pronto para ser usado em notebooks, scripts ou pipelines de dados.

## 📚 Visão geral rápida
- 🔢 **Estimativa fisiológica**: converta um resultado de prova em VDOT e derive zonas oficiais (E/M/T/I/R).
- 🧭 **Fases de ciclo**: sequência automática de:
  - Base
  - EarlyQ
  - Threshold
  - Interval
  - Repetition
  - RS
  - Taper
- 📅 **Planejamento semanal**: escolha de sessões por fase, distribuição em dias e ajuste por volume-alvo.
- 🏷️ **Workouts anotados**: cada sessão recebe ritmos alvo, descrição human-friendly e metadados prontos para análise (DataFrame).
- 🔁 **Feedback**: módulo para ajustar volumes e carga de qualidade a partir de dados semanais.

## 🗂️ Estrutura de módulos e responsabilidades

### 👤 `athlete.AthleteConfig`
Representa o perfil do atleta (nome, frequência semanal, objetivo e volumes inicial/pico). É usado como base por todos os componentes de planejamento.【F:athlete.py†L1-L8】

### 📦 `sessions.py`: vocabulário de treinos
- `ContinuousSegment` e `IntervalBlock` modelam partes de uma sessão (contínuo por distância/tempo ou blocos intervalados), validando que ao menos um campo de distância/tempo foi preenchido.【F:sessions.py†L8-L48】
- `SessionTemplate` descreve um treino completo com aquecimento, parte principal, desaquecimento, zonas principais e distância-base para escalonamento.【F:sessions.py†L50-L61】
- `Workout` é o objeto final (já agendado por semana/dia) que pode ser exportado para tabelas.【F:sessions.py†L64-L77】
- `build_5k_session_library()` fornece uma biblioteca curada de treinos para cada fase (Base, EarlyQ, Threshold, Interval, Repetition, RS e Taper), incluindo descrições e distâncias base.【F:sessions.py†L79-L354】

### 🧠 `selection.WeeklySessionSelector`
- Calcula quantas sessões de qualidade cabem em cada fase com base na frequência semanal.【F:selection.py†L13-L27】
- Define dias-alvo para treinar conforme a frequência (ex.: 3x/semana → terça/quinta/sábado).【F:selection.py†L29-L45】
- Gira as sessões de qualidade e easy da biblioteca para evitar repetições diretas, distribuindo-as nos dias preferenciais.【F:selection.py†L47-L88】
- Produz um plano semanal bruto (fase + sessões com dia da semana e template).【F:selection.py†L90-L106】

### 📈 `volume.WeeklyVolumePlanner`
- Gera uma curva de volume que progride do volume inicial ao pico e aplica reduções específicas por fase (Interval, Repetition, RS, Taper).【F:volume.py†L6-L41】
- Aplica o volume alvo ao plano semanal escalonando a distância-base de cada sessão; se não houver base, mantém valores originais.【F:volume.py†L43-L68】

### 🧪 `zones.DanielsZones`
Calcula zonas oficiais de Daniels para um VDOT dado, resolvendo a equação de VO₂ ↔ velocidade e formatando ritmos em mm:ss. Retorna um DataFrame pronto para consulta ou exportação.【F:zones.py†L1-L73】【F:zones.py†L82-L101】

### 🎯 `pacing.WorkoutPaceAnnotator` & helpers
- Anota ritmos (lento/rápido) em cada segmento de um template usando as zonas calculadas.【F:pacing.py†L7-L48】
- Gera descrições legíveis da sessão (aquecimento, parte principal, desaquecimento) e marca se é treino de qualidade.【F:pacing.py†L50-L107】
- Converte o plano semanal (com volume aplicado) em uma lista de `Workout` e depois para `DataFrame` ordenado por semana/dia.【F:pacing.py†L113-L168】

### 🔮 `feedback.FeedbackEngine`
- Recebe feedback semanal (volume planejado x realizado, fadiga, dores, RPE) e calcula fatores de ajuste para volume e carga de qualidade com comentários explicativos.【F:feedback.py†L24-L63】
- Aplica o ajuste ao vetor de volumes-alvo a partir de uma semana específica, permitindo replanejamento dinâmico.【F:feedback.py†L65-L73】

### 🧰 `utils.parse_time_mmss_to_min`
Converte strings "mm:ss" em minutos decimais — útil para entrada de tempo de prova.【F:utils.py†L1-L4】

### 🎬 `facade_5k.py`: orquestração ponta a ponta
- `estimate_vdot_from_race`: converte distância/tempo em VDOT seguindo fórmulas de Daniels.【F:facade_5k.py†L15-L21】
- `build_5k_phase_sequence_simple`: cria uma sequência de fases proporcional ao total de semanas, ajustando sobras/faltas com base em prioridades clássicas.【F:facade_5k.py†L25-L71】
- `generate_5k_plan_from_race`: pipeline completo ⏩ cria atleta, fases, biblioteca de sessões, seleciona treinos semanais, calcula volumes, aplica ritmos e entrega um `DataFrame` pronto + VDOT estimado.【F:facade_5k.py†L73-L105】

## 🔧 Como o gerador de treinos funciona
```mermaid
graph TD;
    A[Tempo de prova (km + min)] --> B[estimate_vdot_from_race];
    B --> C[DanielsZones.build_dataframe];
    C --> D[WorkoutPaceAnnotator];
    B --> E[AthleteConfig];
    E --> F[build_5k_phase_sequence_simple];
    F --> G[WeeklySessionSelector.build_weekly_plan];
    E --> H[WeeklyVolumePlanner];
    G --> H;
    H --> I[apply_volume_to_plan];
    I --> J[weekly_plan_to_workouts];
    J --> K[workouts_to_dataframe];
    K --> L[Plano final + ritmos];
```

1. **Entrada**: informe distância (km) e tempo (min) de uma prova recente.
2. **VDOT & zonas**: o VDOT é calculado e usado para gerar zonas E/M/T/I/R.
3. **Fases**: o ciclo recebe proporções ajustadas ao número total de semanas.
4. **Seleção de sessões**: para cada semana, o seletor decide quantas sessões de qualidade cabem, rota os templates e agenda dias conforme a frequência do atleta.
5. **Volume**: o planejador gera a curva de volume, aplica fatores por fase e escala as sessões para bater a meta semanal.
6. **Ritmos & descrição**: cada segmento recebe ritmos de acordo com as zonas, e o treino ganha descrição detalhada.
7. **Saída**: um `DataFrame` com todas as sessões (semana, dia, fase, código, zonas principais, distância planejada e descrição legível). Use feedback semanal para ajustar volumes e cargas futuras.

## 🚀 Exemplo rápido
```python
import daniels_5k_planner as d5k

plano, vdot = d5k.generate_5k_plan_from_race(
    athlete_name="Patrícia",
    race_distance_km=5.0,
    race_time_min=24.5,          # 24 minutos e 30 segundos
    frequency_per_week=4,
    total_weeks=8,
    initial_weekly_volume=20.0,
    peak_weekly_volume=30.0,
)

print(f"VDOT estimado: {vdot:.1f}")
print(plano.head())
plano.to_csv("plano_5k.csv", index=False)
```

Execute `python exemplo_5k.py` nessa mesma pasta. Os volumes exemplificam a API e devem ser ajustados ao histórico e ao objetivo do atleta.

### Defina mesociclos

```python
from daniels_5k_planner import Mesocycle, build_5k_phase_sequence_simple

fases = build_5k_phase_sequence_simple(
    8,
    mesocycles=[
        Mesocycle("Base", 3),
        Mesocycle("Threshold", 3),
        Mesocycle("Taper", 2),
    ],
)
print(fases)
```

As durações precisam somar o total solicitado e seguir a ordem das fases conhecidas. `generate_5k_plan_from_race` também aceita `mesocycles`. Consulte [PERIODIZATION.md](PERIODIZATION.md) para regras e política de volume. Uma janela curta não representa uma preparação fisiológica completa.

<details>
<summary>🧩 Conheça os módulos Python</summary>

| Módulo | Responsabilidade |
|---|---|
| [athlete.py](athlete.py) | Perfil, frequência e volumes de referência. |
| [sessions.py](sessions.py) | Segmentos, intervalos e biblioteca de sessões. |
| [selection.py](selection.py) | Seleção e distribuição das sessões na semana. |
| [volume.py](volume.py) | Curva de volume e escalonamento. |
| [zones.py](zones.py) | Zonas E, M, T, I e R a partir do VDOT. |
| [pacing.py](pacing.py) | Ritmos, descrições e conversão para tabelas. |
| [feedback.py](feedback.py) | Ajustes de volume e qualidade por feedback semanal. |
| [facade_5k.py](facade_5k.py) | VDOT, mesociclos e geração completa do plano. |
| [utils.py](utils.py) | Conversão de `mm:ss` para minutos. |

</details>

<a id="desenvolvimento"></a>
## 🛠️ Desenvolvimento e documentação

### Testes da aplicação web

Na pasta `cadencia/`, com Node.js 24:

```bash
npm ci
npm run check
npm test
```

`npm test` usa o adaptador de banco em memória por padrão. Para PostgreSQL real, consulte [VALIDACAO.md](cadencia/docs/VALIDACAO.md) e utilize um banco dedicado a testes.

### Testes do gerador Python

Com o ambiente ativado e as dependências instaladas, execute na raiz do repositório:

```bash
python -m unittest discover -s tests -v
```

### Organização do código

| Caminho | Conteúdo |
|---|---|
| [cadencia/public/](cadencia/public/) | Interface, estilos, catálogo e cálculos compartilhados. |
| [cadencia/server/](cadencia/server/) | API, autenticação, permissões e banco. |
| [cadencia/migrations/](cadencia/migrations/) | Evolução versionada do PostgreSQL. |
| [cadencia/tests/](cadencia/tests/) | Testes da aplicação web. |
| [cadencia/compose.yaml](cadencia/compose.yaml) e [Dockerfile](cadencia/Dockerfile) | Execução com Docker. |
| [render.yaml](render.yaml) | Blueprint de hospedagem deste repositório. |
| [cadencia/.env.example](cadencia/.env.example) | Modelo de configuração sem credenciais. |
| [cadencia/docs/](cadencia/docs/) | Uso, publicação, metodologia e validação. |
| Arquivos `*.py` na raiz e [tests/](tests/) | Gerador Python e seus testes. |

### 📚 Guias complementares

| Documento | Quando consultar |
|---|---|
| [Publicação](cadencia/docs/PUBLICACAO.md) | Hospedagem, domínio, e-mail, manutenção e recuperação. |
| [Cadastro, vínculo e planejamento](cadencia/docs/FLUXOS_V2.md) | Fluxos de atletas e treinadores, calendário e biblioteca. |
| [Atividades e evolução](cadencia/docs/FLUXOS_V3.md) | Registro de atividades, TSS e gráficos. |
| [Metodologia de aptidão](cadencia/docs/METODOLOGIA_APTIDAO.md) | Avaliações e limiares. |
| [Metodologia de carga](cadencia/docs/METODOLOGIA_CARGA.md) | Fórmulas, hipóteses e limitações. |
| [Validação](cadencia/docs/VALIDACAO.md) | Cenários testados e limites de verificação. |
| [Periodização em Python](PERIODIZATION.md) | Planos curtos e mesociclos do gerador. |

### 🤝 Contribua

Sugestões de usabilidade, modelos de sessão, correções e melhorias na documentação são bem-vindas. Abra uma [issue](https://github.com/tallesmedeiros/daniels_5k_planner/issues) ou envie um pull request com contexto e validação da alteração.

**Desenvolvido por Talles Medeiros.** 🏃‍♂️🚴

[Voltar à navegação ↑](#sumario)
