# 🏃‍♂️🚴 Cadencia — Studio de treinamento

**Planeje sessões, acompanhe seus atletas e visualize a evolução da carga de treinamento em um só lugar.**

O **Cadencia Studio 3.0.0** é uma aplicação web para atletas e treinadores de corrida e ciclismo. Organize a preparação em semanas e mesociclos, personalize treinos por blocos, registre atividades realizadas e acompanhe **TSS, ATL, CTL e TSB** pelo navegador.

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
- **Calendário semanal e mensal:** consulte os dias disponíveis para corrida e bicicleta ao organizar as sessões.
- **Biblioteca de treinos:** sessões leves, longas, tempo run/limiar, intervalados, fartleks e velocidade/repetições, com filtros por nível.
- **Editor visual por blocos:** combine aquecimento, estímulos, recuperações e desaquecimento, usando tempo ou distância e orientações de execução.
- **Prescrição de intensidade:** zonas, ritmo, percepção subjetiva de esforço (PSE), frequência cardíaca ou potência, conforme a modalidade.
- **Rascunho e publicação:** prepare alterações e publique uma versão quando estiver pronta para o atleta.
- **Avaliações com histórico:** registre VDOT, FTP, potência crítica, velocidade crítica e limiares, com data, método e justificativa.

### 🏃 Para atletas

- **Comece com ou sem treinador:** enquanto estiver sem vínculo, organize seus próprios planos e avaliações.
- **Consulte seus treinos:** veja a versão publicada pelo treinador e as orientações de cada sessão.
- **Informe sua disponibilidade:** mantenha os dias preferenciais de corrida e bicicleta atualizados.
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
| Calendário | Corrida e bicicleta, com **uma sessão por dia**. |
| Atividades realizadas | Corrida, ciclismo, musculação e outras modalidades. |
| Reavaliação | Prazo inicial de **84 dias**, configurável por métrica. |
| Dispositivos e plataformas | Garmin, Polar, Strava e Intervals.icu ainda não integrados. O registro de atividades é manual. |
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
8. Acompanhe os registros em **Carga e evolução**.

### Sou atleta

1. Crie sua conta e preencha **Meu perfil** e sua disponibilidade.
2. Se tiver treinador, use **Inserir código do treinador** com a conta do mesmo e-mail informado por ele. O código vale por **7 dias** e tem uso único.
3. Se preferir treinar sem treinador, use **Criar plano** e monte suas semanas pela **Biblioteca**.
4. Consulte o **Calendário** e leia as orientações de cada sessão.
5. Depois de treinar, registre a atividade em **Carga e evolução**.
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

