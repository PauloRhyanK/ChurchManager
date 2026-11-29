// Painel do operador. JS puro, sem build, sem internet.
//
// O que a tela NUNCA faz sozinha: mandar comando. Trocar de momento, trocar de
// aba, buscar, ampliar: nada disso chega ao OBS, ao Holyrics ou a luz. So os
// botoes de acao (projetar, cena, gravar...) mandam, e cada um mostra o
// resultado que o servidor devolveu.
'use strict';

const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const guardar = (k, v) => { try { localStorage.setItem('operador.' + k, v); } catch (e) { /* sem armazenamento: so nao lembra */ } };
const lembrar = (k, padrao) => { try { return localStorage.getItem('operador.' + k) || padrao; } catch (e) { return padrao; } };

let D = null;           // o retrato: {painel, operador}
let C = null;           // conteudo grande (letras, slides), por versao
let versaoC = null;
let abaFixada = null;   // aba escolhida a mao; solta quando o momento muda
let contextoAntes = null;
let modoCamera = lembrar('modo', 'ar');
let ocupados = new Set();

const ABAS = [
  ['lista', 'Lista'], ['preparacao', 'Preparação'], ['louvor', 'Louvor'], ['avisos', 'Avisos'],
  ['ofertorio', 'Ofertório'], ['palavra', 'Palavra'], ['encerramento', 'Encerrar'], ['celulares', 'Celulares e live'],
];
const ABA_DO_TIPO = {geral: 'avisos'};

// -- falar com a Ponte ----------------------------------------------------------

const CONFIRMACOES = {
  gravar: {titulo: 'Parar a gravação?', texto: 'A gravação é a cópia do culto. Pare só se o culto já acabou.', sim: 'Parar gravação'},
  transmitir_on: {titulo: 'Iniciar a transmissão?', texto: 'O OBS começa a enviar para o YouTube.', sim: 'Transmitir'},
  transmitir_off: {titulo: 'Parar a transmissão?', texto: 'Quem assiste pelo YouTube deixa de ver.\nA gravação continua.', sim: 'Parar transmissão'},
  estado: {titulo: 'Reabrir o culto?', texto: 'O culto volta para "em andamento". A transmissão e a gravação não religam sozinhas.', sim: 'Reabrir'},
  encerrar_culto: {titulo: 'Encerrar o culto?', texto: 'Para a transmissão e a gravação.\nA luz, o telão e o som continuam como estão.', sim: 'Encerrar culto'},
  visibilidade: {titulo: 'Abrir a transmissão para o público?', texto: 'Qualquer pessoa vai poder achar a live no canal.', sim: 'Tornar pública'},
  luz_apagar: {titulo: 'Apagar toda a luz?', texto: 'O palco fica escuro, inclusive a luz da frente.', sim: 'Apagar'},
  momento_aplicar: {titulo: 'Aplicar mesmo assim?', texto: 'As ações escolhidas tiram algo do ar, iniciam a transmissão ou apagam a luz.', sim: 'Aplicar'},
};

function confirmacaoDe(corpo) {
  if (corpo.tipo === 'transmitir') return CONFIRMACOES[corpo.ligar ? 'transmitir_on' : 'transmitir_off'];
  return CONFIRMACOES[corpo.tipo] || {titulo: 'Confirmar?', texto: '', sim: 'Confirmar'};
}

function perguntar(c) {
  return new Promise(resolve => {
    const dlg = $('dlg-confirmar');
    $('conf-titulo').textContent = c.titulo;
    $('conf-texto').textContent = c.texto || '';
    $('conf-sim').textContent = c.sim || 'Confirmar';
    dlg.returnValue = '';
    dlg.onclose = () => resolve(dlg.returnValue === 'sim');
    dlg.showModal();
  });
}

async function agir(corpo, botao) {
  const chave = JSON.stringify(corpo);
  if (ocupados.has(chave)) return null;
  ocupados.add(chave);
  if (botao) botao.disabled = true;
  try {
    let r = await enviar(corpo);
    if (r.status === 409 && r.json.confirmar) {
      const c = Object.assign({}, confirmacaoDe(corpo));
      if (!c.texto) c.texto = r.json.erro || '';
      if (!(await perguntar(c))) { mostrarUltima('Cancelado', true); return null; }
      r = await enviar(Object.assign({}, corpo, {confirmado: true}));
    }
    if (r.status === 409 && r.json.canal_errado) {
      const ok = await perguntar({titulo: 'A chave do OBS não é do canal da igreja', texto: r.json.erro +
        '\n\nO melhor é corrigir a chave antes (aba Preparação).', sim: 'Transmitir mesmo assim'});
      if (!ok) { mostrarUltima('Transmissão não iniciada', false); return null; }
      r = await enviar(Object.assign({}, corpo, {confirmado: true, mesmo_assim: true}));
    }
    if (r.status >= 400) { mostrarUltima(r.json.erro || 'não deu certo', false); return r.json; }
    if (r.json.titulo) mostrarUltima(r.json.titulo + (r.json.detalhe && r.json.detalhe !== 'tudo certo' ? ' — ' + r.json.detalhe : ''), r.json.ok !== false);
    consultar();
    return r.json;
  } catch (e) {
    mostrarUltima('Sem resposta da Ponte: ' + e.message, false);
    return null;
  } finally {
    ocupados.delete(chave);
    if (botao) botao.disabled = false;
  }
}

let seqComando = 0;
async function enviar(corpo) {
  // Um id por toque: se o pedido chegar duas vezes, a Ponte executa uma so.
  if (!corpo.id_comando) corpo = Object.assign({id_comando: Date.now().toString(36) + '-' + (++seqComando) + '-' + Math.random().toString(36).slice(2, 6)}, corpo);
  const r = await fetch('/api/operador/acao', {method: 'POST', cache: 'no-store',
    headers: {'Content-Type': 'application/json', 'X-Ponte-Operador': '1'}, body: JSON.stringify(corpo)});
  let json = {};
  try { json = await r.json(); } catch (e) { json = {erro: 'resposta estranha da Ponte (' + r.status + ')'}; }
  return {status: r.status, json};
}

function mostrarUltima(texto, ok) {
  const el = $('ultima');
  el.textContent = texto;
  el.className = 'ultima ' + (ok ? 'ok' : 'falha');
  el.title = texto;
}

// Qualquer elemento com data-a manda a acao do JSON dele.
document.addEventListener('click', ev => {
  const alvo = ev.target.closest('[data-a]');
  if (!alvo || alvo.disabled) return;
  ev.preventDefault();
  agir(JSON.parse(alvo.dataset.a), alvo);
});
const acao = obj => esc(JSON.stringify(obj));
const botao = (rotulo, obj, classe, extra) =>
  '<button type="button" class="bt ' + (classe || '') + '" data-a="' + acao(obj) + '"' + (extra || '') + '>' + rotulo + '</button>';

// -- o laco ---------------------------------------------------------------------

async function consultar() {
  try {
    const r = await fetch('/api/operador', {cache: 'no-store'});
    const json = await r.json();
    if (r.status === 403) {
      // Aparelho nao pareado: o painel de sempre continua aberto para ele.
      $('faixa-negado').innerHTML = esc(json.erro) + ' <a href="/painel-ao-vivo" style="color:#fff;text-decoration:underline">Abrir o painel de sempre</a>';
      $('faixa-negado').hidden = false;
      document.body.classList.add('travado');
      return;
    }
    $('faixa-negado').hidden = true;
    $('faixa-conexao').hidden = true;
    D = json;
    const v = D.painel.conteudo_versao;
    if (v !== versaoC) { versaoC = v; buscarConteudo(); }
    desenhar();
  } catch (e) {
    $('faixa-conexao').hidden = false;
  }
}

