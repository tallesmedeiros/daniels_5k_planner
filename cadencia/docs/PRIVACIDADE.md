# Política de privacidade do Cadencia

Última atualização: 2 de janeiro de 2027.

O Cadencia é uma plataforma de planejamento e acompanhamento de treinos de endurance. Treinadores prescrevem planos; atletas registram e acompanham seus treinos. Esta política explica quais dados pessoais o Cadencia trata, para quê, com quem compartilha, por quanto tempo guarda e como você exerce seus direitos, conforme a Lei Geral de Proteção de Dados (Lei nº 13.709/2018, LGPD).

## Quem é o responsável

**Controlador:** Talles Henrique de Medeiros.

**Contato para qualquer assunto sobre seus dados:** talles.medeiros@gmail.com.

## Quais dados tratamos e para quê

### Conta

- Nome, e-mail, senha (guardada apenas como hash, nunca em texto), papel (atleta ou treinador) e o vínculo entre atleta e treinador.
- Foto de perfil, se você enviar uma.
- **Para quê:** criar e proteger sua conta, identificar você para o seu treinador e enviar e-mails de verificação e de recuperação de senha.

### Treinador: dados profissionais

- Registro profissional (CREF), região, cidade, especialidades, currículo e os documentos de formação que o treinador enviar.
- **Para quê:** verificar o registro profissional e, se o treinador quiser, mostrar o perfil no diretório de treinadores.

### Treinos

- Planos de treino, sessões prescritas e executadas, avaliações (VDOT, FTP, limiares), zonas de treino, disponibilidade semanal e cargas de treino calculadas.
- **Para quê:** montar, publicar e acompanhar o plano de treino. O treinador vinculado vê os treinos do atleta porque é essa a finalidade do serviço.

### Perfil do corredor (dado de saúde)

- Um relato livre que o atleta pode escrever sobre limitações, questões médicas, lesões, sono, estresse, rotina e medicações.
- Esse relato é **dado pessoal sensível** (art. 11 da LGPD). Só é tratado com o **consentimento específico** do atleta, pedido antes de salvar.
- **Para quê:** sugerir uma categoria de corredor que o treinador confirma e que ajusta a proposta de treinos semanais.
- **Análise automática:** quando a instalação liga essa função, o texto do relato é enviado à API da Anthropic (Claude) para sugerir a categoria. Vai **só o texto**, sem nome, e-mail ou outro identificador. O relato fica visível apenas para o próprio atleta e para o treinador vinculado, e o atleta pode apagá-lo a qualquer momento.

### Integrações que o atleta escolhe conectar

O atleta pode conectar contas de outros serviços. Cada conexão é autorizada pelo próprio atleta, na página do serviço, e pode ser revogada a qualquer momento. O Cadencia **só lê** esses dados; não escreve nada nesses serviços.

| Serviço | O que o Cadencia lê |
|---|---|
| Strava | atividades (inclusive as privadas, se autorizado) |
| Polar e Garmin | atividades e dados de treino do dispositivo |
| intervals.icu | atividades concluídas, dados de bem-estar (como carga de treino, VFC, frequência cardíaca de repouso, sono, peso e passos) e configurações de atleta (limiares por esporte) |

- O Cadencia **nunca pede sua senha nem sua chave pessoal de API** desses serviços. Os tokens de acesso ficam guardados **cifrados** no servidor.
- O Cadencia não guarda GPS, trajetos nem séries de dados por segundo vindas dessas integrações.
- **Compartilhamento com o treinador:** os dados importados ficam privados para o atleta. O treinador vinculado só os vê se o atleta marcar essa opção, que pode ser desmarcada a qualquer momento. Encerrar o vínculo com o treinador também encerra esse compartilhamento.

### Dados técnicos

- Um cookie de sessão, necessário para manter você conectado. O Cadencia não usa cookies de publicidade nem de rastreamento.
- Registros técnicos mínimos para segurança, como contagem de tentativas de acesso.

## Bases legais

- **Execução do serviço** que você contratou ou usa (art. 7º, V): conta, treinos e o vínculo com o treinador.
- **Consentimento** (art. 7º, I, e art. 11, I): integrações com outros serviços, compartilhamento dos dados importados com o treinador e o relato do perfil do corredor.
- **Legítimo interesse** (art. 7º, IX): segurança da plataforma e prevenção de abuso.

## Com quem compartilhamos

- **Seu treinador vinculado**, nos limites descritos acima.
- **Prestadores que fazem o serviço funcionar:** o provedor de hospedagem do servidor e do banco de dados, o provedor de envio de e-mails e, quando a análise automática do perfil do corredor estiver ligada, a Anthropic.
- **Os serviços que você conecta** (Strava, Polar, Garmin, intervals.icu) recebem apenas o que é necessário para a autorização e a leitura dos seus dados.
- O Cadencia **não vende** dados pessoais e não os usa para publicidade.

## Transferência internacional

Alguns desses prestadores ficam fora do Brasil. Na configuração atual, o servidor e o banco de dados estão nos Estados Unidos, e a Anthropic e os serviços de integração também processam dados no exterior. Essas transferências são feitas para executar o serviço que você usa e, no caso das integrações e do perfil do corredor, com o seu consentimento (art. 33 da LGPD).

## Por quanto tempo guardamos

- **Enquanto a conta existir**, guardamos os dados da conta e dos treinos.
- **Integrações:** ao desconectar um serviço, o Cadencia para de acessá-lo imediatamente e apaga o token. O histórico já importado continua salvo até você pedir a remoção, pelo botão **Remover histórico importado** ou ao desconectar escolhendo remover o histórico.
- **Perfil do corredor:** o relato fica guardado até você apagá-lo.
- **Registros técnicos** de integrações (eventos recebidos e tarefas concluídas) são apagados após 30 dias.
- **Exclusão da conta:** a pedido, pelo contato acima. Excluir a conta apaga os dados ligados a ela.

## Seus direitos

Você pode, a qualquer momento e sem custo:

- confirmar se tratamos seus dados e ter acesso a eles;
- corrigir dados incompletos ou desatualizados;
- pedir a eliminação, o bloqueio ou a anonimização de dados;
- pedir a portabilidade dos seus dados;
- revogar um consentimento, inclusive desconectando integrações e desmarcando o compartilhamento com o treinador;
- saber com quem seus dados são compartilhados.

Para exercer qualquer desses direitos, escreva para **talles.medeiros@gmail.com**. Você também pode apresentar reclamação à Autoridade Nacional de Proteção de Dados (ANPD).

## Segurança

Senhas são guardadas como hash. Tokens de acesso às integrações são cifrados (AES-256-GCM). A comunicação com o servidor usa HTTPS. O acesso aos dados de cada atleta é restrito ao próprio atleta e ao treinador vinculado, conforme as regras descritas acima.

## Custo

Conectar integrações e usar os recursos descritos aqui não tem custo para o atleta.

## Mudanças nesta política

Quando esta política mudar, a data no início será atualizada. Consulte esta página para ver a versão em vigor.
