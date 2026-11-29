# Integração com o Holyrics

Pesquisa de 29/11/2026, a partir da documentação oficial do Holyrics. **Nada
disto foi conferido na instalação da igreja** (Holyrics 2.30.0); a seção
"Conferir na igreja" lista o que falta.

## Decisão

O Holyrics continua sendo o acervo permanente e quem projeta. A Ponte cuida
da experiência do operador. Todo acesso passa por
[`ponte/projecao.py`](../pc/ponte/projecao.py), que define os verbos do
operador (buscar, mostrar, voltar, passar, criar música…). As telas não
sabem como o Holyrics é acessado. Hoje há um adaptador, a API oficial; outro
adaptador entra sem mexer nas telas.

| Via | Usar? | Motivo |
|---|---|---|
| API oficial (`POST :8091/api/<Ação>?token=`) | **sim, sempre que existir a ação** | Documentada, com permissão por ação |
| `popup-createsong` (abre o editor de música preenchido) | **sim, para criar música sem Holyrics Plan** | Oficial, sem Plan, só do próprio PC; a pessoa confere e salva no Holyrics |
| Texto com `##(Parte)` para colar | sim, como último recurso | Sintaxe oficial da letra (descrição do slide) |
| **Pesquisa web do Holyrics** com script da Ponte | **sim** | Contrato oficial (`WebSearch_JavaScript`): o Holyrics busca, no mesmo PC, as músicas preparadas na Ponte; o operador salva pelo próprio Holyrics |
| Arquivo de importação (JSON "Holyrics File") | sim, como alternativa | Gerado pela Ponte com as preparadas; formato tirado de uma exportação real, não documentado oficialmente |
| Escrita direta no banco (`files/database.db`) | **não** | Formato não documentado (relatos de conteúdo cifrado) e os termos de uso proíbem engenharia reversa |
| Automação da interface (Swing/Java) | **não** | Frágil; a API já cobre o necessário (`RunActions`, `SetInterfaceInput`) |

## O que a Ponte usa e como

| Função | Ação | Plan? | Observação |
|---|---|---|---|
| Acervo, busca | `GetSongs`, `SearchSong` (com `lyrics: true` busca na letra) | não | `GetSongs` em cache de 2 min |
| Ver letra e slides | `GetSong` | não | `slides[].slide_description` = parte |
| Projetar música | `ShowLyrics {id, initial_index}` | não | `initial_index` (2.23+) reabre no slide certo |
| Versículo | `ShowVerse {references: "Jo 3:16"}` (padrão); com `formato: auto`, `id` BBCCCVVV e intervalo em `ids` | não | `auto` não depende das siglas; `version` e `quick_presentation` são configuráveis |
| Imagem / apresentação convertida | `ShowImage {file: "Ponte/<dia>/x.png"}` | não | Relativo à aba Imagens (`files/media/image`) |
| Passar, tirar, tela preta | `ActionNext/Previous/GoToIndex`, `CloseCurrentPresentation`, `SetF10` | não | — |
| Enviar a lista do culto | `AddToPlaylist` (lista de **mídia** selecionada) | não | **Sem** `event_id`, que exige Plan |
| Criar música | `CreateItem` (objeto `Lyrics`: `slides`, `order`, `key`) | **sim** | Só com Plan, permissão no token e `holyrics.permitir_escrita_no_acervo: true` |
| Atualizar música | `EditItem` | **sim** | Sem Plan: texto pronto + instrução, ou "criar versão" |
| Diagnóstico | `GetVersion`, `GetHolyricsPlanInfo`, `GetTokenInfo` | não | **Nunca** `CheckPermissions`: ele abre um pedido de permissão na tela do Holyrics |

**Voltar ao anterior:** não existe na API. A Ponte guarda o que estava no
telão antes de cada projeção (música + slide, versículo, imagem) e reabre só
a pedido. Opção nativa: `operador.versiculo.rapido` usa `quick_presentation`,
que mostra o versículo sem fechar a apresentação atual.

**Simulador:** o Holyrics de mentira agora recusa ação desconhecida (antes
aceitava qualquer uma) e responde "precisa de assinatura" para as ações de
escrita no acervo, como o da igreja respondeu em 12/11/2026.

