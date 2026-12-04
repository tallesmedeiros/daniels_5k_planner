# Garmin Connect — preparação da integração

O Cadencia 4.3 apresenta Garmin Connect como opção de origem por modalidade e inclui um cliente OAuth 2.0 com PKCE, testado com respostas simuladas. **A transferência automática Garmin ainda não está disponível nesta versão.** O botão de conexão permanece indisponível, inclusive se forem preenchidas credenciais.

O motivo é técnico: a documentação pública consultada confirma o fluxo OAuth, mas os contratos detalhados de entrega de atividades e configuração das notificações ficam nas ferramentas do aplicativo no Garmin Developer Portal. Sem esse contrato atual, o Cadencia não presume o formato de mensagens nem anuncia recebimento de atividades que ainda não implementou.

## Acesso necessário

Para atender vários atletas, o responsável precisa cadastrar o Cadencia no **Garmin Connect Developer Program**, criar o aplicativo e obter suas credenciais. A API pessoal da Garmin é destinada ao acesso individual aos próprios dados e não substitui a integração de uma plataforma com vários usuários.

Segundo a visão geral oficial consultada em **04/12/2026**, o acesso **Starter** recebe dados por Push e não inclui histórico anterior. O acesso **Enterprise** oferece Push ou Ping/Pull e histórico de um mês ou mais, conforme os recursos liberados ao aplicativo. Portanto, as opções de histórico de 1/2/3/6 meses do Strava não podem ser reproduzidas automaticamente para Garmin.

Referências: [visão geral](https://developer.garmin.com/gc-developer-program/overview/), [perguntas do programa](https://developer.garmin.com/gc-developer-program/enterprise/program-faq/) e [API pessoal](https://developer.garmin.com/gc-developer-program/personal/personal-faq).

## O que o código já verifica

O módulo `server/garmin-client.mjs` implementa os endpoints da [especificação pública OAuth 2.0 PKCE](https://developerportal.garmin.com/sites/default/files/OAuth2PKCE_1.pdf):

| Operação | Endereço oficial |
|---|---|
| Autorização do atleta | `https://connect.garmin.com/oauth2Confirm` |
| Troca e renovação de tokens | `https://diauth.garmin.com/di-oauth2-service/oauth/token` |
| Identidade da conta autorizada | `https://apis.garmin.com/wellness-api/rest/user/id` |
| Permissões concedidas | `https://apis.garmin.com/wellness-api/rest/user/permissions` |
| Remoção da autorização | `https://apis.garmin.com/wellness-api/rest/user/registration` |

O link de autorização contém o desafio SHA-256, nunca o verificador PKCE nem o segredo do aplicativo. As trocas usam formulário no servidor; o retorno deve corresponder ao cadastrado. A validade é lida da resposta do provedor, preservando a renovação dos tokens. Erros não devolvem mensagens brutas que possam conter credenciais.

Os testes cobrem PKCE com vetor conhecido, os endereços oficiais, permissões, desconexão, expiração, limites e erros. Eles não representam homologação do aplicativo pela Garmin ou uma conexão real.

## Seleção por modalidade e aparelho

A autorização da Garmin se refere à conta e às permissões concedidas. O filtro do Cadencia escolhe quais atividades dessa origem serão importadas. Selecionar Garmin para uma modalidade **não ativa a conexão** nem faz o sistema escolher outra origem silenciosamente enquanto ela estiver indisponível.

Os formatos Garmin podem conter esporte e subesporte, como corrida, corrida em esteira e ciclismo indoor. Arquivos FIT também podem incluir informações do dispositivo e de sensores. Esses dados permitem filtros quando presentes, mas não garantem um identificador individual de relógio em todas as atividades. Informações de sensores e acessórios não devem ser confundidas com o aparelho que gravou o treino. Dados desconhecidos não serão tratados como um dispositivo escolhido pelo atleta.

Referências: [decodificação de atividades FIT](https://developer.garmin.com/fit/articles/cookbook/decoding_activity_files.html) e [esportes/subesportes FIT](https://developer.garmin.com/connect-iq/core-topics/manifest-and-permissions/).

## Para concluir a transferência Garmin

Depois de cadastrar o aplicativo, conferir no portal os contratos vigentes de atividades, autenticação e entrega das notificações, alterações de consentimento e capacidades de histórico. A partir deles, será necessário implementar e validar o receptor, o conversor e os testes com os exemplos oficiais autorizados ao Cadencia. Não publicar credenciais, exemplos de atletas reais ou documentação confidencial do portal no repositório.

A implantação deve observar o acordo do aplicativo, a atribuição da origem Garmin e o consentimento do atleta, inclusive para compartilhar dados com seu treinador. A senha Garmin é informada somente à Garmin. O Cadencia não solicita essa senha e não usa automação de login ou endpoints privados do site para contornar o programa oficial.
