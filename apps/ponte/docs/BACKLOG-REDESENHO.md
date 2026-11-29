# Checklist do redesenho da Ponte

Rastreado contra `ponte-do-culto-especificacao.md` v1.0 (§ = seção). Situação
em 29/11/2026, branch `feat/ponte-etapa5-qa`.

**Legenda**
- **Feito (sim):** implementado e testado sem equipamento (simulação e testes automáticos).
- **Feito (prod):** já publicado na versão em uso na igreja.
- **Parcial:** parte entregue; o que falta está na última coluna.
- **Pendente:** não começou.
- **Bloqueado:** depende de algo externo (fotos, medidas, hardware, decisão).
- **Validar:** precisa de teste com o equipamento real.

Nenhum item conta como validado com equipamento real.

**Em produção (VPS `7464d1fe8bd3`, API com a rota nova):** etapas 1 a 4 (até o PR #104).
**Nesta branch (só QA):** etapa 5.

## §1 e §2 — Princípios e ambiente

| Requisito | Situação | Onde | Falta / validar |
|---|---|---|---|
| Ponte como interface principal; Holyrics, OBS e luz continuam fazendo o trabalho | Feito (prod) | `/operador`, `/conteudo` | Validar no culto |
| Controle manual primeiro; ações coordenadas opcionais | Feito (prod) | Momento sem comando; "Ações do momento" | — |
| Local-first: sem internet, o culto local continua | Feito (sim) | Tudo roda no PC; ChurchManager com cache | — |
| Equipamentos sem quantidade fixa no código | Feito (sim) | Modelo do templo, `grupos_de_luz` | — |
| Rede nova, IPs, DHCP | Bloqueado | — | Medir na igreja |
| Lumikit primeiro; SL3000 depois, isolada | Parcial | Driver USB-DMX travado por `teste_usb_dmx`; diagnóstico das portas USB | Identificar o protocolo da SL3000 |

## §3 — Papéis e fluxos

| Requisito | Situação | Onde | Falta / validar |
|---|---|---|---|
| Preparação rápida e guiada, progresso compartilhado, avançar com pendências | Feito (sim) | Aba Preparação (guia de chegada) | Conferir os passos reais do `chegada.yaml` |
| Medições automáticas; "seguir assim" fica âmbar | Feito (sim) | Guia de chegada | — |
| Guia impresso | Feito (prod) | `/guia-impresso` | — |
| Momento não mexe em equipamento; música do dia muda só o contexto | Feito (prod) | — | — |
| Improviso e volta ao anterior | Feito (sim) | Pilha da projeção; "Próximo da lista" | Validar no Holyrics |
| Supervisor e gestor sem tomar o controle em silêncio | Feito (sim) | Perfis, autoria no histórico | Definir quem libera a intervenção |
| Encerrar: live e gravação juntas, luz mantida, playlist | Feito (prod) | — | Spotify sem a API: abre e alterna pela tecla de mídia |
| Desligamento assistido em ordem segura | Feito (sim) | Encerramento; desligar este PC em 2 min (só depois de encerrar e com o OBS parado) | Validar no Windows |
| Gravar mesmo sem transmissão; falha de internet não para a gravação | Feito (prod) | Botões separados | — |

## §4 — Estados e programação

| Requisito | Situação | Onde | Falta / validar |
|---|---|---|---|
| Estados preparação, culto, pós e finalizado, separados do momento | Feito (prod/sim) | `EstadoDoCulto` | — |
| Atualização da Ponte travada no culto ou com gravação | Feito (prod) | — | — |
| Reabrir culto com confirmação, sem religar a live | Feito (sim) | — | — |
| Separar "enviado", "confirmado" e "sem confirmação física" | Feito (sim) | Mensagens do painel; luz "enviado" | — |
| Faixa de momentos com setas; ação coordenada opcional com seleção | Feito (prod) | — | — |
| Ligar ações ao momento pela interface | Feito (sim) | `/configuracoes` › Ações de cada momento | — |
| Importar do ChurchManager por escolha, congelar no culto, avisar atualização | Feito (sim) | `/conteudo` › Lista | Validar com o ChurchManager real |
| Identidade estável do item (não casar por nome) | Feito (sim) | Faixa pelo roteiro do ChurchManager (id do item, tipo pelo kind; a cue local só liga as ações); sem roteiro, a ordem local | Validar com um culto real |
| Recuperar o estado sem repetir comando | Feito (sim) | Estado em disco; id por comando | — |

## §5 — Telas

| Requisito | Situação | Onde | Falta / validar |
|---|---|---|---|
| Painel ao vivo numa tela, contextual, status, alertas; celular em uma coluna | Feito (prod/sim) | `/operador` | Ajuste fino no monitor real |
| Busca de música e versículo; buscar não projeta | Feito (prod) | — | Validar o formato do `ShowVerse` |
| Lista do culto: montar, reordenar, projetar | Feito (sim) | `/conteudo`; aba Lista | — |
| Acervo: ver letra e slides | Feito (sim) | `/conteudo` › Acervo | Permissões do token |
| Assistente: mapa em texto, PDF ou link do Drive/Docs; partes, repetições, slides, revisão | Feito (sim) | `/conteudo` › Nova/mapa | Testar com mapas reais da banda (link público) |
| Duplicidade (título e letra) e comparação | Feito (sim) | — | — |
| Criar música | Feito (sim) | Editor do Holyrics, pesquisa web, arquivo, `CreateItem` com Plan | Validar os três caminhos |
| Atualizar música e versão alternativa | Parcial | Com Plan, `EditItem`; sem Plan, texto, editor ou nova versão | Holyrics Plan é decisão da igreja |
| Escrita direta no banco do Holyrics | Bloqueado, por decisão | — | Termos proíbem engenharia reversa (`HOLYRICS-INTEGRACAO.md`) |
| Imagens; PPTX e PDF convertidos | Feito (sim) | `ponte/midia.py` | Conversores no PC real |
| Vídeos | Feito (sim) | `PlayVideo`, biblioteca | Validar |
| Organizar a lista do Holyrics | Feito (sim) | "Organizar a lista do Holyrics" | Validar |
| Pregador e músico: links com QR | Feito (sim) | Aba Celulares e live | — |
| OBS direto ou prévia; canal certo; qualidade | Feito (prod/sim) | — | Validar |
| Título e visibilidade da live | Feito (sim) | Aba Celulares e live | Monetização continua manual |
| Luz: cenas, apagar com confirmação, sem estrobo | Feito (prod) | — | Validar com a Lumikit |
| Ajustes por grupo; salvar só explicitamente | Feito (sim) | Painel › Luz › Ajustes | Validar |
| Movimento padrão por cena | Feito (sim) | Estúdio › Salvar cena | — |
| Estúdio 2.5D: prévia virtual, modo real explícito e com prazo | Feito (sim) | `/templo` | Validar no palco |
| Alvo das cabeças móveis | Parcial | Calibração afim (3+ pontos), limites, refletor fixo | Calibração na igreja |
| Percursos com velocidade | Feito (sim) | Prévia animada; no palco só com modo real e refletor calibrado (para ao trocar cena, sair do modo real ou em 10 min) | Calibração na igreja; com o agente, a suavidade depende do PC do som buscar 4×/s |
| Último quadro seguro no reinício | Feito (sim) | `ponte/luz_memoria.py` | Validar com o PC do som |
| Configurações pela Ponte, versões, restauração, sem reescrever o YAML | Feito (sim) | `/configuracoes` | — |
| Histórico por culto com autoria; planilha | Feito (sim) | `/historico` | Retenção de 120 dias (ajustável no código) |
| Treinamento isolado | Feito (sim) | `iniciar-treino.bat`, faixa TREINAMENTO, zerar | — |

## §6 — Permissões

| Requisito | Situação | Onde | Falta / validar |
|---|---|---|---|
| Computadores autorizados com pareamento offline | Feito (sim) | `/parear` (código e QR) | — |
| Perfis operador, supervisor e acompanhar; revogar | Feito (sim) | `/configuracoes` | — |
| Controle pela web: só o PC local liga, com prazo; resultado volta para a web | Feito (sim) | Aba Celulares e live; `resultados_web` | — |
| Guia pela web respeita "só acompanha" | Feito (sim) | `_pedido_da_web` | — |
| Rotas antigas com pareamento (opcional), inclusive os links dos celulares | Feito (prod/sim), desligado | `operador.proteger_rotas_antigas` | Ligar depois de parear os celulares |
| Pedido de outro site recusado (CSRF) | Feito (prod) | Checagem de `Origin` | — |
| Confirmações (live pública, parar, apagar, sobrescrever, modo real, desligar) | Feito (sim) | — | — |

## §7 — Modelo do templo

| Requisito | Situação | Onde | Falta / validar |
|---|---|---|---|
| Modelo versionado, rascunho e ativo, importar, exportar, sem segredo | Feito (sim) | `ponte/templo.py` | — |
| Tipos com capacidades, instâncias, grupos, vínculos, percursos | Feito (sim) | — | — |
| Adaptador de intenção para DMX; renderizador sem DMX | Feito (sim) | `ponte/adaptador_luz.py`, `templo.js` | — |
| Editor: elementos, refletores, grupos, duplicar, tirar do mapa sem apagar o vínculo | Feito (sim) | `/templo` | — |
| Modelo fiel | Bloqueado | Modelo provisório | Fotos, medidas e posições |

## §8 — ChurchManager

| Requisito | Situação | Onde | Falta / validar |
|---|---|---|---|
| Sem mudança de API como pré-requisito | Feito | — | — |
| Escolher culto (inclusive o segundo do dia) | Feito (prod) | API `GET …/services?dias=` e por id | Validar com o ChurchManager real |
| Cache não sobrescrito por "sem culto" nem por cache de outro dia | Feito (sim) | `FonteCultos` | — |
| Escrita de volta no ChurchManager | Fora do escopo (§8) | — | — |

## §11 — Testes

| Requisito | Situação | Onde |
|---|---|---|
| Simulador isolado que rejeita comando inválido | Feito (sim) | `ponte/isolamento.py`, `HolyricsSimulado` |
| Testes offline com executor | Feito | `rodar_testes_offline.py` (25 testes) |
| Checklist na igreja | Feito | `PAINEL-DO-OPERADOR.md`, `HOLYRICS-INTEGRACAO.md`, `LUZ-USB-DMX.md` |

## Fora do escopo agora (§1, §12)

Controle do músico novo, sincronia automática de letra e luz, VS/Reaper,
teatro, PTZ, Blackmagic, mesa de som e recuperação editorial de gravações.

## Dependem de vocês ou da igreja

1. Fotos, medidas e posições das luzes (modelo fiel e calibração).
2. Holyrics Plan (gravar e editar música direto pela API).
3. Instalar a SL3000 num PC fora do culto e anotar o VID/PID.
4. Testes com equipamento real (checklists dos documentos acima).
5. Fotos/medidas também liberam a calibração dos alvos e dos percursos.
