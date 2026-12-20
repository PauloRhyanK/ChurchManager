# Mídias simultâneas

Feito em 20/12/2026. Um vídeo no telão e até três áudios ao mesmo tempo, cada um com o seu volume, controlados ao vivo pela faixa **Tocando agora** do `/operador`. Serve à ação `midia` do culto montado ([contrato](../../../docs/api/ponte-acoes.md), seção "Várias mídias ao mesmo tempo") e, depois, ao teatro.

Código: [`pc/ponte/midias_ao_vivo.py`](../pc/ponte/midias_ao_vivo.py) (estado e regras), [`pc/ponte/midias_rotas.py`](../pc/ponte/midias_rotas.py) (rotas), [`pc/midias-ao-vivo.js`](../pc/midias-ao-vivo.js) e `.css` (faixa), [`pc/midias-tocador.js`](../pc/midias-tocador.js) (tocador).

## O que toca onde

| Mídia | Onde toca | Volume e mudo |
|---|---|---|
| Vídeo (ou imagem) no telão | Holyrics, pelo `PlayVideo` de sempre (`_projetar_midia`) | `MediaPlayerAction` com `volume` (0 a 100) e `mute` (API do Holyrics 2.19+) |
| Áudio (até 3) | Navegador do PC ligado à mesa, na **mesma página** do tocador do teatro: `/apresentacao/tocador` | Na própria página, por áudio |

- **O player do Holyrics é um só e guarda o volume.** Se a Ponte deixou o player baixo ou mudo, ela devolve 100 e som ligado antes do próximo vídeo que ela projeta. Ao parar um vídeo pela faixa, ela esmaece, para, fecha o telão e devolve o volume de antes (um vídeo tocado depois direto no Holyrics não sai mudo).
- A faixa lê o player (`GetMediaPlayerInfo`) a cada 2 s: vídeo que acabou some em uns 4 s; vídeo tocado direto no Holyrics também aparece na faixa.
- O tocador é o do teatro: a Ponte abre sozinha no PC da projeção (navegador que toca som sem toque), fora do modo treino. Só **um** tocador toca por vez; outro aberto fica parado. Ao abrir ou recarregar, áudio que já tocou ou que foi pedido há mais de 20 s **não toca de novo**.
- O estado fica na memória: reiniciar a Ponte zera, e nada volta a tocar sozinho.

## Acervo de áudio

- Pasta: `files/media/audio` do Holyrics (ao lado de `image` e `video`) quando existe; senão `pc/_audios` (fora do git).
- Chegam pela tela de sempre: **Conteúdo › Mídia** aceita MP3, WAV, M4A, AAC, OGG e FLAC e grava em `Ponte/<dia>/`, como os vídeos. Áudio não entra na lista do telão.
- No `/operador`, a aba **Mídia** ganhou a seção **Áudios**: o ▶ toca no PC ligado à mesa, junto com o que já toca. Tocado à mão não para ao trocar de momento.
- `acervo_de_audio()` devolve `[{"ref", "nome"}]` para o catálogo (`midias[].ref` com `de: "audio"`).

## As três funções do contexto (culto montado)

Entregues em `contexto` pelo `montar_contexto` do `app.py`. Assinaturas combinadas; não mudar.

```python
tocar_audio(ref=None, caminho=None, volume=100, som=True, loop=False, origem=None)
    # -> {"ok": bool, "erro": texto ou None, "id": texto}
volume_do_telao(volume, som)        # -> {"ok": bool, "erro": texto ou None}
parar_audios(origem=None)           # -> {"ok": bool, "erro": texto ou None, "parados": n}
```

- `tocar_audio`: exatamente um entre `ref` (nome no acervo) e `caminho` (arquivo já baixado). Recusa com `ok: false` e o motivo: arquivo que falta, já há 3 áudios tocando, tocador desligado e sem como abrir. Com o tocador desligado, a Ponte pede para abri-lo e o áudio começa quando ele ligar (até 20 s).
- `volume_do_telao`: manda o volume e o mudo ao player do Holyrics. Chamar **depois** de projetar o vídeo.
- `parar_audios()` sem origem para os áudios que algum momento começou (os que têm `origem`); os tocados à mão seguem. Com `origem`, para só os daquela origem. Parada com fade de 0,8 s.
- Nenhuma delas levanta exceção: erro volta em `erro`.

## Rotas

Mesma barreira das rotas do operador (`_barrar_operador`: PC local ou aparelho pareado; escrita com `X-Ponte-Operador: 1` e perfil que comanda).

| Rota | O que faz |
|---|---|
| `GET /api/midias` | o que toca agora (a faixa) |
| `GET /api/midias/acervo` | os áudios do PC |
| `POST /api/midias/tocar` `{ref, volume?, som?, loop?}` | toca à mão |
| `POST /api/midias/<id>/ajustar` `{volume?, mudo?}` | volume ou mudo ao vivo (`id` do vídeo: `telao`) |
| `POST /api/midias/<id>/parar` · `POST /api/midias/parar` | para um · para tudo |
| `POST /api/midias/abrir-tocador` | abre o tocador no PC da Ponte |
| `GET/POST /api/midias/tocador`, `GET /api/midias/arquivo/<id>` | só o tocador usa |

O ajuste ao vivo vale só para aquela hora e não volta ao ChurchManager.

## Falta conferir na igreja

Nada disto foi testado com equipamento real. Na simulação (`PONTE_SIMULAR=1`) o vídeo vai para um Holyrics de mentira e o áudio toca no navegador de quem abriu o tocador.

1. **Por onde o áudio sai para a mesa.** O tocador abre no PC da projeção, como no teatro. Conferir se a saída de som desse PC chega à mesa, em qual canal e com que nível. Se o som que vai à mesa for o do PC do som, abrir `/apresentacao/tocador` lá (o primeiro que abrir toca; o outro fica parado).
2. **Volume do vídeo pelo Holyrics.** Se `MediaPlayerAction {volume, mute}` muda mesmo o vídeo que está no telão, na versão da igreja (2.19 ou mais nova) e com a permissão `MediaPlayerAction` e `GetMediaPlayerInfo` no token.
3. Se o vídeo começa com o volume antigo por um instante antes do `volume_do_telao` chegar (a Ponte manda logo depois do `PlayVideo`).
4. Se `CloseCurrentPresentation` sozinho para o vídeo (a Ponte manda `stop` antes, como no teatro) e se o fade do vídeo (5 passos em 0,8 s) soa liso.
5. Se 50% no áudio e 50% no vídeo soam parecidos. O navegador usa curva quadrada (o meio da barra soa como meio); o Holyrics, a dele. Ajustar de ouvido.
6. Se a pasta `files/media/audio` existe no Holyrics da igreja (senão os áudios ficam em `pc/_audios`).
7. Se o navegador do tocador toca sem toque na tela (aberto com `--autoplay-policy=no-user-gesture-required`).
8. No celular, a faixa fica presa no rodapé da tela. O painel do operador já transborda para o lado num celular de 375 px (os selos de status do topo), e a faixa foi feita para ficar na parte visível mesmo assim.
