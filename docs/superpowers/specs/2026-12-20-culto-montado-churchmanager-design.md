# Culto montado no ChurchManager (entrega 1)

Desenho aprovado pelo dono em 20/12/2026. Contrato técnico: [docs/api/ponte-acoes.md](../../api/ponte-acoes.md).

## Objetivo

Quem cuida do culto monta, no painel do ChurchManager, o que acontece em cada momento: música, vídeo de apresentação, luz do palco, luzes do templo, câmera, telão e som. A Ponte do Culto recebe isso pronto, o operador só toca no momento, e o que for mudado na Ponte volta para o ChurchManager.

Faz parte de um pedido maior, dividido em quatro entregas:

1. Culto montado no ChurchManager (este documento).
2. Templo fiel e calibração do desenho 3D da Ponte.
3. Teatro no ChurchManager com simulação (depende de 1 e 2).
4. Painéis de luz e de som da Ponte.

## Decisões

- **Língua comum:** a lista de ações por momento usa o formato que a tela `/etapas` da Ponte já tem. O painel só monta o que a Ponte sabe executar e editar.
- **Catálogo:** a Ponte publica na API o que a igreja tem (cenas de luz, luzes e cenas do templo, mídias, cenas do OBS, posições da câmera do teto, ações da mesa, movimentos e os momentos padrão dela). O painel lê e mostra nas opções.
- **Onde mora:** as ações ficam no momento do culto (`WorshipServiceMoment`) e no momento do modelo de culto. O culto de domingo já nasce montado a partir do modelo.
- **Momento novo:** tipo "Apresentação" (`PRESENTATION`), que já abre com vídeo, luz do palco e luzes do templo.
- **Vídeo:** escolhe entre os arquivos do PC da igreja ou cola um link, que a Ponte baixa antes do culto. Enviar o arquivo pelo ChurchManager fica fora.
- **Luz:** nesta entrega escolhe cena que já existe. Criar cena com simulação entra na entrega 3.
- **Segurança:** estrobo, transmitir e gravar não são ações.
- **Conflito:** no painel vale o último que salvou e a tela avisa quando a mudança veio da Ponte. A Ponte manda a versão que tinha e recebe 409 se o painel mudou antes. Durante o culto vale o que está na Ponte.
- **Compatibilidade:** momento sem ações montadas (`null`) roda como hoje. Uma Ponte antiga ignora os campos novos.

## Frentes

| Frente | Área | Entrega |
|---|---|---|
| API | `apps/api` | Coluna de ações no momento, tipo `PRESENTATION`, ações nos modelos, catálogo (gravar pela chave da Ponte, ler pelo painel), ações no `roteiro`, rota para a Ponte devolver mudanças |
| Painel | `apps/admin` | Aba "Culto inteiro" com as ações de cada momento, editor de ações guiado pelo catálogo, momento "Apresentação", ações no editor de modelos, "trazer da Ponte", aviso de catálogo e de mudança vinda da Ponte |
| Ponte | `apps/ponte` | Publicar o catálogo, guardar e rodar as ações recebidas no roteiro, tipos novos `midia` e `movimento` na `/etapas`, modo "culto de hoje" na `/etapas` com envio de volta, baixar mídia por link |

## Tela do painel

- À esquerda, os momentos na ordem, cada um com suas ações em etiquetas (ícone e nome), e os botões Momento, Música e Apresentação.
- À direita, o momento escolhido: uma fileira de ícones com os tipos de ação (dica ao passar o mouse) e, abaixo, cada ação com suas opções vindas do catálogo.
- No topo, quando a Ponte recebeu o culto e de quando são as opções.
- Pouco texto, ícone com dica, pt-BR.

## Fora desta entrega

- Roteiro de teatro e criação de cenas de luz no painel (entrega 3).
- Envio de arquivo de vídeo pelo ChurchManager.
- A Ponte criar, apagar ou reordenar momentos do culto.

## Testes

Por decisão do dono, a prioridade é desenvolver. Cada frente mantém os gates do `AGENTS.md` passando (tipos, lint, testes que já existem, build), sem escrever suíte nova agora. A rodada de testes de ponta a ponta acontece no fim, com as três frentes juntas.