## Músicas preparadas (sem Holyrics Plan)

O que é revisado em Conteúdo › Nova/mapa e não pode ser gravado pela API fica
em **Conteúdo › Preparadas**. Dali ela chega ao acervo por três caminhos
oficiais, e o Holyrics é quem grava:

1. **Abrir no Holyrics:** `popup-createsong` abre o editor de música
   preenchido. Confira e salve lá.
2. **Pesquisa web:** baixe `/holyrics/script.js` e instale no Holyrics como
   script de pesquisa web de letras (o menu exato fica a conferir). A
   pesquisa do Holyrics passa a achar as preparadas em `127.0.0.1`.
3. **Arquivo de importação:** `/api/conteudo/exportar-holyrics` baixa todas
   as que estão esperando, para Músicas › Importar.

Além disso:
- **Organizar a lista de músicas do Holyrics:** deixa a lista selecionada na
  mesma ordem das músicas da lista do culto. Como a API não tem ação de mover,
  a Ponte remove tudo e adiciona de novo, sem `event_id`.
- **Duplicidade pela letra:** além do título, a Ponte procura no acervo um
  trecho do refrão ou do primeiro verso (`SearchSong` com `lyrics`).

## Mídia e PowerPoint

- PowerPoint **nunca** é aberto no Holyrics. A Ponte converte em imagens
  antes ([`ponte/midia.py`](../pc/ponte/midia.py)): PowerPoint em segundo
  plano (COM, Windows) ou LibreOffice para PDF; PDF para PNG com PyMuPDF,
  Poppler ou Ghostscript. Nenhum deles é obrigatório: a tela mostra o que
  existe no PC.
- O Holyrics atualiza a lista de imagens sozinho, **exceto durante uma
  apresentação ativa**. Importe antes do culto.
- Texto de PDF de mapa musical: PyMuPDF/pypdf quando instalados; senão, uma
  leitura simples (PDF de Word/Docs). PDF digitalizado (foto) não tem texto.

## Conferir na igreja (antes de confiar)

1. `GetVersion` e `GetHolyricsPlanInfo` (tela Conteúdo › rodapé, ou
   `/api/conteudo/diagnostico`).
2. Permissões do token para: `GetSongs`, `GetSong`, `SearchSong`,
   `ShowLyrics`, `ShowVerse`, `ShowImage`, `AddToPlaylist`,
   `GetCurrentPresentation`, `GetHolyricsPlanInfo`, `GetTokenInfo`.
3. `popup-createsong` abre o editor? Salva sozinho ou só abre? Exige token?
4. `ShowVerse {id}` abre na Bíblia e no tema da igreja? Intervalo com `ids`?
5. `ShowLyrics {initial_index}` abre no slide certo?
6. Imagem copiada para `files/media/image/Ponte/<dia>/` aparece sem
   reiniciar o Holyrics?
7. Se `##(Refrão)` colado vira a descrição do slide.
8. Conversão real de um PPTX e de um PDF no PC da projeção.
9. O menu onde se instala o script de pesquisa web e se ele acha as músicas
   em `http://127.0.0.1:8700`.
10. Se Músicas › Importar aceita o JSON gerado pela Ponte e o que faz com o
    título repetido.
11. `PlayVideo` com vídeo importado para `files/media/video/Ponte/<dia>/`.

## Fontes

- API oficial: <https://github.com/holyrics/API-Server> (README em português e inglês)
- JavaScript interno: <https://github.com/holyrics/jslib>
- `popup-createsong`: <https://github.com/holyrics/Scripts/blob/main/i18n/en/ApiPopupCreateSong.md>
- Textos da interface e changelog: <https://github.com/holyrics/i18n>
- Plano e preços: <https://holyrics.com.br/holyrics_plan.html>
- Termos de uso: <https://www.holyrics.com.br/terms>
- Rótulo de slide: <https://holyrics.com.br/tips/slide_label.html>
- Pesquisa web por JavaScript: <https://github.com/holyrics/Scripts/blob/main/WebSearch_JavaScript.md>
