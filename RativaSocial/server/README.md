# Rativa Social — backend isolado

## Infraestrutura provisionada

- Worker independente: `rativa-social-api`
- URL: https://rativa-social-api.juniorgmj69.workers.dev
- Banco D1 exclusivo: `rativa-social-db`
- Binding do Worker: `SOCIAL_DB`
- Região primária: ENAM (leste da América do Norte)
- Migração inicial aplicada e conferida: 9 tabelas sociais criadas.
- Acesso workers.dev habilitado; sem rota/domínio personalizado.
- Nenhum banco ou Worker dos jogos foi alterado.

## Autenticação

O Worker valida a sessão chamando `GET /api/me` na API central existente. Ele não recebe senha, não emite token e não armazena o token central. O banco social guarda o identificador central do jogador e dados próprios da rede.

## Rotas atualmente implantadas

- GET /health: informa o serviço.
- GET /api/social/me e PATCH /api/social/profile: perfil e preferências.
- GET /api/social/search?q=... e GET /api/social/users/:id: busca de pessoas e visualização de perfil com respeito à privacidade.
- POST /api/social/posts, GET /api/social/feed e DELETE /api/social/posts/:id: publicações permanentes em texto e feed com regras de visibilidade.
- POST/GET /api/social/stories: Stories em texto com expiração lógica de 24 horas.
- POST/DELETE /api/social/posts/:id/like: curtir/descurtir publicações.
- GET/POST /api/social/posts/:id/comments: listar e publicar comentários.
- GET /api/social/inbox: conversas recentes, última mensagem e contador de não lidas.
- POST/DELETE /api/social/users/:id/follow, GET /api/social/follow-requests e POST /api/social/follow-requests/:id/accept: seguir e aceitar pedidos de perfis privados.
- POST /api/social/users/:id/friend, GET /api/social/friend-requests, POST /api/social/friend-requests/:id/accept e GET /api/social/friends: amizade com aceite.
- POST/DELETE /api/social/users/:id/block: bloqueio.
- POST /api/social/messages e GET /api/social/messages/:userId: mensagens privadas com política de recebimento.
- GET /api/social/notifications: notificações.
- POST /api/social/reports: denúncias.

## Modelo de dados preparado

- `social_users`: perfil e preferências.
- `social_posts`: publicações permanentes.
- `social_stories`: Stories com data de expiração.
- `social_follows`: seguir/seguidores e pedidos pendentes para perfis privados.
- `social_friendships`: amizade com aceite.
- `social_blocks`: bloqueios.
- `social_messages`: mensagens privadas persistentes.
- `social_reports`: denúncias.
- `social_notifications`: notificações.

## Arquivos do projeto

- `migrations/0001_social_schema.sql`: esquema exclusivo do banco social.
- `worker.js`: API independente.
- `wrangler.toml`: configuração local do Worker e binding D1.

## Segurança, limites atuais e próximos passos

- Todas as rotas sociais exigem uma sessão central válida; o token não é gravado no D1.
- A API aplica limites de tamanho, validação de campos, CORS restrito e verificações de bloqueio/visibilidade nas rotas implementadas.
- A interface valida a sessão central, carrega perfil, feed, Stories, amigos e caixa de entrada; permite publicar texto, curtir/descurtir, comentar, buscar pessoas, abrir perfis, publicar Stories em texto, editar preferências e iniciar conversas privadas a partir da busca.
- Stories ainda são somente texto; upload de fotos/vídeos não foi implementado.
- Mensagens têm endpoints e uma interface inicial para buscar uma pessoa, abrir a conversa e enviar/ler mensagens. Presença em tempo real, caixa de entrada de conversas recentes e atualização automática ainda precisam ser construídas.
- Stories deixam de aparecer após 24 horas; a limpeza física periódica ainda não foi configurada.
- Rate limiting persistente, controles de moderação administrativa, testes ponta a ponta com duas contas reais e revisão de segurança continuam pendentes.
- A revisão encontrou e corrigiu a visualização das próprias publicações privadas no perfil e adicionou ação direta para iniciar conversa a partir da busca na área Mensagens.
- Não liberar para uso público até concluir esses testes.

## Estado

Infraestrutura isolada criada. API social v1 implantada com perfil, publicações em texto, feed, Stories em texto, seguidores, amizades, bloqueios, mensagens, notificações e denúncias. A interface foi conectada ao perfil, feed, publicação e lista de amigos. Ainda não está pronta para uso público: faltam testes de integração, upload de mídia, mensageria visual/tempo real, limpeza agendada de Stories e reforços de abuso/moderação.