async function buscarConteudo() {
  try { C = await (await fetch('/api/painel/conteudo', {cache: 'no-store'})).json(); } catch (e) { C = null; }
  if (D) desenhar();
}

setInterval(consultar, 1000);
consultar();

// -- desenho ---------------------------------------------------------------------

function desenhar() {
  const p = D.painel, o = D.operador;
  $('faixa-sim').hidden = !p.simulacao;
  const fn = $('faixa-negado');
  if (o.so_acompanha) { fn.textContent = 'Este aparelho só acompanha (' + o.autor + '). Os botões não comandam nada.'; fn.hidden = false; }
  $('relogio').textContent = p.hora || '--:--';
  const ec = $('estado-culto');
  ec.dataset.estado = o.culto.estado;
  $('estado-nome').textContent = o.culto.nome;
  desenharLinha(p, o);
  desenharStatus(p, o);
  desenharTelao(p);
  desenharAbas(o);
  desenharContexto(p, o);
  desenharTransmissao(p, o);
  desenharLuz(p, o);
  desenharAlertas(p, o);
}

function desenharLinha(p, o) {
  const prog = o.programacao;
  if (prog && prog.itens.length) {
    // A faixa vem do roteiro do ChurchManager (cada item com id e tipo proprios).
    const at = prog.atual;
    const html = prog.itens.map(m => {
      let classe = 'etapa';
      if (at != null && m.indice < at) classe += ' feito';
      else if (m.indice === at) classe += ' atual';
      else if ((at == null && m.indice === 0) || m.indice === at + 1) classe += ' proximo';
      return '<button type="button" class="' + classe + '" title="' + esc((m.hora ? m.hora + ' · ' : '') + (m.resumo ? 'Ações: ' + m.resumo : 'sem ações ligadas')) +
        ' (trocar aqui não aciona nada)" data-a="' + acao({tipo: 'momento', item: m.id}) + '"' + (m.indice === at ? ' aria-current="step"' : '') + '>' + esc(m.nome) + '</button>';
    }).join('');
    if ($('linha').innerHTML !== html) $('linha').innerHTML = html;
    $('bt-acoes').disabled = at == null || !prog.itens[at].cue;
    return;
  }
  const atual = p.ordem ? p.ordem.atual : null;
  const html = o.momentos.map(m => {
    let classe = 'etapa';
    if (atual != null && m.indice < atual) classe += ' feito';
    else if (m.indice === atual) classe += ' atual';
    else if ((atual == null && m.indice === 0) || m.indice === atual + 1) classe += ' proximo';
    return '<button type="button" class="' + classe + '" title="' + esc(m.resumo ? 'Ações configuradas: ' + m.resumo : '') +
      ' (trocar aqui não aciona nada)" data-a="' + acao({tipo: 'momento', momento: m.id, versao: p.ordem.versao}) + '"' +
      (m.indice === atual ? ' aria-current="step"' : '') + '>' + esc(m.nome) + '</button>';
  }).join('');
  if ($('linha').innerHTML !== html) $('linha').innerHTML = html;
  $('bt-acoes').disabled = atual == null;
}

function relogio(ms) {
  if (ms == null) return '';
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, ss = s % 60;
  return (h ? h + ':' : '') + String(m).padStart(h ? 2 : 1, '0') + ':' + String(ss).padStart(2, '0');
}

function sinal(classe, texto, titulo) {
  return '<span class="sinal ' + classe + '" title="' + esc(titulo || texto) + '"><i></i>' + esc(texto) + '</span>';
}

function desenharStatus(p, o) {
  const t = p.transmissao, s = [];
  if (!t) s.push(sinal('falha', 'OBS', 'O OBS não responde'));
  else {
    const rec = t.recepcao || {};
    if (t.no_ar && rec.caso === 'ok') s.push(sinal('ar', 'AO VIVO ' + relogio(t.tempo_ms), 'O YouTube confirmou que está recebendo'));
    else if (t.no_ar) s.push(sinal('atencao', 'ENVIANDO ' + relogio(t.tempo_ms), rec.texto || 'O OBS envia; o YouTube ainda não confirmou'));
    else s.push(sinal('', 'FORA DO AR'));
    const g = (t.numeros || {}).gravacao_ms;
    if (t.gravando) s.push(sinal('rec', 'REC ' + relogio(g), 'Gravando no notebook'));
    else s.push(sinal(o.culto.estado === 'culto' ? 'atencao' : '', 'SEM GRAVAÇÃO'));
  }
  const tl = p.telao;
  if (!tl) s.push(sinal('falha', 'TELÃO', 'O Holyrics não responde'));
  else if (tl.preta) s.push(sinal('atencao', 'TELÃO PRETO'));
  else s.push(sinal('ok', 'TELÃO'));
  const luz = (p.sistemas || []).find(x => x.nome === 'Luz');
  if (!p.luz) s.push(sinal('', 'LUZ DESLIGADA'));
  else if (luz && luz.estado === 'erro') s.push(sinal('falha', 'LUZ', luz.detalhe));
  else s.push(sinal('ok', 'LUZ', 'Envio da luz ativo (sem confirmação física)'));
  const net = p.internet;
  if (net && net.estado === 'caiu') s.push(sinal('falha', 'SEM INTERNET', net.detalhe));
  else if (net && net.estado === 'lenta') s.push(sinal('atencao', 'INTERNET LENTA', net.detalhe));
  else if (net) s.push(sinal('ok', 'INTERNET'));
  const html = s.join('');
  if ($('status').innerHTML !== html) $('status').innerHTML = html;
}

