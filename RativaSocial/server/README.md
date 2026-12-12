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

- `GET /health`: informa o serviço e modo de fundação.
- `GET /api/social/me`: valida a sessão central, cria o perfil social inicial e retorna o perfil.
- `PATCH /api/social/profile`: atualiza bio, visibilidade pública/privada e política de mensagens.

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

## Segurança e próximos passos

- Aplicar autorização de leitura e escrita no servidor para perfil privado, seguidores, amizades e bloqueios.
- Implementar endpoints de posts, Stories, seguir, amizade, mensagens, notificações, denúncias e bloqueios.
- Adicionar rate limits, limites de payload, validação de mídia e logs de moderação.
- Implementar expiração e limpeza agendada de Stories.
- Testar com duas contas e dois aparelhos antes de liberar a interface.
- Não guardar token central em D1, logs ou URLs.

## Estado

Infraestrutura criada e Worker implantado. A fundação do perfil está no ar, mas a rede social ainda não está pronta para uso público: feed, Stories, relações e mensagens ainda não têm rotas operacionais. A interface pública ainda não foi conectada ao backend.