Os comandos usam **Bash**, disponível no Linux, macOS e WSL no Windows. No Windows, utilize Docker Desktop com integração WSL. Instale pelas páginas oficiais: [Git](https://git-scm.com/downloads), [Docker Compose](https://docs.docker.com/compose/install/) e, para execução nativa, [Node.js](https://nodejs.org/en/download).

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

O Compose combina automaticamente esses dois arquivos nos comandos comuns desta pasta. Veja as [regras oficiais de combinação](https://docs.docker.com/compose/how-tos/multiple-compose-files/merge/).

> ⚙️ **Alterar somente `.env` não basta para produção.** O `compose.yaml` fixa `NODE_ENV=development` e `APP_ORIGIN=http://localhost:3000`; o arquivo complementar substitui esses valores. Preserve-o durante atualizações e operações de rotina.

A porta da aplicação continua restrita ao servidor. O PostgreSQL não publica porta no host; mantenha essa configuração e `DATABASE_SSL=disable` para a conexão interna deste Compose.

### 4. Configure o HTTPS

Edite `/etc/caddy/Caddyfile`. Em um servidor dedicado ao Cadencia, use:

```caddyfile
treinos.seudominio.com.br {
    reverse_proxy 127.0.0.1:3000
}
```

Se já houver outros sites, acrescente o bloco à configuração existente. O domínio deve coincidir com `APP_ORIGIN`.

```bash
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl enable --now caddy
sudo systemctl reload caddy
docker compose up --build -d
docker compose logs --tail=100 app
```

Com o Caddy ativo, DNS correto e portas disponíveis, o certificado é obtido e renovado automaticamente. Consulte os [requisitos de HTTPS automático](https://caddyserver.com/docs/automatic-https).

### 5. Confira o acesso externo

Abra `https://treinos.seudominio.com.br` no navegador e teste a conta inicial. Confira também:

```bash
curl --fail https://treinos.seudominio.com.br/api/health
```

Espere `{"status":"ok"}`. Teste cadastro de atleta, vínculo e publicação de um plano antes de disponibilizar o endereço ao grupo.

**Acesso privado sem domínio:** para experimentar remotamente, use a configuração local, sem o arquivo de produção, e abra um túnel a partir do seu computador:

```bash
ssh -N -L 3000:127.0.0.1:3000 usuario@IP_DO_SERVIDOR
```

Com o túnel aberto e a porta 3000 livre no computador, acesse [http://localhost:3000](http://localhost:3000). Esse acesso não publica o site para outros usuários.

<a id="render"></a>
## ☁️ Hospedagem no Render

O repositório inclui um **Blueprint**, arquivo que descreve o serviço web e o PostgreSQL gerenciado.

1. Entre no [Render](https://render.com/) e escolha **New → Blueprint**.
2. Conecte o GitHub e selecione `tallesmedeiros/daniels_5k_planner`, ou um fork seu com a mesma estrutura.
3. Escolha a branch com a aplicação. Neste repositório, use `main`.
4. Use **Blueprint Path: `render.yaml`**, da **raiz do repositório**.
5. Confira `cadencia-studio-web` e `cadencia-studio-db` e preencha `ADMIN_EMAIL`, `ADMIN_NAME` e `ADMIN_PASSWORD`.
6. Revise os valores e confirme a criação. **A configuração utiliza planos pagos**; consulte os preços apresentados no painel.
7. Aguarde o deploy e abra a URL HTTPS exibida no serviço web.
8. Verifique `/api/health`, login, cadastro e vínculo.

| Configuração | Valor fornecido |
|---|---|
| Blueprint Path | `render.yaml` da raiz |
| Root Directory | `cadencia`, definido por `rootDir: cadencia` |
| Dockerfile e contexto | `./Dockerfile` e `.`, relativos à pasta do serviço |
| Migração antes do deploy | `npm run migrate` |
| Health check | `/api/health` |
| Origem inicial | Obtida de `RENDER_EXTERNAL_URL` |
| Deploy automático de código | Desativado (`autoDeployTrigger: off`) |

**Há dois arquivos `render.yaml`:** o da raiz foi preparado para este repositório; `cadencia/render.yaml` serve ao pacote independente colocado na raiz de outro repositório. Apenas mudar o Blueprint Path não configura a pasta de execução.

Após confirmar o primeiro login, remova `ADMIN_PASSWORD` das variáveis **do serviço no Render** e aplique a alteração. A conta já está no banco. Essa orientação difere do Compose, que exige a variável preenchida.

Para domínio próprio, adicione-o no serviço, configure o DNS e defina `APP_ORIGIN=https://seu-dominio`, sem caminho. Use esse endereço para acessar o sistema. Para novas versões, revise as mudanças e execute o deploy manual pelo painel. A sincronização do Blueprint tem configuração própria de **Auto Sync**.

📖 Consulte o [guia de publicação](cadencia/docs/PUBLICACAO.md), a [referência de Blueprints](https://render.com/docs/blueprint-spec) e a [documentação de subdiretórios](https://render.com/docs/monorepo-support).

<a id="configuracao"></a>
## ⚙️ Configuração e recuperação de senha

| Variável | Finalidade |
|---|---|
| `POSTGRES_PASSWORD` | Senha do PostgreSQL criado pelo Compose. Use caracteres hexadecimais. |
| `DATABASE_URL` | Conexão com PostgreSQL; fornecida pelo Compose ou Blueprint nesses modos. |
| `DATABASE_SSL` | `disable` na conexão interna fornecida; `require` para banco externo com TLS e certificado válido. |
| `NODE_ENV` | `development` localmente; `production` na hospedagem com HTTPS. |
| `PORT` | Porta interna: 3000 no Compose; 10000 no Blueprint. |
| `APP_ORIGIN` | Endereço completo do site, sem caminho: `http://localhost:3000` ou `https://seu-dominio`. |
| `ADMIN_EMAIL`, `ADMIN_NAME`, `ADMIN_PASSWORD` | Dados do treinador inicial, criado somente se não houver usuários. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE` | Servidor de e-mail, porta e opção de TLS implícito. |
| `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | Credenciais e remetente autorizado para recuperação de senha. |

Para habilitar e-mail, preencha as variáveis SMTP conforme seu provedor. Exemplo de formato:

```dotenv
SMTP_HOST=smtp.seu-provedor.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=seu-usuario
SMTP_PASSWORD=SUA_CREDENCIAL_SMTP
SMTP_FROM="Cadencia <contato@seudominio.com.br>"
```

Na porta 587, `SMTP_SECURE=false` permite negociar STARTTLS. Para TLS implícito na porta 465, o valor usual é `true`. Siga as exigências do provedor e teste a entrega.

No Compose, aplique alterações do `.env` recriando o serviço:

```bash
docker compose up -d --force-recreate app
```

Sem SMTP, o treinador ainda pode gerar e entregar links de recuperação para atletas já vinculados. DNS e entrega de e-mail precisam ser verificados na instalação real.

<a id="manutencao"></a>
## 💾 Backups e atualizações

### Faça uma cópia do banco

Na pasta `cadencia/`, com o banco do Compose ativo:

```bash
mkdir -p "$HOME/cadencia-backups"
chmod 700 "$HOME/cadencia-backups"
umask 077
docker compose exec -T db pg_dump -U cadencia -d cadencia -Fc > "$HOME/cadencia-backups/cadencia-$(date +%Y%m%d-%H%M%S).dump"
```

O arquivo fica fora do repositório. Confira o sucesso do comando e guarde outra cópia protegida fora do servidor. Preserve também `.env` e a configuração de hospedagem com acesso restrito. Exportar apenas um plano em JSON não substitui o backup do banco.

Substitua `SEU_BACKUP.dump` pelo nome gerado para conferir sua leitura:

```bash
docker compose exec -T db pg_restore --list < "$HOME/cadencia-backups/SEU_BACKUP.dump"
```

Teste a restauração em **banco separado e vazio**, antes de precisar recuperar a instalação:

```bash
docker compose exec -T db createdb -U cadencia cadencia_restore_check
docker compose exec -T db pg_restore -U cadencia -d cadencia_restore_check --no-owner --no-privileges --exit-on-error < "$HOME/cadencia-backups/SEU_BACKUP.dump"
```

O exemplo não substitui o banco ativo. Se o banco de verificação já existir, escolha outro nome vazio. Conferir a listagem é apenas uma etapa inicial; teste a restauração e inspecione os dados.

No Render, use os mecanismos de backup/exportação disponíveis no plano. O Blueprint mantém o banco sem acesso público externo; consulte o [guia](cadencia/docs/PUBLICACAO.md) para operar pela conexão privada.

### Atualize uma instalação com Docker

Faça backup primeiro e confira as mudanças da versão. Na pasta `cadencia/`, em uma cópia na branch de implantação com upstream configurado:

```bash
git pull --ff-only
docker compose up --build -d
docker compose logs --tail=100 app
```

Se houver conflitos com alterações locais, revise-os antes de continuar. Na VPS, preserve `compose.override.yaml`; ele mantém o modo de produção nesses comandos.

As migrações pendentes são aplicadas ao iniciar. Para atualizar das versões 1 ou 2, mantenha banco e histórico de migrações; a versão 3 acrescenta `003_training_load.sql`. Não apague volumes nem reescreva migrações antigas para atualizar. Reverter apenas o código não reverte alterações do banco.

Confira `/api/health`, login, planos e atividades. Sem Docker, instale as dependências atualizadas, execute a migração com as variáveis carregadas e reinicie o processo. No Render, a migração integra o deploy configurado.

<a id="problemas"></a>
## 🆘 Solução de problemas

| Situação | O que conferir |
|---|---|
| `docker compose` não é reconhecido | Instale o plugin Compose e confira se o Docker está ativo. |
| `Permission denied` no Docker | Confira as permissões conforme a instalação da sua distribuição. |
| Variável obrigatória ausente | Crie `.env` em `cadencia/` e preencha `POSTGRES_PASSWORD` e os dados da conta inicial. |
| Porta 3000 ocupada | Pare o processo conflitante. Se mudar a porta publicada, ajuste também a origem fixada em `environment` no Compose. |
| Login ou gravação falha por origem | Acesse exatamente `APP_ORIGIN`, incluindo protocolo, domínio e porta. Localmente, use `localhost`. |
| Login falha por HTTP em produção | Use HTTPS e confira o proxy; os cookies de sessão são seguros nesse modo. |
| Alterei `ADMIN_PASSWORD`, mas a senha não mudou | A variável serve apenas à criação inicial. Use recuperação de senha ou o procedimento administrativo documentado. |
| `DATABASE_URL` ausente sem Docker | Carregue `.env` com `node --env-file=.env` ou use `npm run dev`. |
| Falha de senha do banco após editar `.env` | O volume existente conserva a senha anterior; editar a variável não altera o usuário dentro do PostgreSQL. |
| VPS continua em desenvolvimento | Confira `compose.override.yaml` e execute `docker compose up -d`. |
| Render não encontra os arquivos da aplicação | Use `render.yaml` da raiz e `rootDir: cadencia`. |
| Não consigo publicar | Confira pelo menos 2 semanas e 3 sessões de corrida/bicicleta em cada semana. |
| Atleta não vê alterações | Use **Revisar e publicar**; salvar rascunho não atualiza a versão publicada. |
| Carga indisponível | Confira duração, intensidade, data e avaliações válidas para a atividade. |
| E-mail não chega | Confira SMTP, remetente autorizado e spam; teste no provedor real. |

Para investigar no Docker:

```bash
docker compose ps
docker compose logs --tail=100 app
docker compose logs --tail=100 db
```

Ao abrir uma issue, informe resultado esperado, forma de instalação e erro sem senhas ou dados pessoais. Não publique `.env`, backups ou URLs com credenciais.

<a id="python"></a>
## 🐍 Daniels 5K Planner — gerador Python

O gerador transforma um resultado de prova em **VDOT estimado**, zonas de ritmo e plano semanal para 5 km, retornando um `pandas.DataFrame`. Oferece seleção por fase, distribuição semanal, escalonamento de volume, descrições e um módulo de feedback para ajustes futuros.

Aceita janelas a partir de **2 semanas** e mesociclos explícitos. Suas regras são próprias: o limite de 52 semanas citado anteriormente pertence à aplicação web.

### Instalação e primeiro exemplo

Tenha Python com suporte a ambientes virtuais; o exemplo foi verificado com Python 3.12. As dependências externas são **NumPy e pandas**.

Na **pasta acima do repositório clonado**, aquela que contém `daniels_5k_planner/`, execute:

```bash
python3 -m venv .venv-cadencia
source .venv-cadencia/bin/activate
python -m pip install numpy pandas
```

O pacote está na própria raiz do repositório e não inclui configuração para `pip install .`. Crie `exemplo_5k.py` **ao lado da pasta `daniels_5k_planner/`**, e não dentro dela:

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
