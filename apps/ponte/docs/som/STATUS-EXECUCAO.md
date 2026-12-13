# Status de execução — Church Audio Studio

Branch: `feat/ponte-som-estudio-qa` (worktree `.worktrees/som-estudio`, base `origin/qa` 0c84918).
Ambiente de teste: macOS, Python 3.12 (venv local), numpy 2.5, scipy; sem X32, sem X-USB,
sem Reaper, sem OBS do notebook. Canvas: protótipo navegável publicado como artefato
privado e embutido na própria tela (`/som?prototipo=1`).

**Nenhum item está homologado.** Homologar exige técnico presente e evidência física
([HOMOLOGACAO.md](HOMOLOGACAO.md)). Estados usados: planejado, implementado,
testado_offline, aguardando_hardware, homologado, bloqueado.

| Marco | Requisitos | Status | Evidência offline | Pendência física |
|---|---|---|---|---|
| M1 | A01–A03, X01–X02, T01–T03, S01 | testado_offline · aguardando_hardware | `_testar_som_captura.py`, `_testar_som_x32.py`, `_testar_som_nucleo.py` §1 | G1: captura com Reaper aberto, leitura real, cobertura externa; G2: OBS do notebook |
| M2 | X01–X04, A03, T01–T02 | testado_offline · aguardando_hardware | `_testar_som_x32.py`, `_testar_som_nucleo.py` §2, telas C04/C05/C07/C15 | G1: confirmar USB 25–32 e tap; matriz de cobertura real |
| M3 | M01–M04, A02/A04, T01–T03 | testado_offline · aguardando_hardware | `_testar_som_dsp.py` (benchmark CPU p95 ≈ 2,4 ms/bloco 32 canais), `_testar_som_estudio.py` §2, §7 | G2/G5: SRT real (o FFmpeg local não tem SRT; codificação AAC/MPEG-TS testada), A/B com técnico |
| M4 | U01–U03, X03, T01 | testado_offline · aguardando_hardware | `_testar_som_nucleo.py` §3, §6; `_testar_som_estudio.py` §3–4 (regra do vídeo de ponta a ponta contra a X32 simulada) | G3: `GetMediaPlayerInfo` no Holyrics da igreja, allowlist do Aux com técnico |
| M5 | L01–L03, T01 | testado_offline · aguardando_hardware | `_testar_som_nucleo.py` §4, `_testar_som_estudio.py` §5, regressão de luz (`_testar_luz_somar`, `_testar_estudio`, `_testar_open_dmx`) | G4: atraso batida→luz, palco vazio |
| M6 | I01–I02, T01–T03 | testado_offline · aguardando_hardware | `_testar_som_nucleo.py` §5 (observador sem escrita, copiloto, limites, override, holdout A/B determinístico) | G6: avaliação em ensaio; autonomia com autorização separada |
| M7 | S01–S02 | testado_offline | `python rodar_testes_offline.py`: 45 testes, 0 falhas (40 existentes + 5 do estúdio) | G0–G7; teste de atualização/rollback em máquina de ensaio |

## Comandos e resultados (06/12/2026)

```
cd apps/ponte/pc
python rodar_testes_offline.py          # 45 testes, 0 falhas
PONTE_SIMULAR=1 python _testar_som_nucleo.py    # FALHAS: 0
PONTE_SIMULAR=1 python _testar_som_x32.py       # 129 conferências, FALHAS: 0
PONTE_SIMULAR=1 python _testar_som_dsp.py       # 119 conferências, FALHAS: 0
PONTE_SIMULAR=1 python _testar_som_captura.py   # FALHAS: 0 (SRT real pulado: FFmpeg sem srt)
PONTE_SIMULAR=1 python _testar_som_estudio.py   # FALHAS: 0
```

Validação na tela: Ponte inteira em simulação (`PONTE_SIMULAR=1`, `som.ativo: true`),
as 17 telas abertas contra a API real sem erro de console; comando físico pela
tela (Aux 1 na X32 simulada) passou pela guarda e voltou "confirmado por leitura".

