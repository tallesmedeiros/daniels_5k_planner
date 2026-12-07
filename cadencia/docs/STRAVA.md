# Conexão com o Strava — Cadencia 4.2

O código oferece autorização individual do atleta, notificações de novas atividades, renovação da autorização e importação opcional do histórico de **1, 2, 3 ou 6 meses**. A integração começa desabilitada. Não basta instalar esta versão para conectar contas reais.

## Condição para ativação

A [política vigente da API](https://www.strava.com/legal/api_policy), consultada em 03/12/2026, contém restrições a análises e armazenamento persistente (§§5.4–5.5), cache comum de até sete dias (§6.2) e divulgação dos dados (§2.3). A autorização OAuth do atleta **não substitui uma autorização específica do Strava** para o uso proposto pelo Cadencia.

Esta implementação de histórico e indicadores deve ser ativada somente depois de obter autorização que cubra esses usos. `STRAVA_USAGE_APPROVED=true` registra uma configuração do operador: **não solicita aprovação, não constitui aprovação e não verifica um acordo com o Strava**. Sem essa configuração, o servidor bloqueia conexão e importação. A integração não oferece um modo alternativo que contorne as restrições.

O código mantém as atividades obtidas pela API e seus indicadores derivados disponíveis somente ao próprio atleta. Eles não alimentam os gráficos nem as notas apresentados ao treinador. Os registros manuais e os arquivos importados pelos fluxos existentes conservam suas permissões anteriores. Uma eventual autorização para compartilhar dados com treinadores exige revisão específica da implementação.

## O que o atleta verá

Após entrar no Cadencia como atleta, o painel inicial mostra a seção **Strava**. Com a instalação habilitada:

1. Leia o aviso de acesso e marque o consentimento.
2. Confirme a janela sugerida de **3 meses**, escolha **1, 2 ou 6 meses**, ou selecione **somente próximos treinos**.
3. Selecione **Conectar ao Strava** e autorize no site do Strava.
4. Retorne ao Cadencia. Novas atividades passam a ser recebidas por notificações e processadas em segundo plano.
5. Para acrescentar histórico posteriormente, escolha o período no painel da conexão e solicite a importação.

A senha do Strava é informada somente no Strava. O Cadencia não recebe essa senha. As permissões solicitadas permitem leitura das atividades autorizadas, inclusive privadas; não permitem criar ou editar treinos na conta Strava.

O histórico usa meses de calendário, com ajuste do último dia do mês. A janela termina no instante em que a solicitação é criada e permanece fixa durante a paginação. O painel atualiza o progresso em segundo plano e informa atividades descobertas, importadas, atualizadas, já presentes, filtradas ou indisponíveis. **Tentar novamente** retoma o mesmo lote e conserva resultados de itens concluídos. A fila continua mesmo se o atleta sair da tela.

## Configuração do servidor

Depois de confirmar a autorização de uso, registre o aplicativo na [página de API do Strava](https://www.strava.com/settings/api). Configure o domínio de retorno com o domínio público do Cadencia, sem caminho.

| Variável | Finalidade |
|---|---|
| `APP_ORIGIN` | Origem HTTPS pública do Cadencia, por exemplo `https://treinos.exemplo.com`. |
| `STRAVA_ENABLED` | `true` para habilitar a integração após a configuração. |
| `STRAVA_USAGE_APPROVED` | `true` somente após autorização específica para o uso documentado. |
| `STRAVA_CLIENT_ID` | Identificador do aplicativo cadastrado no Strava. |
| `STRAVA_CLIENT_SECRET` | Segredo do aplicativo; somente no servidor. |
| `STRAVA_TOKEN_KEY` | Chave de 32 bytes em hexadecimal para proteger os tokens no banco. |
| `STRAVA_WEBHOOK_TOKEN` | Segredo aleatório usado no caminho da notificação. |
| `STRAVA_VERIFY_TOKEN` | Outro segredo aleatório usado na verificação da notificação. |
| `STRAVA_SUBSCRIPTION_ID` | Identificador devolvido pelo registro da assinatura de notificações. |

Gere a chave localmente:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Gere separadamente cada token de notificação:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Não envie esses valores ao GitHub nem os cole em comentários de suporte. Mantenha a chave de criptografia na configuração do serviço e em seu procedimento protegido de recuperação; trocá-la sem migrar os tokens invalida as autorizações armazenadas.

O retorno OAuth será:

```text
https://SEU_DOMINIO/api/integrations/strava/callback
```

O endpoint de notificações é registrado pelo comando abaixo. Seu caminho contém um segredo e não deve ser publicado em logs ou documentação da instalação.

## Registrar as notificações

Inicie o servidor com as credenciais e os tokens configurados. O endpoint de verificação funciona antes de preencher `STRAVA_SUBSCRIPTION_ID`, permitindo registrar a assinatura.

Na pasta `cadencia/`, com as variáveis exportadas:

```bash
npm run strava:webhook -- create
```

No Docker Compose:

```bash
docker compose exec app npm run strava:webhook -- create
```

O comando imprime o identificador da assinatura. Preencha `STRAVA_SUBSCRIPTION_ID` com esse valor e reinicie o serviço. Para conferir a assinatura:

```bash
docker compose exec app npm run strava:webhook -- status
```

O comando reutiliza uma assinatura que já corresponda ao Cadencia. Se houver uma assinatura para outro endereço, ele informa o conflito e não a remove automaticamente. Nenhuma assinatura é criada na inicialização comum do servidor.

### Mac com Docker Desktop

O Strava não consegue entregar notificações a um endereço acessível apenas no Mac. Para testar a sincronização automática, use um servidor HTTPS público ou um túnel HTTPS de desenvolvimento apontando para a porta local 3000. Defina `APP_ORIGIN` com essa origem pública e acesse o Cadencia por ela durante o teste de autorização.

O Compose fornecido aceita a origem definida no `.env`. Depois de alterar a configuração:

```bash
docker compose up --build -d
```

Mantenha o domínio de retorno cadastrado no Strava compatível com a origem usada. Nunca exponha a porta do PostgreSQL para receber notificações; elas chegam ao servidor HTTP da aplicação.

## Dados, atualização e desconexão

- Cada atividade é identificada pelo ID do Strava. Repetição de notificações ou de uma janela de histórico atualiza o mesmo registro, sem duplicar sua carga.
- Os dados disponíveis de duração, distância, FC e ritmo são convertidos para o formato do Cadencia. O cálculo usa tempo decorrido, que inclui pausas. O detalhe exibe também o tempo em movimento quando informado pelo Strava. A potência média entra quando há medição do dispositivo. Dados ausentes ficam identificados como indisponíveis.
- Séries extensas podem ser reamostradas com aviso explícito. A comparação de intervalos depende da resolução e dos canais disponíveis.
- As atividades sincronizadas são espelhos de leitura. Para corrigir seus dados, altere a atividade no Strava; exclusões e os tipos de atualização cobertos pelas notificações são refletidos no Cadencia. A API não notifica toda alteração possível de uma atividade.
- Excluir um espelho localmente não exclui o treino no Strava. A exclusão local é preservada para impedir reimportações inesperadas dessa atividade.
- **Desconectar** interrompe importações e remove os registros provenientes da API, seus vínculos e análises derivadas. Planos prescritos, registros manuais e comentários/retornos escritos pelos usuários são preservados.
- Revogação pelo Strava também interrompe a integração e remove os dados correspondentes. Se a revogação remota estiver temporariamente indisponível, a exclusão local e a interrupção continuam valendo; a operação remota fica em fila de repetição. A credencial necessária permanece criptografada por no máximo sete dias. Se esse prazo terminar sem confirmação, ela é eliminada e o painel orienta conferir a revogação nas configurações do Strava.

### Calendário, cargas e check-in

Os treinos realizados têm cartões próprios nos calendários semanal e mensal. O histórico pode ser consultado mesmo sem planejamento. Um vínculo exibido no calendário vem de uma associação explícita ou de uma correspondência automática única com a publicação vigente. Abra o cartão e use **Ver no diário** para conferir as atividades da data.

Em corrida e ciclismo, registros de origens diferentes podem receber um aviso de possível duplicidade quando os horários de início, as durações e as distâncias medidas são compatíveis. O diário mantém os registros para revisão. Enquanto houver dúvida, o dia fica com carga incompleta para evitar dupla contagem. O atleta pode excluir a cópia local quando confirmar a origem.

O painel compara o tempo de corrida e ciclismo registrado nos últimos sete dias com as quatro semanas anteriores. A comparação requer pelo menos dois treinos da modalidade em cada semana de referência. Se o check-in de hoje indicar sono ruim, fadiga alta ou desconforto, o Cadencia sugere revisar um treino de qualidade publicado nos próximos dois dias, ou considerar um aumento de volume acima de 20% com pelo menos dois treinos também na semana atual. Esse limite é uma regra de triagem do produto. A decisão sobre o treino continua com o treinador e o atleta.

O check-in usa relato direto de sono, fadiga e desconforto, com PSE recente de uma sessão elegível quando disponível. São usados somente os registros visíveis à pessoa que consulta. Compartilhar o check-in com o treinador depende de consentimento separado e revogável. Os dados obtidos pela API do Strava e seus indicadores continuam privados para o atleta.

## Operação e manutenção

A migração aditiva **`006_strava.sql`** acrescenta as tabelas de conexão, autorização temporária, fila, controle de importação e limite global. **`009_readiness.sql`** armazena check-ins e permissões de compartilhamento. **`010_strava_history_progress.sql`** registra o progresso dos lotes. Preserve todas as migrações anteriores e faça backup antes de atualizar.

O processo web inicia o worker da fila. Os testes não iniciam esse temporizador automaticamente. A fila permanece no PostgreSQL após reinícios, usa tentativas com espera e permite retomar trabalhos interrompidos. O limite informado pelo Strava é compartilhado pela aplicação; atingir a cota adia importações, sem transformar a atividade em um treino de carga zero.

O aplicativo precisa da capacidade de atletas adequada no painel do Strava. Cadastrar um aplicativo não garante a aprovação de todos os atletas nem capacidade ilimitada. Consulte os [limites oficiais](https://developers.strava.com/docs/rate-limits/).

O administrador deve manter a política de privacidade da instalação acessível e compatível com o uso autorizado. Este guia técnico não substitui os acordos necessários nem a configuração das credenciais. O código não envia dados a modelos de IA.

Referências técnicas: [autenticação](https://developers.strava.com/docs/authentication/), [notificações](https://developers.strava.com/docs/webhooks/), [API](https://developers.strava.com/docs/reference/) e [alterações da plataforma](https://developers.strava.com/docs/changelog/).