function srcDaImagem(b64) {
  if (/^data:image\//.test(b64)) return b64;
  return 'data:image/' + (b64.slice(0, 5) === 'iVBOR' ? 'png' : 'jpeg') + ';base64,' + b64;
}
const textoDe = s => (s && s.linhas && s.linhas.length) ? s.linhas.join('\n') : '';

let telaoAntes = '';
function desenharTelao(p) {
  const tv = p.telao_ao_vivo, tl = p.telao || {};
  const slides = (C && C.telao) || [];
  const vazio = !tv || tv.vazio;
  const i = tv && tv.slide != null ? tv.slide : 0;
  const atual = slides[i];
  let tela;
  if (!p.telao) tela = '<span class="vazio">O Holyrics não responde</span>';
  else if (vazio) tela = '<span class="vazio">Nada no telão</span>';
  else if (atual && atual.imagem) tela = '<img alt="" src="' + srcDaImagem(atual.imagem) + '">';
  else tela = '<span class="letra">' + esc(textoDe(atual) || (tv.nome || '')) + '</span>';
  const total = tv && (tv.total || slides.length);
  const preta = !!tl.preta;
  const rot = preta ? 'TELA PRETA' : (vazio ? 'VAZIO' : 'NO TELÃO');
  let h = '<div class="tela-atual' + (preta ? ' preta' : (!vazio ? ' no-ar' : '')) + '"><span class="tela-rotulo">' + rot + '</span>' + tela + '</div>';
  h += '<div class="lado-telao"><div class="nome-apres">' + esc(vazio ? '—' : (tv.nome || 'Apresentação')) + '</div>' +
    '<div class="contador">' + (vazio ? '' : 'slide ' + (i + 1) + (total ? ' de ' + total : '')) + '</div>' +
    (tv && tv.erro ? '<div class="nota" style="color:#FFB3B4">' + esc(tv.erro) + '</div>' : '') +
    '<div class="passar">' +
    botao('← Voltar', {tipo: 'telao_slide', para: 'anterior'}, 'grande', vazio || i === 0 ? ' disabled' : '') +
    botao('Avançar →', {tipo: 'telao_slide', para: 'proximo'}, 'grande forte', vazio || (total && i + 1 >= total) ? ' disabled' : '') +
    botao('Tirar', {tipo: 'telao_tirar'}, '', vazio ? ' disabled' : '') +
    botao(preta ? 'Voltar imagem' : 'Tela preta', {tipo: 'telao_preta', ligar: !preta}, preta ? 'forte' : '', !p.telao ? ' disabled' : '') +
    '</div>' + htmlProximoDaLista() + (D.operador.anterior ? botao('↩ Voltar a: ' + esc(String(D.operador.anterior.titulo || '').slice(0, 28)), {tipo: 'voltar_anterior'}, 'peq', D.operador.anterior.ref ? '' : ' disabled title="não dá para reabrir daqui"') : '') +
    '</div>';
  if (!vazio && slides.length > 1) {
    h += '<div class="tira">' + slides.map((s, n) => '<button type="button" class="mini' + (n === i ? ' atual' : '') + '" data-a="' +
      acao({tipo: 'telao_slide', para: n}) + '">' + (s.imagem ? '<img alt="" src="' + srcDaImagem(s.imagem) + '">' : esc(textoDe(s))) +
      '<span class="n">' + (n + 1) + '</span></button>').join('') + '</div>';
  }
  if (h !== telaoAntes) {
    telaoAntes = h;
    $('telao').innerHTML = h;
    const at = $('telao').querySelector('.mini.atual');
    if (at) at.scrollIntoView({block: 'nearest', inline: 'center'});
  }
}

// O proximo da lista do culto, um toque (projetar e sempre um pedido).
function htmlProximoDaLista() {
  const L = (D.operador || {}).lista || {itens: []};
  if (!L.itens.length) return '';
  const i = L.atual ? L.itens.findIndex(x => x.uid === L.atual) : -1;
  const prox = L.itens[i + 1];
  if (!prox) return '';
  return botao('▶ Próximo da lista: ' + esc(String(prox.titulo).slice(0, 26)), {tipo: 'lista_projetar', uid: prox.uid}, 'peq');
}

function abaAtual(o) {
  const doMomento = ABA_DO_TIPO[o.contexto] || o.contexto;
  if (contextoAntes !== o.contexto) { contextoAntes = o.contexto; abaFixada = null; }
  return abaFixada || doMomento;
}

function desenharAbas(o) {
  const doMomento = ABA_DO_TIPO[o.contexto] || o.contexto;
  const sel = abaAtual(o);
  const html = ABAS.map(([id, nome]) => '<button type="button" role="tab" class="aba' + (id === doMomento ? ' do-momento' : '') +
    '" aria-selected="' + (id === sel) + '" data-aba="' + id + '">' + nome + '</button>').join('');
  if ($('abas').innerHTML !== html) $('abas').innerHTML = html;
}
$('abas').addEventListener('click', ev => {
  const b = ev.target.closest('[data-aba]');
  if (!b) return;
  abaFixada = b.dataset.aba;
  desenhar();
});

function checa(estado, titulo, detalhe, botoes) {
  return '<div class="checa ' + estado + '"><span class="ic"></span><div><div class="t">' + esc(titulo) + '</div>' +
    (detalhe ? '<div class="d">' + esc(detalhe) + '</div>' : '') + '</div><div class="linha-botoes">' + (botoes || '') + '</div></div>';
}

let contextoHtml = '';
function desenharContexto(p, o) {
  const aba = abaAtual(o);
  let h = '';
  if (aba === 'preparacao') h = ctxPreparacao(p, o);
  else if (aba === 'louvor') h = ctxLouvor(p);
  else if (aba === 'palavra') h = ctxPalavra(p);
  else if (aba === 'ofertorio') h = ctxOfertorio(p);
  else if (aba === 'encerramento') h = ctxEncerrar(p, o);
  else if (aba === 'lista') h = ctxLista(o);
  else if (aba === 'celulares') h = ctxCelulares(p);
  else h = ctxAvisos(p);
  if (h !== contextoHtml) { contextoHtml = h; $('contexto').innerHTML = h; }
}

function ctxPreparacao(p, o) {
  const t = p.transmissao, c = o.canal;
  let h = '<div class="grupo-checa">';
  h += checa(t ? 'ok' : 'falha', 'OBS', t ? 'conectado' : 'não responde. O notebook está ligado, com o OBS aberto?');
  h += checa(p.telao ? 'ok' : 'falha', 'Holyrics', p.telao ? 'conectado' : 'não responde. Ele está aberto neste PC?');
  const luz = (p.sistemas || []).find(x => x.nome === 'Luz');
  h += checa(!p.luz ? 'neutro' : (luz && luz.estado === 'erro' ? 'falha' : 'ok'), 'Luz',
    !p.luz ? 'desligada neste PC' : (luz && luz.estado === 'erro' ? luz.detalhe : 'envio ativo — confira no palco: a luz não confirma se acendeu'));
  let est = 'neutro', det = 'ainda não conferido';
  if (c) {
    est = c.estado === 'certo' ? 'ok' : (c.estado === 'outro' ? 'falha' : 'atencao');
    det = c.texto + (c.canal ? ' (canal: ' + c.canal + ')' : '');
  }
  h += checa(est, 'Canal da transmissão', det,
    botao('Conferir', {tipo: 'canal_conferir'}, 'peq') +
    (c && c.estado === 'outro' && c.pode_corrigir ? botao('Corrigir chave', {tipo: 'canal_corrigir'}, 'peq forte') : ''));
  const grav = t && t.gravando;
  h += checa(grav ? 'ok' : 'atencao', 'Gravação', grav ? 'gravando' : 'comece a gravar antes do culto. Ela continua mesmo sem internet.',
    t && !grav ? botao('Gravar', {tipo: 'gravar', ligar: true}, 'peq') : '');
  h += '</div>' + htmlRotina();
  if (o.culto.estado !== 'culto') {
    h += '<div class="chamada"><div><div class="t" style="font-weight:700">Tudo pronto?</div><div class="nota">Pode começar com pendências. Iniciar o culto não liga nada.</div></div>' +
      botao('Iniciar culto', {tipo: 'estado', estado: 'culto'}, 'forte grande') + '</div>';
  }
  return h;
}

// -- rotina de preparacao (o guia de chegada, em duas apresentacoes) --------
// O progresso e o MESMO do /aqui e do /chegada (mora no servidor). Pode
// entrar no culto com pendencias; "feito mesmo assim" fica ambar, nunca verde.
let G = null, modoPrep = lembrar('preparo', 'rapida'), guiaEm = 0;
async function buscarGuia() {
  try { G = await (await fetch('/api/chegada', {cache: 'no-store'})).json(); } catch (e) { G = null; }
  guiaEm = Date.now();
  if (D) desenhar();
}
setInterval(() => { if (D && abaAtual(D.operador) === 'preparacao' && Date.now() - guiaEm > 4000) buscarGuia(); }, 1000);

function estadoDoPasso(ps) {
  if (ps.feito && ps.como_feito === 'forcado') return 'atencao';
  if (ps.feito) return 'ok';
  if (ps.medida && ps.medida.ok === false) return 'falha';
  return 'neutro';
}

function htmlRotina() {
  if (!G) { buscarGuia(); return '<p class="nota" style="margin-top:10px">Carregando a rotina…</p>'; }
  if (G.erro_do_roteiro) return '<p class="nota" style="margin-top:10px">Rotina indisponível: ' + esc(G.erro_do_roteiro) + '</p>';
  const feitos = G.passos.filter(x => x.feito).length;
  let h = '<div class="cab" style="margin-top:14px"><span class="titulo-area">Rotina · ' + feitos + ' de ' + G.passos.length + '</span>' +
    '<div class="alternar"><button type="button" data-prep="rapida" aria-checked="' + (modoPrep === 'rapida') + '">Rápida</button>' +
    '<button type="button" data-prep="guiada" aria-checked="' + (modoPrep === 'guiada') + '">Guiada</button></div></div>';
  if (modoPrep === 'guiada') {
    const ps = G.passos.find(x => !x.feito);
    if (!ps) return h + '<p class="vazio-ctx">Rotina completa.</p>';
    const ilha = (G.ilhas.find(i => i.id === ps.ilha) || {}).nome || '';
    h += '<div class="parte-guiada" style="margin-top:8px;padding:14px;border-radius:12px;background:var(--area-2);border:1px solid var(--borda-forte)">' +
      '<div class="nota">' + esc(ilha) + '</div><div style="font-size:17px;font-weight:700;margin:4px 0 8px">' + esc(ps.frase) + '</div>' +
      (ps.medida && ps.medida.ok === false ? '<p class="aviso" style="color:var(--ambar)">' + esc(ps.medida.texto || 'ainda não confere') + '</p>' : '') +
      (ps.como.length ? '<details><summary class="nota">Como faço isso?</summary><ol>' + ps.como.map(c => '<li>' + esc(c) + '</li>').join('') + '</ol>' +
        (ps.se_falhar ? '<p class="nota">Se não der: ' + esc(ps.se_falhar) + '</p>' : '') + '</details>' : '') +
      '<div class="linha-botoes" style="margin-top:10px">' + botoesDoPasso(ps, true) + '</div></div>';
    return h;
  }
  G.ilhas.forEach(ilha => {
    const dela = G.passos.filter(x => x.ilha === ilha.id && !x.feito);
    if (!dela.length) { h += '<div class="checa ok" style="margin-top:6px"><span class="ic"></span><div class="t">' + esc(ilha.nome) + '</div><div class="d">tudo feito</div></div>'; return; }
    h += '<div class="titulo-area" style="margin:10px 0 4px">' + esc(ilha.nome) + ' · faltam ' + dela.length + '</div><div class="grupo-checa">' +
      dela.map(ps => checa(estadoDoPasso(ps), ps.titulo, ps.medida && ps.medida.ok === false ? (ps.medida.texto || '') : '', botoesDoPasso(ps, false))).join('') + '</div>';
  });
  return h;
}

function botoesDoPasso(ps, guiada) {
  let b = '';
  if (ps.acao) b += '<button type="button" class="bt peq forte" data-guia-acao="' + esc(ps.id) + '"' + (ps.acao.ocupado ? ' disabled' : '') + '>' + esc(ps.acao.rotulo) + '</button>';
  if (ps.tipo === 'manual') b += '<button type="button" class="bt peq' + (ps.acao ? '' : ' forte') + '" data-guia-feito="' + esc(ps.id) + '">Feito</button>';
  else b += '<button type="button" class="bt peq" data-guia-forcar="' + esc(ps.id) + '" title="Fica âmbar, não verde">Seguir assim</button>';
  return b;
}

document.addEventListener('click', async ev => {
  const prep = ev.target.closest('[data-prep]');
  if (prep) { modoPrep = prep.dataset.prep; guardar('preparo', modoPrep); desenhar(); return; }
  const b = ev.target.closest('[data-guia-acao],[data-guia-feito],[data-guia-forcar]');
  if (!b) return;
  b.disabled = true;
  try {
    let r;
    if (b.dataset.guiaAcao) {
      const ps = G.passos.find(x => x.id === b.dataset.guiaAcao);
      if (ps && ps.acao.confirmar && !(await perguntar({titulo: ps.titulo + '?', texto: ps.frase, sim: ps.acao.rotulo}))) { b.disabled = false; return; }
      r = await fetch('/api/chegada/acao/' + encodeURIComponent(b.dataset.guiaAcao), {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'});
      const j = await r.json();
      mostrarUltima((ps ? ps.titulo + ': ' : '') + (j.texto || (j.ok ? 'feito' : 'não deu certo')), j.ok !== false);
    } else {
      const id = b.dataset.guiaFeito || b.dataset.guiaForcar;
      r = await fetch('/api/chegada/feito/' + encodeURIComponent(id), {method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({feito: true, forcado: !!b.dataset.guiaForcar})});
      if (!r.ok) mostrarUltima((await r.json()).erro || 'não deu certo', false);
    }
  } catch (e) { mostrarUltima('Sem resposta da Ponte', false); }
  buscarGuia();
});

function ctxLouvor(p) {
  const musicas = (C && C.musicas) || [];
  const atual = p.louvor && p.louvor.musica ? p.louvor.musica.id : null;
  if (!musicas.length) return '<p class="vazio-ctx">Nenhuma música para hoje. Use a busca acima para achar no acervo do Holyrics.</p>';
  return '<ul class="lista">' + musicas.map((m, n) => '<li class="item' + (m.id === atual ? ' atual' : '') + '">' +
    '<span class="ord">' + (n + 1) + '</span><span class="nome">' + esc(m.titulo) + '</span>' +
    (m.tom ? '<span class="det">' + esc(m.tom) + '</span>' : '') +
    (m.id === atual ? '<span class="marca-ar">NO TELÃO</span>' : '') +
    (m.holyrics_id ? botao(m.id === atual ? 'Do início' : 'Projetar', {tipo: 'musica', do_dia: m.id}, 'peq' + (m.id === atual ? '' : ' forte'))
      : '<span class="det" title="Cole a letra no Holyrics pela tela Letras">sem letra no Holyrics</span>') +
    '</li>').join('') + '</ul>';
}

function ctxPalavra(p) {
  const w = p.palavra;
  const slides = (C && C.palavra) || [];
  if (!w || !w.ativa) return '<p class="vazio-ctx">Sem slides da Palavra para hoje. Versículos: digite na busca (ex.: Rm 8:28).</p>';
  let h = '<div class="linha-botoes" style="margin-bottom:8px"><strong>' + esc(w.titulo || 'Palavra') + '</strong>' +
    (w.pregador ? '<span class="nota">' + esc(w.pregador) + '</span>' : '') + '<span style="flex:1"></span>' +
    (w.visivel ? botao('← Anterior', {tipo: 'palavra_slide', para: 'anterior'}, 'peq') + botao('Próximo →', {tipo: 'palavra_slide', para: 'proximo'}, 'peq forte') +
      botao('Tirar', {tipo: 'palavra_tirar'}, 'peq')
      : botao('Projetar slides da Palavra', {tipo: 'slides_palavra'}, 'peq forte')) + '</div>';
  h += '<ul class="lista">' + slides.map((s, n) => {
    const atual = w.visivel && w.slide === n;
    const nome = s.titulo || s.referencia || (s.texto || '').slice(0, 80) || ('slide ' + (n + 1));
    return '<li class="item' + (atual ? ' atual' : '') + '"><span class="ord">' + (n + 1) + '</span><span class="nome">' + esc(nome) + '</span>' +
      (s.referencia && s.titulo ? '<span class="det">' + esc(s.referencia) + '</span>' : '') +
      (atual ? '<span class="marca-ar">NO TELÃO</span>' : botao('Mostrar', {tipo: 'palavra_slide', para: n}, 'peq')) + '</li>';
  }).join('') + '</ul>';
  if (w.aviso) h += '<p class="nota" style="margin-top:8px">' + esc(w.aviso) + '</p>';
  return h;
}

const ROTULO_ITEM = {musica: 'Música', versiculo: 'Versículo', imagem: 'Imagem', apresentacao: 'Apresentação', video: 'Vídeo', texto: 'Texto'};
function ctxLista(o) {
  const L = o.lista || {itens: []};
  if (!L.itens.length) return '<p class="vazio-ctx">A lista do culto está vazia. Monte em <a href="/conteudo">Conteúdo</a>, ou projete direto pela busca.</p>';
  return '<ul class="lista">' + L.itens.map((it, n) => {
    const atual = L.atual === it.uid;
    let extra = '';
    if (it.tipo === 'apresentacao' && atual) {
      const total = ((it.ref || {}).arquivos || []).length, i = L.atual_slide || 0;
      extra = botao('◀', {tipo: 'lista_projetar', uid: it.uid, slide: i - 1}, 'peq', i <= 0 ? ' disabled' : '') +
        '<span class="det">' + (i + 1) + ' / ' + total + '</span>' +
        botao('▶', {tipo: 'lista_projetar', uid: it.uid, slide: i + 1}, 'peq forte', i + 1 >= total ? ' disabled' : '');
    }
    return '<li class="item' + (atual ? ' atual' : '') + '"><span class="ord">' + (n + 1) + '</span>' +
      '<span class="det" style="width:80px">' + (ROTULO_ITEM[it.tipo] || it.tipo) + '</span><span class="nome">' + esc(it.titulo) + '</span>' + extra +
      (atual ? '<span class="marca-ar">ÚLTIMO</span>' : '') + botao(atual ? 'De novo' : 'Projetar', {tipo: 'lista_projetar', uid: it.uid}, 'peq' + (atual ? '' : ' forte')) + '</li>';
  }).join('') + '</ul><p class="nota" style="margin-top:8px"><a href="/conteudo">Montar e reorganizar a lista →</a></p>';
}

// Celulares (pregador, musico) e a live no YouTube. O codigo do link so vem
// de uma rota local; o retrato nao carrega o codigo.
let links = {pregador: null, musico: null};
async function lerLink(quem) {
  try { links[quem] = await (await fetch('/api/painel/' + quem, {cache: 'no-store'})).json(); } catch (e) { links[quem] = null; }
  contextoHtml = ''; if (D) desenhar();
}
function linhaDeLink(quem, nome, ativo) {
  const l = links[quem];
  if (ativo && !l) lerLink(quem);
  let h = '<div class="checa ' + (ativo ? 'ok' : 'neutro') + '"><span class="ic"></span><div><div class="t">' + nome + '</div>' +
    (ativo && l && l.ativo ? '<div class="d"><img class="qr" alt="QR do link" src="/api/qr?quem=' + quem + '&tamanho=150&v=' + encodeURIComponent(l.local.slice(-6)) + '">' +
      '<code class="endereco">' + esc(l.local) + '</code>' + (l.web ? '<br>pela internet: <code class="endereco">' + esc(l.web) + '</code>' : '') + '</div>'
      : '<div class="d">' + (ativo ? 'carregando…' : 'sem link: só a equipe passa') + '</div>') + '</div><div class="linha-botoes">';
  if (ativo) h += '<button type="button" class="bt peq" data-copiar="' + quem + '">Copiar</button>' + botao('Encerrar', {tipo: quem + '_link', acao: 'encerrar'}, 'peq');
  else h += '<button type="button" class="bt peq forte" data-gerar="' + quem + '">Gerar link</button>';
  return h + '</div></div>';
}
document.addEventListener('click', async ev => {
  const g = ev.target.closest('[data-gerar]');
  if (g) { await agir({tipo: g.dataset.gerar + '_link', acao: 'gerar'}); lerLink(g.dataset.gerar); return; }
  const c = ev.target.closest('[data-copiar]');
  if (c && links[c.dataset.copiar]) {
    try { await navigator.clipboard.writeText(links[c.dataset.copiar].local); mostrarUltima('Endereço copiado', true); }
    catch (e) { mostrarUltima('Selecione o endereço e copie com Ctrl+C', false); }
  }
});
function ctxCelulares(p) {
  let h = '<div class="grupo-checa">' + linhaDeLink('pregador', 'Celular do pregador', !!(p.palavra && p.palavra.link)) +
    linhaDeLink('musico', 'Celular do músico', !!(p.musico && p.musico.link)) + '</div>';
  const rm = (D.operador || {}).remoto || {};
  const ate = rm.ate ? new Date(rm.ate * 1000).toLocaleTimeString('pt-BR', {timeStyle: 'short'}) : null;
  h += '<div class="titulo-area" style="margin:14px 0 6px">Controle pela web</div><div class="grupo-checa">' +
    checa(rm.aceita ? (ate ? 'ok' : 'atencao') : 'neutro', rm.aceita ? (ate ? 'Ligado até ' + ate : 'Ligado sem prazo') : 'Desligado: a web só acompanha',
      rm.aceita ? 'Quem tem a senha da web pode pedir ações do painel; este PC executa e registra.' : 'Ligue só quando alguém de fora precisar ajudar.',
      (rm.aceita ? botao('Desligar', {tipo: 'remoto', ligar: false}, 'peq') : '') + botao(rm.aceita ? 'Mais 3 h' : 'Ligar por 3 h', {tipo: 'remoto', ligar: true, horas: 3}, 'peq' + (rm.aceita ? '' : ' forte'))) + '</div>';
  const yt = (p.transmissao && p.transmissao.youtube) || null, live = p.live || {};
  h += '<div class="titulo-area" style="margin:14px 0 6px">Live no YouTube</div>';
  if (!live.pode) return h + '<p class="nota">Nenhum canal autorizado neste PC (tela YouTube).</p>';
  h += '<div class="grupo-checa">' + checa(yt ? 'ok' : 'neutro', yt ? (yt.titulo || 'Transmissão de hoje') : 'Sem transmissão preparada',
    yt ? ((yt.publica ? 'pública' : 'só com o link') + (yt.link ? ' · ' + yt.link : '') + (yt.lido_em ? ' · lido às ' + yt.lido_em : '')) : 'Configure para preparar com o título e a imagem padrão.',
    botao(yt ? 'Atualizar título' : 'Configurar live', {tipo: 'live', titulo: live.titulo || ''}, 'peq forte') +
    (yt ? botao(yt.publica ? 'Só com o link' : 'Tornar pública', {tipo: 'visibilidade', valor: yt.publica ? 'unlisted' : 'public'}, 'peq') : '')) + '</div>' +
    '<p class="nota" style="margin-top:6px">Título sugerido: ' + esc(live.titulo || '') + '. Monetização: confira no YouTube Studio (a Ponte não mexe).</p>';
  return h;
}

function ctxOfertorio(p) {
  const al = p.telao && p.telao.alerta;
  const mostrando = al && al.mostrando;
  return '<div class="grupo-checa">' + checa(mostrando ? 'ok' : 'neutro', 'Pix no telão',
    mostrando ? 'aparecendo para o público' : (al && !al.tem_texto ? 'o alerta do Holyrics está vazio' : 'escondido'),
    botao(mostrando ? 'Tirar Pix' : 'Mostrar Pix', {tipo: 'pix', ligar: !mostrando}, mostrando ? 'peq' : 'peq forte', !p.telao ? ' disabled' : '')) + '</div>';
}

function ctxAvisos(p) {
  const recados = p.recados || [];
  let h = '<p class="nota" style="margin-bottom:8px">Mídia dos avisos: abra pelo Holyrics ou pela busca. Recados aparecem só no retorno do palco.</p>';
  if (recados.length) {
    h += '<div class="linha-botoes">' + recados.map(r => botao(esc(r.nome), {tipo: 'recado', id: r.id}, 'peq')).join('') +
      (p.tem_recado_limpar ? botao('Limpar recado', {tipo: 'recado', id: 'recado_limpar'}, 'peq') : '') + '</div>';
  }
  return h;
}

function ctxEncerrar(p, o) {
  const t = p.transmissao;
  let h = '<div class="grupo-checa">';
  h += checa(t && t.no_ar ? 'atencao' : 'ok', 'Transmissão', t && t.no_ar ? 'no ar' : 'parada');
  h += checa(t && t.gravando ? 'atencao' : 'ok', 'Gravação', t && t.gravando ? 'gravando' : 'parada — confira o arquivo no notebook');
  h += '</div>';
  if (o.culto.estado === 'pos' || o.culto.estado === 'finalizado') {
    const e = o.encerramento || {passos: []};
    h += '<div class="cab" style="margin-top:14px"><span class="titulo-area">Depois do culto · ' + esc(e.resumo || '') + '</span></div><div class="grupo-checa">' +
      e.passos.map(ps => {
        let bts = '';
        if (ps.tipo === 'acao') bts += botao(esc(ps.rotulo || 'Fazer'), {tipo: 'encerramento_passo', id: ps.id, fazer: true}, 'peq' + (ps.estado === 'ok' ? '' : ' forte'));
        if (ps.tipo !== 'confere' && ps.estado !== 'ok') bts += botao('Feito', {tipo: 'encerramento_passo', id: ps.id}, 'peq');
        if (ps.tipo === 'confere' && ps.estado !== 'ok') bts += botao('Conferi à mão', {tipo: 'encerramento_passo', id: ps.id}, 'peq');
        const est = ps.estado === 'ok' ? 'ok' : (ps.estado === 'falha' ? 'falha' : (ps.critico ? 'atencao' : 'neutro'));
        return checa(est, ps.titulo + (ps.critico ? ' ·' : ''), ps.detalhe || ps.como || '', bts);
      }).join('') + '</div>';
    h += '<div class="linha-botoes" style="margin-top:8px">' + botao('Tocar/pausar música', {tipo: 'musica_ambiente'}, 'peq') +
      botao('Cancelar desligamento', {tipo: 'cancelar_desligamento'}, 'peq') + '</div>';
    h += '<div class="chamada"><div class="nota">' + (e.critico_pendente ? 'Há passo importante pendente (gravação ou luz).' : 'Encerramento conferido.') + '</div>' +
      (o.culto.estado === 'pos' ? botao('Finalizar', {tipo: 'estado', estado: 'finalizado'}, 'peq' + (e.critico_pendente ? '' : ' forte')) : '') +
      botao('Novo culto', {tipo: 'estado', estado: 'preparacao'}, 'peq') + '</div>';
  } else {
    h += '<div class="chamada"><div><div style="font-weight:700">Encerrar culto</div><div class="nota">Para a transmissão e a gravação. Luz, telão e som continuam.</div></div>' +
      botao('Encerrar culto', {tipo: 'encerrar_culto'}, 'perigo grande', t ? '' : ' disabled') + '</div>';
  }
  return h;
}

// -- transmissao ---------------------------------------------------------------

function marcarModo() {
  $('modo-ar').setAttribute('aria-checked', modoCamera === 'ar');
  $('modo-previa').setAttribute('aria-checked', modoCamera === 'previa');
}
document.querySelectorAll('.alternar button').forEach(b => b.addEventListener('click', () => {
  modoCamera = b.dataset.modo; guardar('modo', modoCamera); marcarModo(); if (D) desenhar();
}));
marcarModo();

let txAntes = '';
function desenharTransmissao(p, o) {
  const t = p.transmissao;
  const cenas = o.cenas_obs || [];
  let cenasH = !t ? '<p class="nota">O OBS não responde. Trocar câmera e gravar ficam travados até ele voltar.</p>' :
    cenas.map(c => '<button type="button" class="cena' + (c.no_ar ? ' no-ar' : '') + (c.previa ? ' previa' : '') + '" data-a="' +
      acao({tipo: 'obs_cena', cena: c.id, destino: modoCamera}) + '"' + (c.no_ar && modoCamera === 'ar' ? ' disabled' : '') + '>' +
      '<span class="tag">' + (c.no_ar ? 'NO AR' : (c.previa ? 'PRÉVIA' : '&nbsp;')) + '</span>' +
      '<span>' + esc(c.nome || c.id) + '</span>' + (c.audio ? '<span class="aud">♪ ' + esc(c.audio) + '</span>' : '') + '</button>').join('');
  if (t && modoCamera === 'previa' && !o.modo_estudio) cenasH += '<p class="nota" style="grid-column:1/-1">O Modo Estúdio do OBS está desligado: a prévia não funciona.</p>';
  const previa = cenas.find(c => c.previa);
  const cortarH = modoCamera === 'previa' && t ?
    botao(previa ? 'Pôr no ar: ' + esc(previa.nome) : 'Escolha uma cena para a prévia', {tipo: 'obs_cortar'}, 'ar grande', previa ? '' : ' disabled') : '';
  let saidas = '';
  if (t) {
    const n = t.numeros || {}, rec = t.recepcao || {}, canal = o.canal;
    saidas += '<div class="saida' + (t.gravando ? ' ativa-rec' : '') + '"><div class="topo-s"><span class="rot">Gravação</span><span class="val">' +
      (t.gravando ? '● ' + relogio(n.gravacao_ms) : 'parada') + '</span></div>' +
      '<div class="sub">' + (n.disco_gb != null ? n.disco_gb + ' GB livres' + (n.disco_cor && n.disco_cor !== 'normal' ? ' — pouco espaço' : '') : '') + '</div>' +
      botao(t.gravando ? 'Parar gravação' : 'Gravar', {tipo: 'gravar', ligar: !t.gravando}, t.gravando ? '' : 'forte') + '</div>';
    const qual = (n.qualidade || {}).palavra;
    let sub = t.no_ar ? (rec.texto || 'enviando') + (qual ? ' · envio ' + qual.toLowerCase() : '') : '';
    if (!t.no_ar && canal) sub = canal.estado === 'certo' ? 'chave do canal da igreja ✓' : (canal.estado === 'outro' ? '✕ chave de outro canal' : 'canal não conferido');
    if (!t.no_ar && !canal) sub = 'canal não conferido';
    saidas += '<div class="saida' + (t.no_ar ? ' ativa-ar' : '') + '"><div class="topo-s"><span class="rot">YouTube</span><span class="val">' +
      (t.no_ar ? relogio(t.tempo_ms) : 'fora do ar') + '</span></div><div class="sub">' + esc(sub) + '</div>' +
      botao(t.no_ar ? 'Parar transmissão' : 'Transmitir', {tipo: 'transmitir', ligar: !t.no_ar}, t.no_ar ? '' : 'ar') + '</div>';
  }
  const auds = (t && t.audios) || [];
  const audH = auds.map(a => '<div class="aud-linha"><span>' + esc(a.nome) + '</span><div class="barra-aud ' +
    (a.cor === 'vermelho' ? 'estourando' : a.cor === 'amarelo' || a.cor === 'ambar' ? 'alto' : '') + '"><span style="width:' +
    Math.max(0, Math.min(100, a.nivel || 0)) + '%"></span></div><span>' + esc(a.estado) + '</span></div>').join('');
  const html = cenasH + '|' + cortarH + '|' + saidas + '|' + audH;
  if (html === txAntes) return;
  txAntes = html;
  $('cenas').innerHTML = cenasH;
  $('cortar').innerHTML = cortarH;
  $('cortar').hidden = !cortarH;
  $('saidas').innerHTML = saidas;
  $('audios').innerHTML = audH;
}

// A imagem do OBS: so na rede da igreja e so a pedido (um fluxo MJPEG).
let fluxoDesde = 0;
function cuidarDaImagem() {
  const img = $('imagem-obs'), bt = $('bt-imagem');
  const p = D && D.painel;
  const disponivel = p && p.transmissao && p.imagem && p.imagem.disponivel;
  const ativa = disponivel && p.imagem.ativa && !document.hidden;
  bt.hidden = !disponivel || (p.imagem.ativa && !img.hidden);
  bt.textContent = disponivel ? 'Ver imagem' : 'Imagem indisponível';
  if (!ativa) {
    if (fluxoDesde) { img.removeAttribute('src'); img.hidden = true; fluxoDesde = 0; }
    return;
  }
  if (fluxoDesde && Date.now() - fluxoDesde < 280000) return;
  fluxoDesde = Date.now();
  img.src = '/api/painel/video?t=' + fluxoDesde;
}
$('imagem-obs').addEventListener('load', () => { $('imagem-obs').hidden = false; });
$('imagem-obs').addEventListener('error', () => { $('imagem-obs').hidden = true; fluxoDesde = Date.now() - 277000; });
$('bt-imagem').addEventListener('click', () => agir({tipo: 'imagem', mostrar: true}));
$('imagem-obs').addEventListener('dblclick', () => agir({tipo: 'imagem', mostrar: false}));
setInterval(cuidarDaImagem, 1000);
document.addEventListener('visibilitychange', cuidarDaImagem);

// -- luz -----------------------------------------------------------------------

let luzAntes = '';
function desenharLuz(p, o) {
  const l = p.luz;
  let h;
  if (!l) h = '<p class="nota">A luz está desligada neste PC (luzes.driver: nenhum).</p>';
  else {
    h = (l.cenas || []).map(c => {
      const cores = (c.cores && c.cores.length ? c.cores : ['#333']).slice(0, 6);
      return '<button type="button" class="luz' + (l.cena === c.id ? ' atual' : '') + '" data-a="' + acao({tipo: 'luz_cena', cena: c.id}) + '">' +
        '<span class="amostra">' + cores.map(cor => '<span style="background:' + esc(typeof cor === 'string' ? cor : (cor.cor || '#333')) + '"></span>').join('') +
        '</span><span class="rot">' + esc(c.nome) + '</span></button>';
    }).join('') + '<button type="button" class="luz apagar' + (l.cena === 'apagar' ? ' atual' : '') + '" data-a="' + acao({tipo: 'luz_apagar'}) + '">' +
      '<span class="amostra"></span><span class="rot">Apagar tudo</span></button>';
  }
  h += htmlAjustesDeLuz(p, o);
  if (h !== luzAntes) { luzAntes = h; $('luzes').innerHTML = h; }
  const aj = o.luz_ajustes || {};
  const cenaId = aj.ajustado ? aj.cena : l && l.cena;
  $('luz-nota').textContent = l ? (cenaId ? 'cena: ' + ((l.cenas || []).find(c => c.id === cenaId) || {nome: cenaId}).nome + (aj.ajustado ? ' (ajustada)' : '') : 'cena desconhecida') +
    ' · enviado, sem confirmação física' : '';
}

// Ajustes rapidos (discretos: so abrem a pedido). Movem um grupo por cima da
// cena salva; os outros grupos ficam como estao. Salvar e outro botao.
let ajustesAbertos = false;
const CORES_RAPIDAS = [['vermelho', '#ff0000'], ['laranja', '#ff5a00'], ['ambar', '#ffa000'], ['amarelo', '#ffdc00'],
  ['verde', '#00ff28'], ['ciano', '#00dcff'], ['azul', '#0028ff'], ['roxo', '#8c00ff'], ['rosa', '#ff28a0'], ['branco', '#ffffff']];
function htmlAjustesDeLuz(p, o) {
  if (!p.luz) return '';
  const aj = o.luz_ajustes || {ajustes: {}}, modos = p.luz.modos || [];
  let h = '<div style="grid-column:1/-1;display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:4px">' +
    '<span class="nota">Movimento:</span>' + [{id: 'parado', nome: 'Parado'}].concat(modos).map(m => botao(esc(m.nome), {tipo: 'modo_luz', modo: m.id},
      'peq' + ((p.luz.modo || 'parado') === m.id ? ' forte' : ''))).join('') +
    '<span style="flex:1"></span><button type="button" class="bt peq" id="bt-ajustes">' + (ajustesAbertos ? 'Fechar ajustes' : 'Ajustes') + '</button></div>';
  if (aj.ajustado) h += '<div style="grid-column:1/-1" class="chamada"><span class="nota">Ajustado: difere da cena salva "' + esc(aj.cena) + '".</span><span>' +
    botao('Desfazer', {tipo: 'luz_desfazer'}, 'peq') + ' <button type="button" class="bt peq" id="bt-salvar-cena">Salvar como cena…</button></span></div>';
  if (!ajustesAbertos) return h;
  h += '<div style="grid-column:1/-1;display:flex;flex-direction:column;gap:8px;margin-top:6px">' + (o.luz_grupos || []).map(g => {
    const a = (aj.ajustes || {})[g.id] || {};
    let linha = '<div class="item" style="flex-wrap:wrap"><span class="nome" style="flex:0 0 90px">' + esc(g.nome) + '</span>' +
      '<input type="range" min="0" max="100" step="5" value="' + (a.intensidade != null ? a.intensidade : 100) + '" data-ajuste="' + esc(g.id) + '" data-campo="intensidade" title="Intensidade" style="flex:1">';
    if (g.cor) linha += '<span style="display:flex;gap:3px">' + CORES_RAPIDAS.map(([n, hex]) => '<button type="button" title="' + n + '" data-a="' +
      acao({tipo: 'luz_ajustar', grupo: g.id, cor: n}) + '" style="width:18px;height:18px;border-radius:4px;border:' + (a.cor === n ? '2px solid #fff' : '1px solid #333') + ';background:' + hex + '"></button>').join('') + '</span>';
    if (g.posicao) linha += '<label class="nota" style="display:flex;gap:4px;align-items:center;width:100%">Horizontal<input type="range" min="0" max="255" value="' + (a.pan != null ? a.pan : 128) +
      '" data-ajuste="' + esc(g.id) + '" data-campo="pan" style="flex:1">Vertical<input type="range" min="0" max="255" value="' + (a.tilt != null ? a.tilt : 128) + '" data-ajuste="' + esc(g.id) + '" data-campo="tilt" style="flex:1"></label>';
    return linha + '</div>';
  }).join('') + '<p class="nota">O estrobo não aparece aqui. <a href="/templo">Editor do templo →</a></p></div>';
  return h;
}
document.addEventListener('click', ev => {
  if (ev.target.id === 'bt-ajustes') { ajustesAbertos = !ajustesAbertos; luzAntes = ''; desenhar(); }
  if (ev.target.id === 'bt-salvar-cena') {
    const nome = prompt('Nome da cena (uma que já existe será sobrescrita, com confirmação):', '');
    if (nome && nome.trim()) agir({tipo: 'luz_salvar_cena', nome: nome.trim()});
  }
});
document.addEventListener('change', ev => {
  const el = ev.target.closest('[data-ajuste]');
  if (!el) return;
  const corpo = {tipo: 'luz_ajustar', grupo: el.dataset.ajuste};
  corpo[el.dataset.campo] = Number(el.value);
  agir(corpo);
});

// -- alertas -------------------------------------------------------------------

function desenharAlertas(p, o) {
  const itens = [];
  (p.sistemas || []).forEach(s => { if (s.estado === 'erro') itens.push(['falha', s.nome + ': ' + (s.rotulo || s.detalhe || 'com problema')]); });
  if (o.canal && o.canal.estado === 'outro') itens.push(['falha', 'A chave do OBS não é do canal da igreja']);
  const rec = p.transmissao && p.transmissao.recepcao;
  if (rec && ['nao_recebe', 'outra_chave', 'nao_iniciada', 'sem_transmissao'].includes(rec.caso)) itens.push(['falha', rec.texto]);
  const html = itens.map(([c, t]) => '<span class="alerta ' + c + '">' + esc(t) + '</span>').join('');
  if ($('alertas').innerHTML !== html) $('alertas').innerHTML = html;
}

// -- estado do culto (menu) ----------------------------------------------------

$('estado-culto').addEventListener('click', ev => {
  const m = $('menu-estado');
  if (!m.hidden) { m.hidden = true; return; }
  const r = ev.currentTarget.getBoundingClientRect();
  m.style.left = r.left + 'px';
  m.style.top = (r.bottom + 6) + 'px';
  m.innerHTML = [
    ['preparacao', 'Preparação', 'antes do culto'],
    ['culto', 'Culto em andamento', 'bloqueia atualização da Ponte'],
    ['pos', 'Pós-culto', 'depois de encerrar'],
    ['finalizado', 'Finalizado', 'tudo desligado e conferido'],
  ].map(([id, nome, sub]) => '<button type="button" data-a="' + acao({tipo: 'estado', estado: id}) + '">' + nome + '<small>' + sub + ' · não aciona equipamento</small></button>').join('');
  m.hidden = false;
});
document.addEventListener('click', ev => {
  if (!ev.target.closest('#menu-estado') && !ev.target.closest('#estado-culto')) $('menu-estado').hidden = true;
  else if (ev.target.closest('#menu-estado [data-a]')) $('menu-estado').hidden = true;
});

// -- acoes do momento (o pedido explicito) -------------------------------------

$('bt-acoes').addEventListener('click', async () => {
  if (!D) return;
  const prog = D.operador.programacao;
  let m;
  if (prog && prog.itens.length && prog.atual != null) {
    const it = prog.itens[prog.atual];
    m = it.cue ? {id: it.cue, nome: it.nome, acoes: it.acoes} : null;
  } else {
    const atual = D.painel.ordem && D.painel.ordem.atual;
    m = D.operador.momentos.find(x => x.indice === atual);
  }
  if (!m) return;
  $('acoes-titulo').textContent = 'Ações de ' + m.nome;
  $('lista-acoes').innerHTML = m.acoes.length ? m.acoes.map(a => '<li><label><input type="checkbox" value="' + a.indice + '"' +
    (a.critico ? '' : ' checked') + '> ' + esc(a.texto) + (a.critico ? '<span class="crit">TIRA DO AR / APAGA</span>' : '') + '</label></li>').join('')
    : '<li class="nota">Este momento não tem ações configuradas.</li>';
  $('acoes-sim').disabled = !m.acoes.length;
  const dlg = $('dlg-acoes');
  dlg.returnValue = '';
  dlg.onclose = () => {
    if (dlg.returnValue !== 'sim') return;
    const passos = [...dlg.querySelectorAll('input:checked')].map(i => Number(i.value));
    if (!passos.length) { mostrarUltima('Nenhuma ação escolhida', false); return; }
    agir({tipo: 'momento_aplicar', momento: m.id, passos});
  };
  dlg.showModal();
});

// -- busca ---------------------------------------------------------------------
//
// Digitar so busca. Enter ou clicar escolhe e PROJETA o item selecionado;
// setas mudam a selecao. Esc limpa.

let resultados = [], selecao = 0, buscaSeq = 0, buscaTimer = null;

$('busca').addEventListener('input', () => {
  clearTimeout(buscaTimer);
  buscaTimer = setTimeout(buscar, 180);
});
$('busca').addEventListener('keydown', ev => {
  if (ev.key === 'ArrowDown') { selecao = Math.min(resultados.length - 1, selecao + 1); desenharResultados(); ev.preventDefault(); }
  else if (ev.key === 'ArrowUp') { selecao = Math.max(0, selecao - 1); desenharResultados(); ev.preventDefault(); }
  else if (ev.key === 'Enter') { ev.preventDefault(); if (resultados[selecao]) projetar(resultados[selecao]); }
  else if (ev.key === 'Escape') { limparBusca(); }
});
document.addEventListener('keydown', ev => {
  if (ev.key === '/' && document.activeElement !== $('busca') && !ev.target.closest('input,textarea')) {
    ev.preventDefault(); $('busca').focus(); $('busca').select();
  }
});
document.addEventListener('click', ev => { if (!ev.target.closest('.busca')) $('resultados').hidden = true; });
$('busca').addEventListener('focus', () => { if (resultados.length || $('busca').value.trim().length >= 2) $('resultados').hidden = false; });

function limparBusca() { $('busca').value = ''; resultados = []; $('resultados').hidden = true; }

async function buscar() {
  const q = $('busca').value.trim();
  const seq = ++buscaSeq;
  if (q.length < 2) { resultados = []; $('resultados').hidden = true; return; }
  try {
    const r = await (await fetch('/api/operador/busca?q=' + encodeURIComponent(q), {cache: 'no-store'})).json();
    if (seq !== buscaSeq) return;
    resultados = [];
    if (r.versiculo) resultados.push({tipo: 'versiculo', ref: r.versiculo});
    (r.musicas || []).forEach(m => resultados.push({tipo: 'musica', m}));
    selecao = 0;
    desenharResultados(r.aviso);
  } catch (e) { /* a proxima tecla tenta de novo */ }
}

function desenharResultados(aviso) {
  const el = $('resultados');
  if (!resultados.length) {
    el.innerHTML = '<div class="res-vazio">Nada encontrado.' + (aviso ? ' ' + esc(aviso) : '') + '</div>';
    el.hidden = false; return;
  }
  el.innerHTML = resultados.map((r, n) => {
    const sel = n === selecao ? ' sel' : '';
    if (r.tipo === 'versiculo') return '<div class="res' + sel + '" data-n="' + n + '"><span class="tipo">Versículo</span><span class="nome">' +
      esc(r.ref.texto) + '</span><button type="button" class="bt peq forte" data-proj="' + n + '">Projetar</button></div>';
    return '<div class="res' + sel + '" data-n="' + n + '"><span class="tipo">Música</span><span class="nome">' + esc(r.m.titulo) +
      (r.m.artista ? '<small>' + esc(r.m.artista) + '</small>' : '') + '</span>' + (r.m.do_dia ? '<span class="selo">do dia</span>' : '') +
      (r.m.holyrics_id ? '<button type="button" class="bt peq forte" data-proj="' + n + '">Projetar</button>' : '<span class="nota">sem letra</span>') + '</div>';
  }).join('') + (aviso ? '<div class="res-vazio">' + esc(aviso) + '</div>' : '');
  el.hidden = false;
}
$('resultados').addEventListener('click', ev => {
  const b = ev.target.closest('[data-proj]');
  if (b) { projetar(resultados[Number(b.dataset.proj)], b); return; }
  const linha = ev.target.closest('[data-n]');
  if (linha) { selecao = Number(linha.dataset.n); desenharResultados(); $('busca').focus(); }
});

async function projetar(r, botao) {
  if (!r) return;
  let corpo;
  if (r.tipo === 'versiculo') corpo = {tipo: 'versiculo', referencia: r.ref.referencia};
  else if (r.m.do_dia) corpo = {tipo: 'musica', do_dia: r.m.id};
  else if (r.m.holyrics_id) corpo = {tipo: 'musica', holyrics_id: r.m.holyrics_id, titulo: r.m.titulo};
  else return;
  const res = await agir(corpo, botao);
  if (res && res.ok !== false && !res.erro) limparBusca();
}