## Não testado (explicitamente)

- Qualquer coisa em Windows, WDM-KS/ASIO, X-USB real, Reaper, X32 real, OBS do notebook, SL3000.
- Envio SRT real (FFmpeg desta máquina sem o protocolo `srt`).
- Carga de 2 h contínuas (benchmark foi por bloco; a máquina de teste estava com carga alta de outras sessões).
- Consolidação de eventos entre vários PCs (há um produtor só; o outbox fica guardado).

## Revisão independente

Ver a seção "Revisão" no fim deste arquivo (achados e correções).

## Revisão (06/12/2026)

Revisão independente (outro agente, só leitura) achou 3 problemas críticos, todos
confirmados rodando e **corrigidos**, com teste de regressão em `_testar_som_estudio.py` §7b:

1. Apelido de rota (`config-flag`, `config_flag`) escapava da trava "só no PC do estúdio" → rota só aceita `[a-z0-9/]`, despacho não converte hífen.
2. "Pausar todas" não parava um fade em andamento → a execução guarda o lease antes do fade, o executor confere o cancelamento entre passos e quem encerra espera e restaura.
3. Em simulação não isolada, a luz musical mexia no motor de luz real → só com a Ponte isolada (treino) ou com a flag do G4.

Importantes corrigidos: autor por cabeçalho (removido), regra que se declarava homologada
(homologar só por rota local com técnico e evidência), thread de áudio que morria calada,
origem automação/sistema na linha do tempo, retenção de gravações sem eventos, faixa do gate
na tela, diff da X32 e comparação de presets que eram fixos na tela (agora vêm da API),
parâmetros de regra que não salvavam (editor real na cópia), horário das execuções,
restauração ignorando a flag de escrita, operador preso a lease (prioridade humana revoga),
allowlist restrita a fader/liga-desliga, áudio ao vivo e exportação só para quem comanda,
Holyrics fora do ar vira lacuna, custo do `GET /estado` (cache), `limite` inválido, id de
replay validado, contador de SSE atômico, luz com no máximo ~3 pulsos/s e piso de 35%.

Pendentes conhecidos (menores, documentados): o repasse para o PC do som (`som.dono`) não
leva SSE/monitor e depende de `operador.permitir`; slot do anel da captura pode ser
reaproveitado se o consumidor travar por mais de 2× o anel; `_perdidos` do registro sem trava.

## Ações de mesa e controle de longe (13/12/2026)

Plano `som-controle-total` (PLANO-CONTROLE-TOTAL.md), executado nesta sessão
com o ok do dono. Contrato: CONTRATOS.md seções 9 e 10. **Nada homologado**:
G3 (ações na mesa real, com a allowlist combinada com o técnico) continua presencial.

| Parte | Status | Evidência offline |
|---|---|---|
| Ação de mesa (modelo, validação, versões) | testado_offline | `_testar_som_contrato_acoes.py` |
| Executar / desfazer / simular pela guarda | testado_offline · aguardando_hardware | `_testar_som_acoes.py` (leitura de volta, mexida humana, substituição, negações, RT01) |
| Repasse entre PCs com chave (`som.chave_repasse`) | testado_offline | `_testar_som_acoes.py`, `_testar_som_operador.py` (dois servidores na mesma máquina) |
| Tela Ações no `/som` e botões no Operacional | testado_offline | navegador em simulação e no protótipo |
| Faixa Som no `/operador` e passo `som` nos momentos | testado_offline | `_testar_som_operador.py`, navegador |
| Controle de longe (aparelho pareado, flag `controle_longe`) | testado_offline | `_testar_som_remoto.py`; navegador: web local + PC em simulação, parear, executar e desfazer de longe com autor no RT01 |
| Segurança do caminho remoto | testado_offline | `_testar_som_seguranca_remota.py`, SEGURANCA-DE-LONGE.md |

Fora desta entrega (decisão do dono): escuta de longe.
Não testado: dois PCs reais na rede da igreja, X32 real, espelho real com a VPS de produção.
