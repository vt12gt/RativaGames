# Rativa Social — fundação da primeira versão

Projeto separado em `/RativaSocial/`, dentro do repositório RativaGames.

## Decisões confirmadas
- Produto: Rativa Social, integrado ao ecossistema RativaGames.
- Identidade: reutilizar a sessão central `ratopolis_session_token` e validar em `/api/me`.
- Conexões: seguir/seguidores e amizade com aceite.
- Privacidade: cada usuário escolhe perfil público ou privado.
- Feed: publicações permanentes.
- Stories: expiração automática após 24 horas.
- Experiência: interface moderna inspirada em redes sociais, com presença e mensageiro no estilo MSN.

## Estado desta entrega
Esta é a **fundação visual e de sessão**, não uma rede social operacional. A tela confirma a sessão RativaGames quando aberta no mesmo domínio e mostra claramente que o backend social ainda não está conectado. Não simula envio de mensagens, publicação persistente, contagem de seguidores ou presença online.

## Próximas etapas técnicas
1. Definir e provisionar um serviço social isolado, sem alterar os bancos/serviços dos jogos.
2. Criar armazenamento próprio para perfis sociais, posts, stories, relações, mensagens, notificações, denúncias e bloqueios.
3. Implementar API autenticada que valide o token central no servidor; nunca confiar em nickname/ID enviado pelo navegador.
4. Implementar upload de mídia com validação de tipo/tamanho, URLs privadas quando necessário e limites contra abuso.
5. Implementar presença e mensagens em tempo real com WebSocket, controles de privacidade e moderação.
6. Testar com duas contas e dois aparelhos antes de adicionar o atalho ao portal ou APK.

## Regras de produto
- Feed não expira automaticamente; somente o autor ou moderação autorizada pode remover conteúdo conforme regras.
- Stories expiram em 24 horas por horário do servidor, não pelo relógio do aparelho.
- Relações de seguir e amizade são entidades diferentes.
- Perfil privado exige aprovação para seguir; amizade também exige aceite.
- Bloqueio impede seguir, solicitar amizade e enviar mensagens.
- Preferência de mensagens é independente da visibilidade do perfil.
- Mensagens privadas não aparecem no feed e não são públicas.
- Não reutilizar o feed temporário da comunidade existente como feed social: ele tem regras de expiração diferentes.

## URL planejada
`https://vt12gt.github.io/RativaGames/RativaSocial/Index.html`
