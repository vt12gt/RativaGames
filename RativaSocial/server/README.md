# Rativa Social — backend isolado

## Objetivo desta etapa

Preparar o backend social sem alterar o Portal, RativaSnack, RativaPolis, Workers existentes ou qualquer banco já utilizado pelos jogos.

## Infraestrutura planejada

- Um Worker novo e independente para a API social.
- Um banco D1 novo e exclusivo, conectado apenas pelo binding `SOCIAL_DB`.
- O Worker valida cada sessão chamando o endpoint central existente `/api/me`; não recebe senha, não emite token e não copia credenciais.
- O banco social guarda somente o identificador central do usuário, nickname e dados próprios da rede.
- Origem CORS inicial limitada ao GitHub Pages oficial do projeto.
- Nenhum deploy, criação de recurso Cloudflare ou alteração de binding foi executado nesta etapa.

## Arquivos

- `migrations/0001_social_schema.sql`: esquema inicial exclusivo do banco social.
- `worker.js`: base da API independente, validação remota da sessão e leitura/edição inicial de perfil/privacidade.

## Binding necessário quando autorizado

`SOCIAL_DB` — banco D1 NOVO, vazio e exclusivo da Rativa Social.

Variável opcional:
- `AUTH_API_URL`: URL da API central de autenticação; padrão atual: `https://ratopolis-api-dev-v30.juniorgmj69.workers.dev`.

## Rotas implementadas na fundação

- `GET /health`: saúde do serviço.
- `GET /api/social/me`: valida sessão central e cria/retorna perfil social inicial.
- `PATCH /api/social/profile`: altera somente bio, visibilidade do perfil e política de mensagens.

## Modelo de dados já preparado

Usuários sociais, publicações permanentes, Stories, seguidores, amizades com aceite, bloqueios, mensagens, denúncias e notificações. Stories possuem `expires_at`; a expiração e remoção no servidor será implementada junto do endpoint de Stories e da rotina agendada.

## Segurança antes de produção

- Validar identidade no servidor em cada rota privada.
- Nunca aceitar o ID do autor vindo do corpo da requisição.
- Aplicar regras de perfil privado, seguidores, amizades e bloqueios no servidor, não apenas na interface.
- Adicionar rate limits, limites de payload, validação de mídia, logs de moderação e política de retenção.
- Não armazenar token central em D1, logs ou URLs.
- Mensagens e mídia não devem ser públicas por padrão.
- Testar com duas contas e dois aparelhos antes de adicionar o link ao portal ou APK.

## Estado

Código de fundação preparado para revisão. Ainda não está implantado nem conectado à interface pública.
