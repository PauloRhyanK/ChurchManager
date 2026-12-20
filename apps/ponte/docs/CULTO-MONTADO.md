# Culto montado no ChurchManager (lado da Ponte)

Contrato: [`docs/api/ponte-acoes.md`](../../../docs/api/ponte-acoes.md). Desde 20/12/2026.

A ideia: cada momento do culto pode vir do ChurchManager com o que ele faz
(luz, câmera, telão, vídeo…). A Ponte roda essas ações no lugar das da etapa
padrão. Quem está no PC da projeção pode mudar na hora, e a mudança volta ao
ChurchManager. Tudo isso só acontece no **PC principal** (o do Holyrics).

## O que chega

O roteiro (`services/next`) traz em cada item `acoes` e `acoesVersao`
(`ponte/roteiro.py`).

- `acoes: null`: o item não foi montado, e a Ponte faz exatamente o que fazia antes.
- `acoes: []`: o item foi montado sem nada, e tocar nele não aciona nenhum equipamento.
- `acoes: [...]`: as ações, no mesmo formato da tela `/etapas` (`ponte/ajustes.py`).
- Um `kind` desconhecido (como `PRESENTATION`) conta como momento comum.

Durante o culto continua valendo a regra de congelar: uma versão nova vinda do
painel fica pendente, e o que já está carregado não muda.

## O que roda

O operador toca no item no `/operador`. Também vale pelo painel ao vivo, pelo
celular do músico ou trocando de música no louvor. Em todos esses casos:

1. As ações viram passos do motor (`ponte/culto_montado.py`, mesmo caminho da `/etapas`).
   - Uma ação que não vale nesta Ponte vira **um passo com erro**, e as outras rodam.
2. Elas rodam como uma etapa: luz fixa, passos críticos esperando o "Sim", foto para o Desfazer (8 s) e "desfazer depois de X min".
3. Se o item casa com uma etapa da ordem (Pré-culto → `pre_culto`), o ponteiro da ordem anda, mas a cue dela **não** roda.
   - Sem etapa que case, o Desfazer usa a chave `item:<id>`.

Tipos novos de ação, na tela e no motor:

- **`midia`**: vídeo ou imagem no telão, ou um áudio por cima, de um arquivo (`ref`) ou de um `link` https.
  - Sempre com `loop`, `som` (mudo sem perder o volume) e `volume` de 0 a 100.
  - Por momento: uma mídia de telão e até três áudios. Passar disso recusa ao salvar; o que vier a mais do ChurchManager vira passo com erro.
  - Quem toca o áudio e aplica o volume do vídeo é `ponte/midias_ao_vivo.py` (outra entrega), pelas funções `tocar_audio`, `volume_do_telao` e `parar_audios` do contexto.
    - Sem `tocar_audio`, o passo de áudio dá erro "tocador de áudio ainda não disponível" e os outros rodam.
    - Sem `volume_do_telao`, o volume do vídeo é ignorado.
  - Ao entrar em outro momento, os áudios que um momento começou param (`parar_audios()`); os tocados à mão seguem.
  - A Ponte baixa o link antes do culto: vídeo e imagem para `Ponte/<dia>/` na pasta do Holyrics, áudio para `<DADOS>/_midia_audio/`.
  - O estado aparece na conferência do Plano do dia, no ponto "Mídia".
  - Se o arquivo não está pronto, só esse passo dá erro.
- **`movimento`**: toca um movimento salvo da tela de movimentos, ou para (`id: null`).
  - Usa as mesmas travas da tela: com a calibração aberta, recusa, e o beam passa pelas regras dele.

Estrobo, transmitir, gravar e reset **não** são ações (`ajustes.TIPOS_DE_PASSO` não as aceita).

## O que volta

Na `/etapas`, no modo **Culto de hoje**, o operador vê os itens do culto com o
que cada um faz e muda com o mesmo editor. Só o PC da projeção muda.

- **Salvar** vale na hora. A mudança fica guardada em `_culto_acoes.json`.
- Ela é enviada por `PUT …/services/:id/moments/:id/actions` com a `base` de quando a edição começou.
- **Sem internet**, ela roda do disco e é enviada quando a rede volta (a Ponte tenta de novo a cada minuto).
- **409**: o mesmo momento foi mudado no painel. A tela mostra o que está lá e o operador escolhe entre:
  - **Ficar com o do painel**;
  - **Mandar o da Ponte** de novo, com a base nova.
- **"Voltar à etapa padrão"** manda `acoes: null`.

O **catálogo** (o que a igreja tem: cenas de luz, câmeras, mídias, movimentos,
etapas padrão…) vai por `PUT …/ponte/catalog`.

- Envia ao abrir e quando algo muda, no máximo uma vez a cada 2 minutos.
- Falha de rede só vai para o log.
- A nuvem no topo da `/etapas` diz quando foi o último envio.

Se o ChurchManager ainda não tem as rotas novas (404), nada quebra:

- o catálogo espera 15 min para tentar de novo;
- as mudanças ficam guardadas no PC.

## Arquivos

- `ponte/culto_montado.py`: passos, cliente dos dois PUT e as mudanças guardadas.
- `ponte/catalogo.py`: monta e publica o catálogo.
- `ponte/midia_link.py`: baixa as mídias por link.
- O catálogo inclui áudios só se `ponte.midias_ao_vivo.acervo_de_audio()` existir.
- `ponte/culto_rotas.py`: `/api/culto-montado` (GET, `salvar`, `conflito`).
- `app.py`: o bloco "culto montado no ChurchManager", ao lado do Desfazer dos momentos.
- `etapas.js`: os modos "Etapas padrão" e "Culto de hoje".

## Não conferido na igreja

Nada disto rodou com o equipamento real. Só foi visto na simulação (`PONTE_SIMULAR=1` com um ChurchManager falso). Falta conferir na igreja:

- vídeo e imagem no Holyrics de verdade:
  - `loop` depende do Holyrics;
  - volume e mudo do vídeo dependem do tocador da outra entrega (`MediaPlayerAction` do Holyrics);
- áudio tocando por cima do vídeo, e parando ao trocar de momento;
- movimento de luz e beam no palco;
- download de link grande (o Google Drive pede confirmação para arquivos grandes e isso não é tratado).
