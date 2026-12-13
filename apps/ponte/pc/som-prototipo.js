/* Church Audio Studio — fonte de dados SINTETICA (protótipo / Canvas).
   Nada aqui fala com mesa, OBS, DMX ou rede. Abre com /som?prototipo=1 ou no
   artefato do protótipo. O formato do estado e o mesmo de GET /api/som/estado
   (docs/som/CONTRATOS.md §8 e docs/som/UI.md): a tela real so troca a fonte. */
(function () {
  'use strict';

  var T0 = Date.parse('2026-12-06T22:00:00Z'); // 19:00 em Brasília: início do culto sintético
  var relogio = { t: T0 + 41 * 60000, base: Date.now() };
  function agora() { return relogio.t + (Date.now() - relogio.base); }
  function iso(ms) { return new Date(ms).toISOString(); }

  var NOMES = ['Bumbo', 'Caixa', 'Esteira', 'Tom 1', 'Surdo 1', 'Surdo 2', 'Over L', 'Over R', 'VS L', 'VS R',
    'Teclado 1', 'Guitarra', 'Teclado 2', 'Teclado 3', 'Violão', 'Baixo', 'Pastor', 'Voz 1', 'Voz 2', 'Voz 3',
    'Voz 4', 'Voz 5', 'Livre 23', 'Livre 24', 'Livre 25', 'Click', 'MD', 'Livre 28', 'Livre 29', 'Livre 30',
    'USB 31', 'USB 32'];
  function categoria(n) {
    if (n <= 8) return 'bateria';
    if (n <= 10) return 'vs';
    if (n <= 16) return 'instrumento';
    if (n === 17) return 'pregacao';
    if (n <= 22) return 'voz';
    if (n === 26) return 'click';
    if (n === 27) return 'md';
    if (n >= 31) return 'main_dup';
    return 'livre';
  }
  var GRUPO = { bateria: 'bateria', vs: 'instrumentos', instrumento: 'instrumentos', pregacao: 'pregacao', voz: 'vozes' };

  function dspPadrao(cat) {
    return {
      bypass: false,
      hpf: { on: cat !== 'bateria' || false, freq: cat === 'voz' || cat === 'pregacao' ? 100 : 40 },
      eq: [
        { tipo: 'low_shelf', freq: 120, ganho: 0, q: 0.7, on: true },
        { tipo: 'peaking', freq: 500, ganho: 0, q: 1.0, on: true },
        { tipo: 'peaking', freq: 2500, ganho: cat === 'voz' ? 2 : 0, q: 1.2, on: true },
        { tipo: 'high_shelf', freq: 8000, ganho: 0, q: 0.7, on: true }],
      gate: { on: cat === 'bateria', limiar: -50, range: 30, ataque: 1, hold: 40, release: 150 },
      comp: { on: cat === 'voz' || cat === 'pregacao', limiar: -18, razao: 3, ataque: 10, release: 120, joelho: 6, ganho: 2 }
    };
  }

  function canais() {
    var lista = [];
    for (var n = 1; n <= 32; n++) {
      var cat = categoria(n);
      lista.push({
        n: n, nome: NOMES[n - 1], categoria: cat, grupo: GRUPO[cat] || null,
        estereo_com: n === 7 ? 8 : n === 8 ? 7 : n === 9 ? 10 : n === 10 ? 9 : n === 31 ? 32 : n === 32 ? 31 : null,
        tap: n <= 24 ? 'USB ' + n + ' · entrada analógica antes de fader e mute' : n <= 30 ? 'USB ' + n + ' · entrada local ' + n + ' (validar ponto)' : 'USB ' + n + ' · fonte 171/172 (provável Main L/R, NÃO confirmado)',
        no_master: ['click', 'md', 'main_dup', 'livre'].indexOf(cat) < 0,
        excluido_motivo: cat === 'click' ? 'Click fica fora da transmissão por padrão' : cat === 'md' ? 'MD fica fora da transmissão por padrão' : cat === 'main_dup' ? 'Duplicaria a Main L/R' : null,
        fader_db: cat === 'livre' || cat === 'main_dup' ? -Infinity : cat === 'click' || cat === 'md' ? -Infinity : n === 17 ? -2 : cat === 'voz' ? -6 : cat === 'bateria' ? -9 : -8,
        pan: n === 7 || n === 9 || n === 31 ? -1 : n === 8 || n === 10 || n === 32 ? 1 : n === 12 ? -0.3 : n === 15 ? 0.3 : 0,
        mute: cat === 'livre', solo: false, dsp: dspPadrao(cat),
        calibracao: { referencia_db: cat === 'voz' || cat === 'pregacao' ? -18 : -20, limiar_db: -50, sensibilidade: 0.5, latencia_ms: 0, versao: 7, estado: n === 31 || n === 32 ? 'a_confirmar' : 'mapeado' },
        permissao: { digital: true, fisico: 'bloqueado' }
      });
    }
    return lista;
  }

  var MUSICAS = [
    { id: 'm1', titulo: 'Canção de abertura (exemplo)', bpm: 128, partes: ['Intro', 'Verso 1', 'Refrão', 'Verso 2', 'Refrão', 'Ponte', 'Refrão final'] },
    { id: 'm2', titulo: 'Canção de adoração (exemplo)', bpm: 72, partes: ['Intro', 'Verso', 'Pré-refrão', 'Refrão', 'Ponte', 'Refrão'] }];

  function eventos() {
    var base = T0 + 30 * 60000;
    var E = [];
    function ev(min, tipo, recurso, extra) {
      var e = Object.assign({ event_id: 'ev-' + (E.length + 1), seq: E.length + 1, producer_id: 'pc-som', type: tipo, resource: recurso,
        observed_at: iso(base + min * 60000), source_at: null, origin: 'sistema', quality: 'observed', actor_id: null,
        clock_uncertainty_ms: 8, context: { musica: 'Canção de abertura (exemplo)', parte: 'Verso 1', slide: '2/14', context_version: 7 }, payload: {} }, extra || {});
      E.push(e);
    }
    ev(0, 'culto.session.started', null, { payload: { tipo: 'culto', nome: 'Culto de celebração (sintético)' } });
    ev(0.2, 'x32.baseline.completed', 'x32', { payload: { parametros: 4210 } });
    ev(1, 'musica.section.changed', 'musica/m1', { new: 'Verso 1' });
    ev(1.1, 'projecao.slide.changed', 'holyrics/slide', { new: '2/14', payload: { texto_hash: 'a3f1…', confirmado: true } });
    ev(2.3, 'x32.parameter.changed', 'x32/ch/17/mix/fader', { old: -4.0, new: -2.1, unit: 'db', origin: 'externa_origem_indeterminada', payload: {} });
    ev(3.0, 'audio.beat', 'digital/canal/1', { quality: 'measured', payload: { bpm: 128, confianca: 0.86 } });
    ev(3.4, 'musica.section.changed', 'musica/m1', { new: 'Refrão', context: { musica: 'Canção de abertura (exemplo)', parte: 'Refrão', slide: '5/14', context_version: 8 } });
    ev(3.4, 'luz.animation.started', 'luz/animacao/pulsacao-bumbo', { payload: { grupos: ['1+6', '4+5'], fonte: 'bumbo' } });
    ev(4.0, 'mixer.parameter.changed', 'digital/canal/18/fader', { old: -6, new: -5, unit: 'db', origin: 'operador_ponte', actor_id: 'PC do som', quality: 'commanded' });
    ev(5.2, 'telemetry.gap', 'x32', { payload: { motivo: 'sem resposta da mesa', inicio: iso(base + 5.2 * 60000), fim: iso(base + 5.6 * 60000) } });
    ev(5.6, 'x32.parameter.changed', 'x32/ch/18/mix/on', { old: 1, new: 0, origin: 'inferida_reconciliacao', quality: 'reconciled', payload: { intervalo: [iso(base + 5.1 * 60000), iso(base + 5.6 * 60000)] } });
    ev(6.1, 'ia.suggestion.created', 'digital/canal/17/fader', { origin: 'ia', quality: 'derived', payload: { proposta: '+1 dB', confianca: 0.72 } });
    ev(7.0, 'obs.stream.started', 'obs', { payload: {} });
    ev(8.0, 'projecao.media.play', 'holyrics/midia', { payload: { arquivo: 'aviso.mp4', confirmado: true } });
    ev(8.0, 'automacao.rule.triggered', 'automacao/video-holyrics', { origin: 'automacao' });
    ev(8.1, 'comando.sent', 'x32/auxin/01/mix/on', { origin: 'ponte_solicitada', quality: 'requested', correlation_id: 'c-9', new: 1 });
    ev(8.12, 'comando.confirmed', 'x32/auxin/01/mix/on', { origin: 'ponte_confirmada', correlation_id: 'c-9', new: 1 });
    ev(9.3, 'projecao.media.end', 'holyrics/midia', { payload: { confirmado: true } });
    ev(9.35, 'comando.restored', 'x32/auxin/01/mix/on', { origin: 'ponte_confirmada', correlation_id: 'c-9', old: 1, new: 0 });
    return E;
  }

  var S = {
    contrato: 'som/1', fonte: 'prototipo', modo: 'simulacao', revisao: 42, stale: false,
    maquina: { papel: 'som', nome: 'PC do som', e_dono: true },
    contexto: { culto: 'Culto de celebração (sintético)', momento: 'Louvor', musica: MUSICAS[0].titulo, parte: 'Verso 1', slide: '2/14',
      bpm: 128, bpm_confianca: 0.86, click: true, context_version: 7, musicas: MUSICAS },
    flags: { captura: true, x32_leitura: true, x32_escrita: false, srt: true, monitor: true, gravacao: false, automacoes: true, luz_musical: false, ia: true, ia_autonomo: false, controle_longe: false },
    homologacao: { G0: 'pendente', G1: 'pendente', G2: 'pendente', G3: 'pendente', G4: 'pendente', G5: 'pendente', G6: 'pendente', G7: 'pendente' },
    captura: { estado: 'capturando', dispositivo: 'X-USB (sintético)', api: 'simulada', taxa: 48000, canais: 32, bloco: 480, idade_ms: 12, overflows: 0, perdidos: 0, stream: 1,
      reaper: { aberto: true, conflito: false }, cpu: 18, buffers: '3/64', latencia_ms: 21 },
    canais: canais(),
    grupos: [{ id: 'bateria', nome: 'Bateria', fader_db: -3, mute: false }, { id: 'instrumentos', nome: 'Instrumentos', fader_db: -2, mute: false },
      { id: 'vozes', nome: 'Vozes', fader_db: 0, mute: false }, { id: 'pregacao', nome: 'Pregação', fader_db: 0, mute: false }, { id: 'midia', nome: 'Mídia', fader_db: -4, mute: true }],
    master: { fader_db: 0, teto_db: -1, reducao_db: 0 },
    monitor: { fonte: 'master', solo: [] },
    presets: [{ nome: 'Louvor domingo', versao: 4, contexto: 'louvor', autor: 'PC do som', em: iso(T0 - 86400000) },
      { nome: 'Pregação', versao: 2, contexto: 'pregacao', autor: 'PC do som', em: iso(T0 - 172800000) },
      { nome: 'Ensaio sexta', versao: 1, contexto: 'ensaio', autor: 'PC do som', em: iso(T0 - 432000000) }],
    x32: { estado: 'conectado', stale: false, idade_ms: 310, revisao: 918, cena_atual: '010 (nome sintético)', modelo: 'X32 (simulada)', firmware: '4.13',
      cobertura: { suportado_push: 0, apenas_polling: 0, desconhecido: 4210, nao_observavel: 0 },
      escrita: { bloqueada: true, regras: [{ caminho: 'auxin/01/mix/on', modos: ['ensaio'], homologado: false }, { caminho: 'auxin/01/mix/fader', min: 0, max: 0.75, passo_max: 0.1, modos: ['ensaio'], homologado: false }], leases: [] },
      parametros: [
        { caminho: 'ch/17/mix/fader', nome: 'Pastor · fader', valor: -2.1, unidade: 'dB', idade_s: 2, origem: 'externa_origem_indeterminada', categoria: 'fader' },
        { caminho: 'ch/17/mix/on', nome: 'Pastor · ligado', valor: 'ON', unidade: '', idade_s: 2, origem: null, categoria: 'mute' },
        { caminho: 'ch/18/mix/on', nome: 'Voz 1 · ligado', valor: 'OFF', unidade: '', idade_s: 14, origem: 'inferida_reconciliacao', categoria: 'mute' },
        { caminho: 'auxin/01/mix/fader', nome: 'Aux 1/2 · PC da projeção · fader', valor: -29.7, unidade: 'dB', idade_s: 1, origem: null, categoria: 'fader', permitido: true },
        { caminho: 'auxin/01/mix/on', nome: 'Aux 1/2 · PC da projeção · ligado', valor: 'ON', unidade: '', idade_s: 1, origem: null, categoria: 'mute', permitido: true },
        { caminho: 'auxin/03/mix/on', nome: 'Aux 3/4 · PC Audio · ligado', valor: 'OFF', unidade: '', idade_s: 1, origem: null, categoria: 'mute' },
        { caminho: 'dca/1/fader', nome: 'DCA 1 Bateria', valor: -3.5, unidade: 'dB', idade_s: 2, origem: null, categoria: 'dca' },
        { caminho: 'main/st/mix/fader', nome: 'Main L/R', valor: 0, unidade: 'dB', idade_s: 2, origem: null, categoria: 'fader' },
        { caminho: 'config/routing/CARD', nome: 'Roteamento USB (CARD)', valor: 'AN1-8 AN9-16 AN17-24 UOUT25-32', unidade: '', idade_s: 30, origem: null, categoria: 'roteamento', bloqueado: true },
        { caminho: '-show/prepos/current', nome: 'Cena atual', valor: '010', unidade: '', idade_s: 2, origem: null, categoria: 'cena', bloqueado: true }]
    },
    distribuicao: {
      srt: { estado: 'enviando', fonte: 'mix_digital', destino: 'notebook da transmissão (LAN)', porta: 9000, kbps: 256, latencia_ms: 200, receptor_confirmado: null, reconexoes: 0, descartados: 0, uptime_s: 2460, ffmpeg: '9.1 (sintético)' },
      fontes: [{ id: 'mix_digital', nome: 'Mix digital (TRANSMISSÃO)', confirmado: true }, { id: 'par_31_32', nome: 'Par USB 31/32 (Main L/R — a confirmar)', confirmado: false }],
      monitor: { clientes: [], max: 3, banda_kbps: 0 }, fallback: null
    },
    gravacao: { estado: 'parada', consentimento: null, disco_livre_gb: 212, estimativa_gb_h: 16.59, reserva_gb: 2, segmentos: 0, bytes: 0, retencao_dias: 14,
      sessoes: [{ id: 'g-ensaio-0412', nome: 'Ensaio 04/12 (sintético)', inicio: iso(T0 - 172800000), duracao_s: 3720, canais: 24, gb: 17.1, lacunas: 1, pin: false, hash_ok: true }] },
    automacoes: { kill: false, regras: [
      { id: 'video-holyrics', nome: 'Vídeo do Holyrics abre o Aux 1/2', template: true, estado: 'ativa', modo: 'ensaio', prioridade: 10, ultima: iso(T0 + 38 * 60000), resultado: 'restaurado',
        gatilho: 'projecao.media.play (confirmado)', condicoes: ['sessão ativa', 'Aux 1/2 permitido', 'X32 com leitura recente', 'perfil calibrado'],
        acoes: ['snapshot de auxin/01 e /02', 'fade até -10 dB em 1,5 s', 'desmutar e confirmar por leitura'], fim: 'restaurar só o que ainda estiver sob posse', timeout_s: 600, debounce_ms: 500, cooldown_s: 5 },
      { id: 'louvor-preset', nome: 'Louvor → preset digital e luz musical', template: true, estado: 'ativa', modo: 'simulacao', prioridade: 20, ultima: null, resultado: null,
        gatilho: 'culto.moment.changed = Louvor', condicoes: ['captura ok'], acoes: ['carregar preset "Louvor domingo" (digital)', 'luz: modo reativo'], fim: '—', timeout_s: 0, debounce_ms: 1000, cooldown_s: 60 },
      { id: 'pregacao-voz', nome: 'Pregação → perfil de voz, luz estática', template: true, estado: 'suspensa', modo: 'simulacao', prioridade: 20, ultima: null, resultado: null,
        gatilho: 'culto.moment.changed = Pregação', condicoes: [], acoes: ['preset "Pregação"', 'luz: ambiente sem efeitos'], fim: '—', timeout_s: 0, debounce_ms: 1000, cooldown_s: 60 },
      { id: 'clip-limitador', nome: 'Clipping → alerta e limitador digital', template: true, estado: 'ativa', modo: 'simulacao', prioridade: 5, ultima: null, resultado: null,
        gatilho: 'audio.clip (3 em 2 s)', condicoes: [], acoes: ['alerta ao operador'], fim: '—', timeout_s: 0, debounce_ms: 2000, cooldown_s: 30 },
      { id: 'rota-usb', nome: 'Roteamento USB mudou → alerta (sem corrigir)', template: true, estado: 'ativa', modo: 'simulacao', prioridade: 1, ultima: null, resultado: null,
        gatilho: 'x32.routing.changed', condicoes: [], acoes: ['alerta crítico'], fim: '—', timeout_s: 0, debounce_ms: 0, cooldown_s: 0 }],
      execucoes: [{ regra: 'video-holyrics', em: iso(T0 + 38 * 60000), passos: ['snapshot ok', 'fade ok', 'desmutado e confirmado', 'fim do vídeo', 'restaurado'], resultado: 'restaurado' }] },
    ia: { modo: 'observador', politica: 'regras-v3', autonomo_disponivel: false, motivo_autonomo: 'Autonomia só depois do gate G6 e de autorização separada.',
      sugestoes: [{ id: 's-17', alvo: 'digital/canal/17 (Pastor)', proposta: 'fader +1 dB', de: -2, para: -1, limites: '≤ 1 dB por passo · ≤ 3 dB em 30 s', confianca: 0.72,
        evidencia: ['voz 4,8 dB abaixo da referência do perfil Pregação nos últimos 20 s', 'sem clipping', 'master com 6 dB de folga'], contexto: 'Pregação · slide 3/9', estado: 'pendente', validade_s: 45 }],
      metricas: { aceitas: 31, rejeitadas: 9, desfeitas: 2, overrides: 4 } },
    aprendizado: { candidatos: [{ id: 'p-3', descricao: 'Nos refrões, Voz 1 recebe +1,5 dB (8 correções em 3 cultos)', correcoes: 8, cultos: 3, confianca: 0.64, estado: 'candidato', ab: null }],
      perfis: [{ nome: 'Louvor domingo', versao: 4, promovido: iso(T0 - 604800000), por: 'técnico (registrado)' }], holdout: 'culto 29/11 (sintético)' },
    registro: { eventos: 18234, medicoes: 2400, fila: 0, perdidos: 0, bytes: 31457280, outbox_pendente: 0, ultimo_lote: iso(agora()) },
    relogio: { referencia: 'principal', offset_ms: 2.1, incerteza_ms: 8, saltos: [] },
    disco: { livre_gb: 212, total_gb: 476 },
    replay: { aberto: null },
    luz: { modo: 'reativo', animacao: 'pulsacao-bumbo', fonte: 'bumbo', grupos: ['1+6', '4+5'], intensidade: 0.6, velocidade: 0.5, sensibilidade: 0.55, paleta: 'quente', estrobo: false, fallback: 'ambiente', confianca: 0.86, ativo: false },
    alertas: [], eventos: eventos()
  };

  // medidores sintéticos: independentes da posição do fader (o pré vem do sinal)
  var fase = 0;
  function medidores() {
    fase += 1;
    var bpm = S.contexto.bpm || 120;
    var batida = Math.pow(Math.max(0, Math.cos((agora() / 60000) * bpm * Math.PI * 2)), 18);
    var pre = [], pos = [];
    S.canais.forEach(function (c) {
      var base = { bateria: -24, vs: -20, instrumento: -22, pregacao: -18, voz: -21, click: -16, md: -40, livre: -82, main_dup: -45 }[c.categoria] || -60;
      if (S.captura.estado !== 'capturando') base = -120;
      var mov = (c.categoria === 'bateria' ? batida * 14 : Math.sin(fase / 7 + c.n) * 3) + (Math.random() * 2);
      var rms = base + mov;
      var pico = rms + 6 + Math.random() * 3;
      if (c.n === 2 && S._clip) pico = 0.1;
      pre.push([rms, pico]);
      var g = c.mute ? -Infinity : c.fader_db + (grupoDe(c) ? grupoDe(c).fader_db : 0);
      pos.push([g === -Infinity || !c.no_master ? -120 : rms + g, g === -Infinity || !c.no_master ? -120 : pico + g]);
    });
    var m = S.captura.estado === 'capturando' ? -16 + batida * 4 + Math.random() : -120;
    return { t: agora(), pre: pre, pos: pos, master: [m, m + 7, S._clip ? -2.5 : -0.3], ativo: pre.map(function (p) { return p[0] > -50; }), clip: pre.map(function (p) { return p[1] >= 0; }) };
  }
  function grupoDe(c) { return S.grupos.filter(function (g) { return g.id === c.grupo; })[0]; }

  function log(tipo, recurso, extra) {
    var e = Object.assign({ event_id: 'ev-' + (S.eventos.length + 1), seq: S.eventos.length + 1, producer_id: 'pc-som', type: tipo, resource: recurso,
      observed_at: iso(agora()), source_at: null, origin: 'operador_ponte', quality: 'commanded', actor_id: 'PC do som', clock_uncertainty_ms: 8,
      context: { musica: S.contexto.musica, parte: S.contexto.parte, slide: S.contexto.slide, context_version: S.contexto.context_version }, payload: {} }, extra || {});
    S.eventos.push(e);
    return e;
  }

  function canal(n) { return S.canais[n - 1]; }

  function ajustar(c) {
    var alvo = c.alvo, p = c.parametro, v = c.valor, obj, antes;
    if (/^canal:/.test(alvo)) obj = canal(+alvo.split(':')[1]);
    else if (/^grupo:/.test(alvo)) obj = S.grupos.filter(function (g) { return g.id === alvo.split(':')[1]; })[0];
    else if (alvo === 'master') obj = S.master;
    if (!obj) return { ok: false, erro: 'alvo desconhecido' };
    var caminho = p.split('.');
    var dono = obj; for (var i = 0; i < caminho.length - 1; i++) dono = dono[caminho[i]];
    antes = dono[caminho[caminho.length - 1]];
    dono[caminho[caminho.length - 1]] = v;
    S.revisao += 1;
    S._desfazer = { alvo: alvo, parametro: p, valor: antes };
    log('mixer.parameter.changed', 'digital/' + alvo.replace(':', '/') + '/' + p, { old: antes, new: v });
    return { ok: true, antes: antes, depois: v, revisao: S.revisao, nota: 'Só o mix digital mudou. Nenhum comando foi para a X32.' };
  }

  var ACOES = {
    'mix/ajuste': ajustar,
    'mix/desfazer': function () { if (!S._desfazer) return { ok: false, erro: 'nada para desfazer' }; var d = S._desfazer; S._desfazer = null; return ajustar(d); },
    'modo': function (c) {
      if (c.modo === 'ao_vivo') return { ok: false, erro: 'AO VIVO só com os gates homologados (G7). Hoje: nenhum gate homologado.' };
      S.modo = c.modo; log('sistema.mode.changed', 'som', { new: c.modo }); return { ok: true };
    },
    'presets': function (c) { var p = S.presets.filter(function (x) { return x.nome === c.nome; })[0]; if (p) { p.versao += 1; p.em = iso(agora()); } else S.presets.unshift({ nome: c.nome, versao: 1, contexto: c.contexto || 'louvor', autor: 'PC do som', em: iso(agora()) }); log('mixer.preset.saved', 'digital/presets/' + c.nome); return { ok: true }; },
    'presets/comparar': function (c) { return { ok: true, diferencas: [{ alvo: 'canal:18', parametro: 'comp_on', a: false, b: true }, { alvo: 'canal:18', parametro: 'eq3_ganho', a: 2, b: 4 }] }; },
    'presets/restaurar': function (c) { log('mixer.preset.restored', 'digital/presets/' + c.nome, { payload: { versao: c.versao } }); return { ok: true, nota: 'Preset digital aplicado. Nenhuma cena da X32 foi tocada.' }; },
    'x32/comando': function (c) {
      var p = S.x32.parametros.filter(function (x) { return x.caminho === c.caminho; })[0];
      var corr = 'c-' + Math.floor(Math.random() * 1e4);
      log('comando.requested', 'x32/' + c.caminho, { correlation_id: corr, new: c.valor });
      if (!S.flags.x32_escrita || S.modo !== 'ensaio') { log('comando.denied', 'x32/' + c.caminho, { correlation_id: corr, payload: { motivo: 'Escrita física bloqueada: só em ENSAIO autorizado, com a flag ligada.' } }); return { ok: false, status: 'negado', erro: 'Escrita física bloqueada: só em ENSAIO autorizado, com a flag "Escrita na X32" ligada.' }; }
      if (!p || !p.permitido) { log('comando.denied', 'x32/' + c.caminho, { correlation_id: corr }); return { ok: false, status: 'negado', erro: 'Este parâmetro não está na lista de permissões.' }; }
      if (S.x32.stale) return { ok: false, status: 'negado', erro: 'Leitura da mesa desatualizada: nada é escrito sem estado recente.' };
      log('comando.sent', 'x32/' + c.caminho, { correlation_id: corr, origin: 'ponte_solicitada', quality: 'requested', new: c.valor });
      p.valor = c.valor; p.idade_s = 0; p.origem = 'ponte_confirmada';
      log('comando.confirmed', 'x32/' + c.caminho, { correlation_id: corr, origin: 'ponte_confirmada', new: c.valor });
      return { ok: true, status: 'confirmado', correlation_id: corr };
    },
    'config/flag': function (c) { S.flags[c.flag] = !!c.valor; log('sistema.flag.changed', 'som/flags/' + c.flag, { new: !!c.valor }); return { ok: true }; },
    'calibracao/salvar': function (c) { S.canais.forEach(function (x) { x.calibracao.versao += 1; }); log('calibracao.saved', 'som/calibracao', { payload: { nota: c.nota } }); return { ok: true, versao: S.canais[0].calibracao.versao }; },
    'calibracao/canal': function (c) { var x = canal(c.canal); Object.assign(x, c.campos || {}); return { ok: true }; },
    'distribuicao': function (c) { Object.assign(S.distribuicao.srt, c); log('distribuicao.srt.changed', 'distribuicao/srt', { payload: c }); return { ok: true }; },
    'gravacoes/iniciar': function (c) {
      if (!c.consentimento || !c.consentimento.aviso_exibido) return { ok: false, erro: 'Sem consentimento registrado não se grava.' };
      S.gravacao.estado = 'gravando'; S.gravacao.consentimento = c.consentimento; S.gravacao.inicio = iso(agora()); S.flags.gravacao = true;
      log('gravacao.started', 'gravacao', { payload: { canais: 24 } }); return { ok: true };
    },
    'gravacoes/pausar': function () { S.gravacao.estado = 'pausada'; log('gravacao.paused', 'gravacao'); return { ok: true }; },
    'gravacoes/retomar': function () { S.gravacao.estado = 'gravando'; log('gravacao.resumed', 'gravacao'); return { ok: true }; },
    'gravacoes/parar': function () { S.gravacao.estado = 'parada'; S.gravacao.sessoes.unshift({ id: 'g-novo', nome: 'Ensaio de agora (sintético)', inicio: S.gravacao.inicio, duracao_s: 420, canais: 24, gb: 1.9, lacunas: 0, pin: false, hash_ok: true }); log('gravacao.stopped', 'gravacao'); return { ok: true }; },
    'automacoes/suspender': function (c) {
      if (c.id === '*') { S.automacoes.kill = true; S.automacoes.regras.forEach(function (r) { r.estado = 'suspensa'; }); }
      else S.automacoes.regras.forEach(function (r) { if (r.id === c.id) r.estado = 'suspensa'; });
      log('automacao.suspended', 'automacao/' + c.id); return { ok: true };
    },
    'automacoes/ativar': function (c) { S.automacoes.kill = false; S.automacoes.regras.forEach(function (r) { if (r.id === c.id) r.estado = 'ativa'; }); log('automacao.enabled', 'automacao/' + c.id); return { ok: true }; },
    'automacoes/simular': function (c) {
      var r = S.automacoes.regras.filter(function (x) { return x.id === c.id; })[0];
      var passos = c.cenario === 'manual' ? ['play confirmado', 'snapshot ok', 'fade ok', 'desmutado e confirmado', 'ALTERAÇÃO MANUAL no Aux 1 durante o vídeo', 'lease revogado: automação parou', 'fim do vídeo', 'restauração pulada: valor humano mantido']
        : c.cenario === 'rede' ? ['play confirmado', 'snapshot ok', 'X32 sem resposta 4 s (stale)', 'nenhuma escrita enquanto stale', 'alerta ao operador']
          : c.cenario === 'timeout' ? ['play confirmado', 'snapshot ok', 'fade ok', 'sem fim do vídeo em 600 s', 'timeout: restauração condicional', 'restaurado']
            : ['play confirmado', 'snapshot ok', 'fade ok', 'desmutado e confirmado', 'fim do vídeo', 'restaurado'];
      S.automacoes.execucoes.unshift({ regra: c.id, em: iso(agora()), passos: passos, resultado: 'simulado', simulacao: true });
      log('automacao.simulated', 'automacao/' + c.id, { origin: 'simulacao', quality: 'simulated', payload: { cenario: c.cenario || 'normal' } });
      return { ok: true, passos: passos, nota: 'Simulação: nenhum comando real.' + (r ? '' : '') };
    },
    'automacoes/duplicar': function (c) { var r = S.automacoes.regras.filter(function (x) { return x.id === c.id; })[0]; if (r) S.automacoes.regras.push(Object.assign({}, r, { id: r.id + '-copia', nome: r.nome + ' (cópia)', template: false, estado: 'suspensa' })); return { ok: true }; },
    'automacoes': function (c) { S.automacoes.regras.push(Object.assign({ id: 'regra-' + S.automacoes.regras.length, estado: 'suspensa', template: false }, c)); return { ok: true }; },
    'ia/modo': function (c) {
      if (c.modo === 'autonomo') return { ok: false, erro: S.ia.motivo_autonomo };
      S.ia.modo = c.modo; log('ia.mode.changed', 'ia', { new: c.modo }); return { ok: true };
    },
    'ia/aprovar': function (c) {
      if (S.ia.modo === 'observador') return { ok: false, erro: 'No modo observador nada é aplicado. Passe para copiloto para aprovar.' };
      var s = S.ia.sugestoes.filter(function (x) { return x.id === c.id; })[0]; if (!s) return { ok: false, erro: 'sugestão vencida' };
      s.estado = 'aplicada'; canal(17).fader_db = s.para; S.ia.metricas.aceitas += 1;
      log('ia.suggestion.approved', s.alvo, { origin: 'operador_ponte' }); log('mixer.parameter.changed', 'digital/canal/17/fader', { old: s.de, new: s.para, origin: 'ia', quality: 'commanded' });
      return { ok: true };
    },
    'ia/rejeitar': function (c) { S.ia.sugestoes.forEach(function (s) { if (s.id === c.id) s.estado = 'rejeitada'; }); S.ia.metricas.rejeitadas += 1; log('ia.suggestion.rejected', 'ia', { payload: { motivo: c.motivo } }); return { ok: true }; },
    'ia/desfazer': function () { var s = S.ia.sugestoes[0]; if (s && s.estado === 'aplicada') { canal(17).fader_db = s.de; s.estado = 'desfeita'; S.ia.metricas.desfeitas += 1; } return { ok: true }; },
    'ia/feedback': function (c) { log('feedback.recorded', 'ia', { payload: c }); return { ok: true }; },
    'aprendizado/avaliar': function (c) { S.aprendizado.candidatos.forEach(function (p) { if (p.id === c.id) { p.ab = { baseline: 0.61, candidato: 0.68, holdout: S.aprendizado.holdout, n: 42 }; p.estado = 'avaliado'; } }); return { ok: true }; },
    'aprendizado/promover': function (c) {
      var p = S.aprendizado.candidatos.filter(function (x) { return x.id === c.id; })[0];
      if (!p || !p.ab) return { ok: false, erro: 'Avalie no replay A/B antes de promover.' };
      if (!c.revisor) return { ok: false, erro: 'Promoção precisa de revisor.' };
      p.estado = 'promovido'; S.aprendizado.perfis.unshift({ nome: 'Louvor domingo', versao: 5, promovido: iso(agora()), por: c.revisor }); return { ok: true };
    },
    'historico/exportar': function () { return { ok: true, eventos: S.eventos.length, formato: 'ndjson', nota: 'No protótipo o arquivo não é gerado.' }; },
    'replay/abrir': function (c) { S.replay.aberto = { id: c.id, posicao_s: 0, duracao_s: 3720, tocando: false, velocidade: 1 }; return { ok: true }; },
    'replay/transporte': function (c) { Object.assign(S.replay.aberto || {}, c); return { ok: true }; },
    'luz/animacao': function (c) { Object.assign(S.luz, c); log('luz.animation.configured', 'luz/animacao/' + S.luz.animacao, { payload: c }); return { ok: true }; },
    'x32/conectar': function () { S.x32.estado = 'conectado'; S.x32.stale = false; log('x32.connection.up', 'x32'); log('x32.baseline.completed', 'x32'); return { ok: true }; },
    'distribuicao/fallback': function (c) { S.distribuicao.fallback = c.fonte; S.distribuicao.srt.fonte = c.fonte; return { ok: true }; }
  };

  // -- jornadas J01–J09 -------------------------------------------------------
  function set(fn) { return fn; }
  var JORNADAS = [
    { id: 'J01', nome: 'Primeira ligação e calibração', passos: [
      { t: 'A Ponte abre sem a X32', ir: 'diagnostico', f: set(function () { S.x32.estado = 'sem_resposta'; S.x32.stale = true; S.alertas = [{ nivel: 'alerta', texto: 'X32 sem resposta em 127.0.0.1 de teste (sintético). Leitura indisponível.' }]; }) },
      { t: 'Reaper aberto com a X-USB: conflito detectado, nada foi interrompido', ir: 'diagnostico', f: set(function () { S.captura.estado = 'ocupado'; S.captura.reaper.conflito = true; S.alertas.push({ nivel: 'alerta', texto: 'O dispositivo X-USB está ocupado (Reaper). A Ponte NÃO tomou o dispositivo; tenta de novo em 10 s.' }); }) },
      { t: 'Recuperação: captura compartilhada volta, VS seguiu tocando', ir: 'diagnostico', f: set(function () { S.captura.estado = 'capturando'; S.captura.reaper.conflito = false; S.alertas = S.alertas.slice(0, 1); }) },
      { t: 'Conectar à mesa → baseline e snapshot', ir: 'salao', f: set(function () { ACOES['x32/conectar'](); S.alertas = []; }) },
      { t: 'Mapear Bumbo, Pastor, Click e Aux no assistente', ir: 'calibracao', f: set(function () { S._wizard = 4; }) },
      { t: 'Salvar a calibração (versão nova)', ir: 'calibracao', f: set(function () { ACOES['calibracao/salvar']({ nota: 'J01' }); }) }] },
    { id: 'J02', nome: 'Estúdio: DSP, solo, preset e desfazer', passos: [
      { t: 'Abrir o Estúdio, banco 17–24', ir: 'estudio', f: set(function () { S._banco = 2; }) },
      { t: 'Escolher o canal 18 (Voz 1)', ir: 'canal-18', f: null },
      { t: 'Ligar o compressor e +2 dB em 3 kHz', ir: 'canal-18', f: set(function () { ajustar({ alvo: 'canal:18', parametro: 'dsp.comp.on', valor: true }); ajustar({ alvo: 'canal:18', parametro: 'dsp.eq.2.ganho', valor: 4 }); }) },
      { t: 'Solo de monitor: o master não muda', ir: 'estudio', f: set(function () { canal(18).solo = true; S.monitor.solo = [18]; }) },
      { t: 'Salvar preset e comparar com a versão anterior', ir: 'presets', f: set(function () { ACOES.presets({ nome: 'Louvor domingo' }); S._comparar = true; }) },
      { t: 'Desfazer: e a X32 continua igual (fader físico intacto)', ir: 'salao', f: set(function () { ACOES['mix/desfazer'](); canal(18).solo = false; S.monitor.solo = []; }) }] },
    { id: 'J03', nome: 'X32: alteração externa, Aux em ensaio, override', passos: [
      { t: 'Alguém mexe no fader do Pastor na superfície', ir: 'salao', f: set(function () { var p = S.x32.parametros[0]; log('x32.parameter.changed', 'x32/ch/17/mix/fader', { old: p.valor, new: -0.5, origin: 'externa_origem_indeterminada', quality: 'observed', actor_id: null, unit: 'db' }); p.valor = -0.5; p.idade_s = 0; }) },
      { t: 'Histórico e diff com o baseline: autor desconhecido', ir: 'historico', f: set(function () { S._filtro = 'x32'; }) },
      { t: 'Liberar Aux 1/2 em ENSAIO (técnico autorizou)', ir: 'config', f: set(function () { S.modo = 'ensaio'; S.flags.x32_escrita = true; }) },
      { t: 'Comando → envio → leitura confirma', ir: 'salao', f: set(function () { ACOES['x32/comando']({ caminho: 'auxin/01/mix/on', valor: 'ON' }); }) },
      { t: 'Operador mexe no Aux: override, lease revogado', ir: 'salao', f: set(function () { log('comando.lease_revoked', 'x32/auxin/01/mix/fader', { origin: 'externa_origem_indeterminada', payload: { motivo: 'alteração externa durante o lease' } }); S.alertas = [{ nivel: 'info', texto: 'Alteração humana no Aux 1/2: a automação parou de escrever (prioridade humana).' }]; }) },
      { t: 'Suspender a escrita física', ir: 'salao', f: set(function () { S.flags.x32_escrita = false; S.alertas = []; }) }] },
    { id: 'J04', nome: 'Vídeo do Holyrics controla o Aux', passos: [
      { t: 'Abrir a regra do vídeo', ir: 'regra-video-holyrics', f: null },
      { t: 'Simular: play → fade → fim → restauração', ir: 'regra-video-holyrics', f: set(function () { ACOES['automacoes/simular']({ id: 'video-holyrics' }); }) },
      { t: 'Simular com ajuste manual durante o vídeo', ir: 'regra-video-holyrics', f: set(function () { ACOES['automacoes/simular']({ id: 'video-holyrics', cenario: 'manual' }); }) },
      { t: 'Simular perda de rede', ir: 'regra-video-holyrics', f: set(function () { ACOES['automacoes/simular']({ id: 'video-holyrics', cenario: 'rede' }); }) },
      { t: 'Simular vídeo sem fim (timeout)', ir: 'regra-video-holyrics', f: set(function () { ACOES['automacoes/simular']({ id: 'video-holyrics', cenario: 'timeout' }); }) }] },
    { id: 'J05', nome: 'Luz musical: bumbo, refrão e fallback', passos: [
      { t: 'Escolher pulsação do bumbo em 1+6 e 4+5', ir: 'luz', f: set(function () { ACOES['luz/animacao']({ animacao: 'pulsacao-bumbo', grupos: ['1+6', '4+5'] }); }) },
      { t: 'Mapa musical: chega o refrão (energia sobe)', ir: 'luz', f: set(function () { S.contexto.parte = 'Refrão'; S.contexto.context_version += 1; S.luz.intensidade = 0.8; }) },
      { t: 'Click some: BPM estimado com confiança menor', ir: 'luz', f: set(function () { S.contexto.click = false; S.contexto.bpm_confianca = 0.41; S.luz.confianca = 0.41; }) },
      { t: 'Confiança baixa / pregação: fallback para ambiente', ir: 'luz', f: set(function () { S.contexto.momento = 'Pregação'; S.luz.modo = 'ambiente'; S.luz.ativo = false; }) }] },
    { id: 'J06', nome: 'Gravação autorizada e replay', passos: [
      { t: 'Ver estimativa de disco e retenção', ir: 'gravacoes', f: null },
      { t: 'Autorizar e começar a gravar o ensaio', ir: 'gravacoes', f: set(function () { ACOES['gravacoes/iniciar']({ consentimento: { autor: 'Técnico (sintético)', proposito: 'ensaio', escopo: 'ensaio', aviso_exibido: true } }); }) },
      { t: 'Encerrar a gravação', ir: 'gravacoes', f: set(function () { ACOES['gravacoes/parar'](); }) },
      { t: 'Replay com letras, batidas e alterações', ir: 'replay', f: set(function () { ACOES['replay/abrir']({ id: 'g-ensaio-0412' }); S.replay.aberto.posicao_s = 214; }) },
      { t: 'Exportar pacote autorizado', ir: 'historico', f: set(function () { ACOES['historico/exportar'](); }) }] },
    { id: 'J07', nome: 'Assistente: +1 dB digital e aprendizado', passos: [
      { t: 'Sugestão +1 dB no Pastor (observador não aplica)', ir: 'assistente', f: null },
      { t: 'Passar a copiloto e aprovar', ir: 'assistente', f: set(function () { S.ia.modo = 'copiloto'; ACOES['ia/aprovar']({ id: 's-17' }); }) },
      { t: 'Feedback do técnico', ir: 'assistente', f: set(function () { ACOES['ia/feedback']({ nota: 'bom' }); }) },
      { t: 'Candidato de aprendizado → avaliação A/B no replay', ir: 'aprendizado', f: set(function () { ACOES['aprendizado/avaliar']({ id: 'p-3' }); }) },
      { t: 'Promover perfil (revisado). Autonomia segue indisponível', ir: 'aprendizado', f: set(function () { ACOES['aprendizado/promover']({ id: 'p-3', revisor: 'Técnico (sintético)' }); }) }] },
    { id: 'J08', nome: 'Investigar o culto na linha do tempo', passos: [
      { t: 'Selecionar o culto e filtrar X32 + vozes', ir: 'historico', f: set(function () { S._filtro = 'x32'; }) },
      { t: 'Correlacionar fader com a letra no ar', ir: 'historico', f: set(function () { S._sel = 'ev-5'; }) },
      { t: 'Lacuna de rede: horário de observação, sem inventar', ir: 'historico', f: set(function () { S._sel = 'ev-10'; }) },
      { t: 'Abrir snapshot e diff', ir: 'salao', f: set(function () { S._diff = true; }) },
      { t: 'Exportar os eventos', ir: 'historico', f: set(function () { ACOES['historico/exportar'](); }) }] },
    { id: 'J09', nome: 'Falhas: OBS, USB e disco', passos: [
      { t: 'OBS/receptor fora: SRT cai e tenta de novo', ir: 'distribuicao', f: set(function () { S.distribuicao.srt.estado = 'caiu'; S.distribuicao.srt.reconexoes = 3; S.alertas = [{ nivel: 'critico', texto: 'Envio SRT caiu. O resto do estúdio segue funcionando.' }]; }) },
      { t: 'USB some: captura sem dispositivo, módulos seguem', ir: 'diagnostico', f: set(function () { S.captura.estado = 'sem_dispositivo'; S.alertas.push({ nivel: 'critico', texto: 'X-USB desconectada. Lacuna registrada desde ' + new Date(agora()).toLocaleTimeString('pt-BR') + '.' }); }) },
      { t: 'Disco abaixo da reserva: gravação para antes de faltar', ir: 'gravacoes', f: set(function () { S.disco.livre_gb = 1.6; S.gravacao.disco_livre_gb = 1.6; S.alertas.push({ nivel: 'alerta', texto: 'Disco com 1,6 GB: gravação de conteúdo suspensa; eventos continuam.' }); }) },
      { t: 'Escolher saída alternativa confirmada', ir: 'distribuicao', f: set(function () { S.distribuicao.fallback = 'manual'; }) },
      { t: 'Recuperar e ver o relatório de incidentes', ir: 'diagnostico', f: set(function () { S.captura.estado = 'capturando'; S.distribuicao.srt.estado = 'enviando'; S.disco.livre_gb = 212; S.gravacao.disco_livre_gb = 212; S.alertas = []; S._incidentes = true; }) }] }
  ];

  window.SomPrototipo = {
    sintetico: true,
    estado: function () { S.em = iso(agora()); S.registro.ultimo_lote = S.em; return Promise.resolve(JSON.parse(JSON.stringify(S, function (k, v) { return v === -Infinity ? null : v; }))); },
    medidores: medidores,
    acao: function (rota, corpo) {
      var f = ACOES[rota];
      if (!f) return Promise.resolve({ ok: false, erro: 'Ação não existe no protótipo: ' + rota });
      var r = f(corpo || {});
      return Promise.resolve(r);
    },
    historico: function (filtros) {
      var lista = S.eventos.slice();
      if (filtros && filtros.familia) lista = lista.filter(function (e) { return e.type.indexOf(filtros.familia + '.') === 0 || (filtros.familia === 'x32' && e.resource && e.resource.indexOf('x32/') === 0); });
      return Promise.resolve({ eventos: lista, lacunas: lista.filter(function (e) { return e.type === 'telemetry.gap'; }) });
    },
    jornadas: JORNADAS,
    _S: S
  };
})();
