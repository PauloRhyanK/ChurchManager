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
let planoAberto = location.hash === '#plano';   // tela do Plano do dia no centro
let momentoDoPlano;   // o momento marcado da ultima vez que o Plano olhou (undefined = ainda nao olhou)
let contextoAntes = null;
let modoCamera = lembrar('modo', 'previa');
let ocupados = new Set();

const ABAS = [
  // 06/12/2026: de 8 abas para 4. "Hoje" junta Louvor, Palavra e a lista do
  // culto numa lista so; "Preparação" vira "Encerrar" no pos-culto; "Mais"
  // junta Ofertório e Celulares e live. 13/12/2026: "Plano" (Plano do dia).
  ['plano', 'Plano'], ['hoje', 'Hoje'], ['midia', 'Mídia'], ['preparacao', 'Preparação'], ['avisos', 'Avisos'], ['mais', 'Mais'],
];
const ABA_DO_TIPO = {geral: 'avisos', louvor: 'hoje', palavra: 'hoje', lista: 'hoje',
  ofertorio: 'mais', celulares: 'mais', encerramento: 'preparacao'};
// Depois do culto (ou no momento de encerrar) a aba Preparação mostra o encerramento.
const emEncerramento = o => ['pos', 'finalizado'].includes((o.culto || {}).estado) || o.contexto === 'encerramento';

// -- falar com a Ponte ----------------------------------------------------------

const CONFIRMACOES = {
  gravar: {titulo: 'Parar a gravação?', texto: 'A gravação é a cópia do culto. Pare só se o culto já acabou.', sim: 'Parar gravação'},
  transmitir_on: {titulo: 'Iniciar a transmissão?', texto: 'O OBS começa a enviar para o YouTube.', sim: 'Transmitir'},
  transmitir_off: {titulo: 'Parar a transmissão?', texto: 'Quem assiste pelo YouTube deixa de ver.\nA gravação continua.', sim: 'Parar transmissão'},
  estado: {titulo: 'Reabrir o culto?', texto: 'O culto volta para "em andamento". A transmissão e a gravação não religam sozinhas.', sim: 'Reabrir'},
  encerrar_culto: {titulo: 'Encerrar o culto?', texto: 'Para a transmissão e a gravação.\nA luz, o telão e o som continuam como estão.', sim: 'Encerrar culto'},
  visibilidade: {titulo: 'Abrir a transmissão para o público?', texto: 'Qualquer pessoa vai poder achar a live no canal.', sim: 'Tornar pública'},
  luz_apagar: {titulo: 'Apagar a luz do altar?', texto: 'O palco fica escuro, inclusive a luz da frente. As luzes do templo não mudam.', sim: 'Apagar'},
  consertar: {titulo: 'Consertar agora?', texto: 'A transmissão ou a gravação está no ar: câmeras e áudio piscam por 1 a 3 segundos.', sim: 'Consertar'},
  obs_reativar: {titulo: 'Reativar câmeras e áudio agora?', texto: 'A transmissão ou a gravação está no ar: a imagem e o som piscam por 1 a 3 segundos.', sim: 'Reativar'},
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
    if (corpo.tipo === 'momento' && (r.json.momento || corpo.momento)) depoisDoMomento(r.json.momento || corpo.momento, r.json, r.servidor);
    if (corpo.tipo === 'momento_desfazer') esconderDesfazer();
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
  const d = Date.parse(r.headers.get('Date') || '');
  return {status: r.status, json, servidor: isNaN(d) ? null : d};
}

// -- momento que executa: Desfazer, pergunta e painel (13/12/2026) ------------------
// O servidor e o navegador podem ter relogios diferentes: a contagem sai de
// desfazer_ate menos a hora do SERVIDOR (cabecalho Date da resposta). Sem ela,
// vale o que sobrou no recibo (8 s) e a contagem corre aqui. Nunca passa de 8 s.
const JANELA_DESFAZER_S = 8;
let desfazerAtual = null;     // {momento, chave, fim (ms locais)}
let desfazerTimer = null;
const perguntadas = new Set(); // "momento|pergunta" ja mostradas nesta pagina (o "Não" nao repete a cada consulta)

function segundosRestantes(desfazerAte, servidorMs) {
  const rest = servidorMs != null ? desfazerAte - servidorMs / 1000 : JANELA_DESFAZER_S;
  return Math.max(0, Math.min(JANELA_DESFAZER_S, rest));
}

function mostrarDesfazer(momento, desfazerAte, servidorMs) {
  const chave = momento + '|' + desfazerAte;
  if (desfazerAtual && desfazerAtual.chave === chave) return;   // ja contando: nao reinicia
  const rest = segundosRestantes(desfazerAte, servidorMs);
  if (rest <= 0) { esconderDesfazer(); return; }
  desfazerAtual = {momento, chave, inicio: Date.now(), fim: Date.now() + rest * 1000};
  const el = $('desfazer');
  el.innerHTML = '<button type="button" class="bt peq" id="bt-desfazer" data-dica="Desfazer o momento (volta o que ele mudou)" title="Desfazer o momento (volta o que ele mudou)" aria-label="Desfazer">' +
    IC.desfazer + '<span class="rot">Desfazer</span> <b id="desfazer-seg"></b></button>';
  el.hidden = false;
  tique();
  clearInterval(desfazerTimer);
  desfazerTimer = setInterval(tique, 250);
}
function tique() {
  if (!desfazerAtual) return;
  const s = Math.ceil((desfazerAtual.fim - Date.now()) / 1000);
  if (s <= 0) { esconderDesfazer(); return; }
  $('desfazer-seg').textContent = s;
}
function esconderDesfazer() {
  clearInterval(desfazerTimer);
  desfazerAtual = null;
  const el = $('desfazer');
  el.hidden = true; el.innerHTML = '';
}
$('desfazer').addEventListener('click', ev => {
  if (!ev.target.closest('#bt-desfazer') || !desfazerAtual) return;
  agir({tipo: 'momento_desfazer', momento: desfazerAtual.momento}, ev.target.closest('#bt-desfazer'));
});

let perguntaAberta = null;     // {momento, pergunta, inicio, fim: promessa do dialogo} ate o dialogo resolver
const pendenteIgual = (momento, pergunta) => { const p = D && D.operador.pendente; return !!p && p.momento === momento && p.pergunta === pergunta; };
async function fazerPerguntaDoMomento(momento, pergunta) {
  const chave = momento + '|' + pergunta;
  if (perguntadas.has(chave) || document.querySelector('dialog[open]')) return;
  perguntadas.add(chave);
  // Um dialogo fechado por close() so resolve no evento seguinte: espera o antigo
  // terminar antes de abrir o novo (senao o close velho resolveria o novo como "nao").
  if (perguntaAberta) {
    await perguntaAberta.fim;
    if (!pendenteIgual(momento, pergunta) || document.querySelector('dialog[open]')) { perguntadas.delete(chave); return; }
  }
  const minha = {momento, pergunta, inicio: Date.now(), fim: null};
  perguntaAberta = minha;
  minha.fim = perguntar({titulo: pergunta, texto: '', sim: 'Sim'});
  const sim = await minha.fim;
  if (perguntaAberta === minha) perguntaAberta = null;
  if (!sim) return;
  await consultar();    // o retrato de agora: o momento pode ter mudado enquanto o dialogo estava aberto
  if (pendenteIgual(momento, pergunta)) await agir({tipo: 'momento_criticos', momento, confirmado: true});
  else mostrarUltima('O momento mudou: toque nele de novo', false);
}

// "plano" abre a tela do Plano do dia (ctxPlano). Estado proprio: abaFixada
// solta quando o momento muda, e o Plano tem que ficar aberto depois do toque.
function abrirPlano() { planoAberto = true; buscarPlano(); }
function abrirPaineis(paineis) {
  (paineis || []).forEach(p => {
    if (p === 'movimento') gaveta = 'luz';
    else if (p === 'palavra') abaFixada = 'hoje';
    else if (p === 'plano') abrirPlano();
  });
  if (paineis && paineis.length && D) desenhar();
}

function depoisDoMomento(momento, json, servidorMs) {
  for (const k of [...perguntadas]) if (k.startsWith(momento + '|')) perguntadas.delete(k);   // tocar de novo pergunta de novo
  abrirPaineis(json.paineis);
  if (json.desfazer_ate != null) mostrarDesfazer(momento, json.desfazer_ate, servidorMs);
  if (json.pergunta) fazerPerguntaDoMomento(momento, json.pergunta);
}
// Ao recarregar a pagina (ou abrir em outro aparelho) o retrato traz o que ainda vale.
function reconciliarPendente(o, servidorMs) {
  const p = o.pendente;
  const valendo = p && p.desfazer_ate != null;
  // Uma consulta que saiu ANTES do toque pode chegar depois dele: so some se o toque ja tem mais de 2 s.
  if (desfazerAtual && (!valendo ? Date.now() - desfazerAtual.inicio > 2000 : desfazerAtual.momento !== p.momento)) esconderDesfazer();
  if (valendo) mostrarDesfazer(p.momento, p.desfazer_ate, servidorMs);
  // A pergunta so vale enquanto o retrato a traz: sem ela (ou outra), o dialogo fecha e a chave sai.
  const chaveAtual = p && p.pergunta ? p.momento + '|' + p.pergunta : null;
  for (const k of [...perguntadas]) if (k !== chaveAtual) perguntadas.delete(k);
  if (perguntaAberta && perguntaAberta.momento + '|' + perguntaAberta.pergunta !== chaveAtual && Date.now() - perguntaAberta.inicio > 2000) {
    const dlg = $('dlg-confirmar');
    if (dlg.open) dlg.close('mudou');
  }
  if (p && p.pergunta) fazerPerguntaDoMomento(p.momento, p.pergunta);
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
  // Tocar de novo no momento que ja esta marcado abre as acoes em lote (06/12/2026).
  if (alvo.classList.contains('etapa') && alvo.getAttribute('aria-current') === 'step') {
    if (!$('bt-acoes').disabled) $('bt-acoes').click();
    else mostrarUltima('Este momento não tem ações configuradas', false);
    return;
  }
  agir(JSON.parse(alvo.dataset.a), alvo);
});
const acao = obj => esc(JSON.stringify(obj));
// Icones das listas (06/12/2026): lapis = editar, play = projetar, volta = do inicio.
const IC = {
  desfazer: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>',
  lapis: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
  inicio: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.3-5.6"/><path d="M4 4v4h4"/></svg>',
  novo: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M17 15v6M14 18h6"/></svg>',
  // Olho = previa: so olhar, o telao nao muda (12/12/2026).
  olho: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  pasta: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/></svg>',
  imagem: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 17l-5-5-9 8"/></svg>',
  video: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="13" height="14" rx="2"/><path d="M16 10l5-3v10l-5-3z"/></svg>',
};
const ic = nome => ' title="' + nome + '" aria-label="' + nome + '"';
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
    reconciliarPendente(D.operador, Date.parse(r.headers.get('Date') || '') || null);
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
  modoFoco = emFoco(p, o);
  $('faixa-sim').hidden = !p.simulacao;
  $('bt-celular').hidden = o.autor !== 'PC da projeção';     // so o PC da projecao gera o QR
  desenharAutomatico(o);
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
  desenharAtualizacao(p);
  desenharFoco(p, o);
}

// -- modo foco (06/12/2026) -------------------------------------------------------
// Uma pessoa so cuida de projecao, transmissao e luz. No foco a projecao ocupa a
// tela; transmissao e luz viram uma linha cada (tocar abre por cima) e o roteiro
// de hoje fica na coluna da direita. Liga sozinho no Louvor/Pregacao, com o culto
// em andamento ou com a live no ar; desliga no encerramento. O botao do topo
// troca na mao, e a escolha vale ate o automatico mudar de ideia.
let focoMao = null;          // {valor, auto}: escolha manual e o automatico daquela hora
let gaveta = null;           // 'tx' | 'luz' | 'som' | null: o que esta aberto por cima no foco
let resumosAntes = '';
// O foco tem dois jeitos (06/12/2026): 'projecao' (Louvor, Pregacao, culto,
// live) e 'preparacao' (pre-culto: o checklist em evidencia, a transmissao
// aberta para conferir as cameras e a luz numa linha).
let modoFoco = null;         // 'projecao' | 'preparacao' | null, calculado no comeco de desenhar()
// Ligado por padrao (06/12/2026, pedido do usuario): so sai com "Ver tudo".
// Encerramento e pos-culto usam o foco da preparacao (o checklist de encerrar).
function focoAutomatico(p, o) {
  if (emEncerramento(o)) return 'preparacao';
  const t = p.transmissao;
  if (o.culto.estado === 'culto' || !!(t && t.no_ar) || ['louvor', 'palavra', 'lista'].includes(o.contexto)) return 'projecao';
  if (o.culto.estado === 'preparacao') return 'preparacao';
  return 'projecao';
}
function emFoco(p, o) {
  const auto = focoAutomatico(p, o);
  if (focoMao && focoMao.auto !== auto) focoMao = null;
  if (!focoMao) return auto;
  return focoMao.valor ? (auto || 'projecao') : null;
}
function problemasTx(p, o) {
  const t = p.transmissao;
  if (!t) return ['falha', 'O OBS não responde'];
  const rec = t.recepcao || {};
  if (o.canal && o.canal.estado === 'outro') return ['falha', 'A chave não é do canal da igreja'];
  if (t.no_ar && ['nao_recebe', 'outra_chave', 'nao_iniciada', 'sem_transmissao'].includes(rec.caso)) return ['falha', rec.texto || 'o YouTube não recebe'];
  if (o.culto.estado === 'culto' && !t.gravando) return ['atencao', 'Sem gravação'];
  return null;
}
function problemasLuz(p) {
  if (!p.luz) return null;
  const luz = (p.sistemas || []).find(x => x.nome === 'Luz');
  if (luz && luz.estado === 'erro') return ['falha', luz.detalhe || 'a luz não responde'];
  if (p.luz_mapa_antigo) return ['falha', 'Atualize o PC do som: as cores podem sair erradas'];
  if (p.luz_cadastro_falhou) return ['falha', 'O PC do som não aplicou o cadastro de luzes'];
  if (p.luz_sem_cadastro) return ['falha', 'Atualize o PC do som: ele ainda não conhece o cadastro'];
  if (somAtrasado(p)) return ['atencao', 'Atualize o PC do som'];
  return null;
}
function desenharFoco(p, o) {
  const foco = !!modoFoco, prep = modoFoco === 'preparacao';
  document.body.classList.toggle('foco', foco);
  document.body.classList.toggle('foco-prep', prep);
  const bf = $('bt-foco');
  bf.setAttribute('aria-pressed', String(foco));
  bf.title = foco ? 'Ver tudo: volta o painel completo' : 'Foco: o que importa agora em evidência e o resto resumido. Liga sozinho no pré-culto (checklist), no Louvor, na Pregação e com a live no ar.';
  $('rot-foco').textContent = foco ? 'Ver tudo' : 'Foco';
  // O contexto (abas + Hoje) muda de lugar: embaixo do telao, ou na coluna.
  // (no foco da preparacao o checklist fica embaixo do telao, em evidencia)
  const ctx = document.querySelector('.contexto'), alvo = foco && !prep ? $('area-ctx') : $('area-proj');
  if (ctx.parentNode !== alvo) alvo.appendChild(ctx);
  $('area-ctx').hidden = !foco || prep;
  $('resumos').hidden = !foco;
  if (!foco) gaveta = null;
  if (prep && gaveta === 'tx') gaveta = null;      // na preparacao a transmissao ja fica aberta
  document.querySelector('.area-tx').classList.toggle('gaveta', foco && gaveta === 'tx');
  document.querySelector('.area-luz').classList.toggle('gaveta', foco && gaveta === 'luz');
  document.querySelector('.area-som').classList.toggle('gaveta', foco && gaveta === 'som');
  document.body.classList.toggle('com-gaveta', foco && !!gaveta);
  desenharBarraCel(p, o);
  if (!foco) return;
  const t = p.transmissao, cenaAr = (o.cenas_obs || []).find(c => c.no_ar);
  const ptx = problemasTx(p, o), pl = problemasLuz(p);
  let tx = !t ? 'OBS sem resposta' : (t.no_ar ? '<b class="ar">● No ar</b> ' + relogio(t.tempo_ms) : 'Fora do ar') +
    (t && t.gravando ? ' · REC' : '');
  const txSub = ptx ? esc(ptx[1]) : (cenaAr ? 'Cena: ' + esc(cenaAr.nome || cenaAr.id) : '');
  const l = p.luz, aj = o.luz_ajustes || {};
  const cenaId = l && (aj.ajustado ? aj.cena : l.cena);
  const nomeCena = !l ? 'Desligada neste PC' : (cenaId ? ((l.cenas || []).find(c => c.id === cenaId) || {nome: cenaId === 'apagar' ? 'Apagada' : cenaId}).nome : 'sem cena');
  const mov = l && l.modo && l.modo !== 'parado' ? 'Movimento: ' + l.modo.split('+').map(id => ((l.modos || []).find(m => m.id === id) || {nome: id}).nome).join(' + ') : (l ? 'Parada' : '');
  const resumo = (id, rot, linha1, linha2, prob) => '<button type="button" class="resumo' + (prob ? ' ' + prob[0] : '') + (gaveta === id ? ' aberto' : '') +
    '" data-gaveta="' + id + '" aria-expanded="' + (gaveta === id) + '"><span class="rot-res">' + rot + '</span><span class="l1">' + linha1 + '</span>' +
    (linha2 ? '<span class="l2">' + linha2 + '</span>' : '') + '<span class="abrir-res" aria-hidden="true">›</span></button>';
  // Som (20/12/2026): no foco tambem vira uma linha que abre por cima; antes a
  // area inteira ficava aberta e cobria as abas de Hoje.
  const temSom = !!((somEstado.acoes || []).length || (somEstado.canais || []).length);
  const psom = temSom && !somEstado.disponivel ? ['atencao', 'Mesa fora: ' + (somEstado.motivo || 'sem resposta')] : null;
  const h = resumo('tx', 'Transmissão', tx, txSub, ptx) + resumo('luz', 'Luz' + (o.luz_fixa ? ' · fixa' : ''), esc(nomeCena), pl ? esc(pl[1]) : esc(mov), pl) +
    (temSom ? resumo('som', 'Som', esc(resumoSom()), psom ? esc(psom[1]) : '', psom) : '');
  if (h !== resumosAntes) { resumosAntes = h; $('resumos').innerHTML = h; }
}
// Barra do celular (20/12/2026): Live, Luz e Som com o que esta valendo. No foco
// abre a gaveta (que no celular vira uma folha de baixo); fora dele, rola ate a area.
function desenharBarraCel(p, o) {
  const t = p.transmissao, l = p.luz, aj = o.luz_ajustes || {};
  const cenaId = l && (aj.ajustado ? aj.cena : l.cena);
  const luz = !l ? 'desligada' : cenaId === 'apagar' ? 'Apagada' : cenaId ? ((l.cenas || []).find(c => c.id === cenaId) || {nome: cenaId}).nome : 'sem cena';
  const tx = !t ? 'sem OBS' : t.no_ar ? 'No ar' : 'Fora do ar';
  if ($('cel-tx').textContent !== tx) $('cel-tx').textContent = tx;
  if ($('cel-luz').textContent !== luz) $('cel-luz').textContent = luz;
  document.querySelector('[data-cel="tx"]').dataset.on = t && t.no_ar ? '1' : '0';
  document.querySelector('[data-cel="luz"]').dataset.on = l && cenaId && cenaId !== 'apagar' ? '1' : '0';
  document.querySelectorAll('[data-cel]').forEach(b => b.setAttribute('aria-expanded', String(gaveta === b.dataset.cel)));
}
function resumoSom() {
  const mics = (somEstado.canais || []).filter(c => c.tipo === 'canal');
  if (!somEstado.disponivel || !mics.length) return mics.length ? 'Microfones' : 'Ações da mesa';
  const on = mics.filter(c => c.ligado);
  return !on.length ? 'Nenhum microfone ligado' : on.length === 1 ? on[0].nome + ' ligado' : on.map(c => c.nome).join(', ') + ' ligados';
}
function textoSomCel() {
  if (!somEstado.disponivel) return somEstado.acoes && somEstado.acoes.length ? 'mesa fora' : '—';
  const mics = (somEstado.canais || []).filter(c => c.tipo === 'canal');
  const on = mics.filter(c => c.ligado);
  if (!mics.length) return 'ações';
  return on.length === 1 ? on[0].nome + ' ligado' : on.length + ' ligados';
}
document.addEventListener('click', ev => {
  const b = ev.target.closest('[data-cel]');
  if (!b) return;
  const alvo = b.dataset.cel;
  if (document.body.classList.contains('foco')) { gaveta = gaveta === alvo ? null : alvo; if (D) desenhar(); return; }
  const area = alvo === 'tx' ? document.querySelector('.area-tx') : alvo === 'luz' ? document.querySelector('.area-luz') : $('area-som');
  if (area) area.scrollIntoView({behavior: 'smooth', block: 'start'});
});
$('bt-foco').addEventListener('click', () => {
  if (!D) return;
  const atual = !!emFoco(D.painel, D.operador);
  focoMao = {valor: !atual, auto: focoAutomatico(D.painel, D.operador)};
  desenhar();
});
document.addEventListener('click', ev => {
  const r = ev.target.closest('[data-gaveta]');
  if (r) { gaveta = gaveta === r.dataset.gaveta ? null : r.dataset.gaveta; if (D) desenhar(); return; }
  if (ev.target.closest('[data-fechar-gaveta]')) { gaveta = null; if (D) desenhar(); return; }
  // Tocar na projecao fecha a gaveta (volta a ser resumo).
  if (gaveta && ev.target.closest('#area-proj')) { gaveta = null; if (D) desenhar(); }
});
document.addEventListener('keydown', ev => {
  // Com a gaveta aberta o Esc so fecha ela: sem o preventDefault o mesmo Esc tirava
  // o telao (o atalho do Holyrics, mais abaixo).
  if (ev.key === 'Escape' && gaveta && !document.querySelector('dialog[open]')) { ev.preventDefault(); gaveta = null; if (D) desenhar(); }
});

// Atualizacao da Ponte: o painel novo tambem avisa (antes so o painel antigo
// tinha o botao). O servidor recusa com culto, gravacao ou transmissao no ar.
let atualizarAntes = '';
// A Ponte voltou com OUTRA versao (depois de "Atualizar agora"): recarrega a
// pagina sozinha. Sem isto a tela ficava com o codigo velho e o "Atualizando a
// Ponte…" parado (06/12/2026).
let versaoDaPagina = null;
function desenharAtualizacao(p) {
  const at = p.atualizacao || {}, el = $('faixa-atualizar');
  if (at.codigo) {
    if (versaoDaPagina === null) versaoDaPagina = at.codigo;
    else if (at.codigo !== versaoDaPagina && !at.aplicando) { location.reload(); return; }
  }
  let h = '';
  if (at.aplicando) h = '<span><b>Atualizando a Ponte.</b> A tela some por alguns segundos e volta sozinha.</span>';
  else if (at.disponivel) h = '<span><b>Há uma atualização da Ponte.</b> Leva menos de um minuto; a tela some e volta sozinha. Faça fora do culto.</span>' +
    '<button type="button" class="bt peq forte" id="bt-atualizar">Atualizar agora</button>';
  else if (at.erro) h = '<span>Atualização não deu certo: ' + esc(at.erro) + '</span>';
  if (h !== atualizarAntes) { atualizarAntes = h; el.innerHTML = h; el.hidden = !h; }
}
document.addEventListener('click', async ev => {
  if (!ev.target.closest('#bt-atualizar')) return;
  if (!(await perguntar({titulo: 'Atualizar a Ponte agora?', texto: 'A tela some por alguns segundos e volta sozinha. Não faça isso no meio do culto.', sim: 'Atualizar'}))) return;
  try {
    const r = await fetch('/api/painel/atualizar', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Ponte-Operador': '1'}, body: '{}'});
    const j = await r.json().catch(() => ({}));
    mostrarUltima(r.ok ? 'Atualizando a Ponte…' : (j.erro || 'não deu para atualizar'), r.ok);
  } catch (e) { mostrarUltima('Sem resposta da Ponte', false); }
});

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
      return '<button type="button" class="' + classe + '" title="' + esc(m.nome + ' — ' + (m.hora ? m.hora + ' · ' : '') + (m.resumo ? 'Ações: ' + m.resumo : 'sem ações ligadas')) +
        ' — ' + (o.momento_executa && m.cue ? 'Toque para ir: aciona OBS, telão e luz' : '(trocar aqui não aciona nada)') + '" data-a="' + acao({tipo: 'momento', item: m.id}) + '"' + (m.indice === at ? ' aria-current="step"' : '') + '>' + esc(m.nome) + '</button>';
    }).join('');
    if ($('linha').innerHTML !== html) $('linha').innerHTML = html;
    $('bt-acoes').disabled = at == null || !prog.itens[at].cue;
    return;
  }
  const atual = p.ordem ? p.ordem.atual : null;
  const dicaMomento = o.momento_executa ? 'Toque para ir: aciona OBS, telão e luz' : '(trocar aqui não aciona nada)';
  const html = o.momentos.map(m => {
    let classe = 'etapa';
    if (atual != null && m.indice < atual) classe += ' feito';
    else if (m.indice === atual) classe += ' atual';
    else if ((atual == null && m.indice === 0) || m.indice === atual + 1) classe += ' proximo';
    return '<button type="button" class="' + classe + '" title="' + esc(m.nome + (m.resumo ? ' — Ações configuradas: ' + m.resumo : '')) +
      ' — ' + dicaMomento + '" data-dica="' + dicaMomento + '" data-a="' + acao({tipo: 'momento', momento: m.id, versao: p.ordem.versao}) + '"' +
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

// O PC do som em versao diferente da web, com este PC em dia (06/12/2026).
function somAtrasado(p) {
  const at = p.atualizacao || {};
  const som = (p.maquinas || []).find(m => m.papel === 'som' && !m.esta && m.viva);
  return !!(som && som.versao && at.la && at.aqui === at.la && som.versao !== at.la);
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
  if (tl && tl.alerta && tl.alerta.mostrando && tl.alerta.aviso) s.push('<button type="button" class="sinal atencao" title="Aviso na tarja: ' + esc(tl.alerta.aviso) +
    '. Toque para tirar (o Pix volta, se estava)." data-a="' + acao({tipo: 'aviso_tirar_telao'}) + '"><i></i>AVISO NO TELÃO · TIRAR</button>');
  else if (tl && tl.alerta && tl.alerta.mostrando) s.push('<button type="button" class="sinal atencao" title="O Pix está no telão. Toque para tirar." data-a="' +
    acao({tipo: 'pix', ligar: false}) + '"><i></i>PIX NO TELÃO · TIRAR</button>');
  if (!tl) s.push(sinal('falha', 'TELÃO', 'O Holyrics não responde'));
  else if (tl.preta) s.push(sinal('atencao', 'TELÃO PRETO'));
  else s.push(sinal('ok', 'TELÃO'));
  // A TV do altar (o retorno do palco), 06/12/2026.
  const tv = (p.equipamentos || []).find(x => x.nome === 'TV do altar');
  if (tv) s.push(sinal({verde: 'ok', ambar: 'atencao', vermelho: 'falha'}[tv.cor] || '', 'TV', 'TV do altar: ' + (tv.estado || '')));
  const luz = (p.sistemas || []).find(x => x.nome === 'Luz');
  if (!p.luz) s.push(sinal('', 'LUZ DESLIGADA'));
  else if (luz && luz.estado === 'erro') s.push(sinal('falha', 'LUZ', luz.detalhe));
  else if (p.luz_mapa_antigo) s.push(sinal('falha', 'LUZ · ATUALIZE O PC DO SOM', 'O PC do som não conhece os endereços novos das luzes: as cores podem sair erradas e nada se move. Atualize nele.'));
  else if (p.luz_cadastro_falhou) s.push(sinal('falha', 'LUZ · CADASTRO NO PC DO SOM', 'O PC do som baixou o cadastro de luzes ativo, mas não aplicou: segue nos endereços antigos e nada se move. Veja o registro dele.'));
  else if (p.luz_sem_cadastro) s.push(sinal('falha', 'LUZ · ATUALIZE O PC DO SOM', 'Atualize o PC do som: ele ainda não conhece o cadastro de luzes ativo. Enquanto isso, nada se move. Atualize nele.'));
  else if (somAtrasado(p)) s.push(sinal('atencao', 'LUZ · ATUALIZE O PC DO SOM', 'O PC do som está numa versão antiga da Ponte: a troca de movimento pode piscar. Atualize nele.'));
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
const ICONE = {
  voltar: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>',
  avancar: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
  tirar: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',     // so um X (06/12/2026)
};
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
    // Voltar, Avançar e Tirar so com icone (06/12/2026); Tela preta continua escrito.
    botao(ICONE.voltar, {tipo: 'telao_slide', para: 'anterior'}, 'grande bt-icone', (vazio || i === 0 ? ' disabled' : '') + ' title="Voltar (←)" aria-label="Voltar"') +
    botao(ICONE.avancar, {tipo: 'telao_slide', para: 'proximo'}, 'grande forte bt-icone', (vazio || (total && i + 1 >= total) ? ' disabled' : '') + ' title="Avançar (→ ou espaço)" aria-label="Avançar"') +
    botao(ICONE.tirar, {tipo: 'telao_tirar'}, 'bt-icone', (vazio ? ' disabled' : '') + ' title="Tirar do telão (Esc)" aria-label="Tirar do telão"') +
    botao(preta ? 'Voltar imagem' : 'Tela preta', {tipo: 'telao_preta', ligar: !preta}, preta ? 'forte' : '', !p.telao ? ' disabled' : '') +
    '</div>' + htmlProximoDaLista() + (D.operador.anterior ? botao('↩ Voltar a: ' + esc(String(D.operador.anterior.titulo || '').slice(0, 28)), {tipo: 'voltar_anterior'}, 'peq', D.operador.anterior.ref ? '' : ' disabled title="não dá para reabrir daqui"') : '') +
    '</div>';
  // Com letra (musica, texto): a letra inteira em lista ao lado, com a faixa
  // das partes em cima, como o Holyrics (06/12/2026). So imagens (a pasta da
  // pregacao): a tira de miniaturas de antes.
  const comLetra = !vazio && slides.length > 1 && slides.some(s => s.linhas && s.linhas.length);
  // Versiculo no telao: o Holyrics nao conta o texto; vem da Biblia da Ponte.
  const ehVerso = !vazio && !comLetra && (tv.tipo === 'verse' || /^\S+\s+\d+[.:]\d+/.test(tv.nome || ''));
  // No foco sobra espaco embaixo do telao: entra o retorno do palco (06/12/2026).
  if (modoFoco === 'projecao') h += htmlRetorno(p, slides, i, vazio);
  if (PREVIA) {
    h = '<div class="col-esq">' + h + '</div><div class="col-letra col-previa">' + htmlPrevia() + '</div>';
  } else if (ehVerso) {
    h = '<div class="col-esq">' + h + '</div><div class="col-letra">' + htmlVersiculoNoAr(tv.nome) + '</div>';
  } else if (comLetra) {
    h = '<div class="col-esq">' + h + '</div><div class="col-letra">' + htmlFaixaDasPartes(slides, i) + htmlLetraEmLista(slides, i) + '</div>';
  } else if (!vazio && slides.length > 1) {
    h += '<div class="tira">' + slides.map((s, n) => '<button type="button" class="mini' + (n === i ? ' atual' : '') + '" data-a="' +
      acao({tipo: 'telao_slide', para: n}) + '">' + (s.imagem ? '<img alt="" src="' + srcDaImagem(s.imagem) + '">' : esc(textoDe(s))) +
      '<span class="n">' + (n + 1) + '</span></button>').join('') + '</div>';
  }
  if (h !== telaoAntes) {
    telaoAntes = h;
    $('telao').classList.toggle('com-letra', comLetra || ehVerso || !!PREVIA);
    $('telao').innerHTML = h;
    ajustarVersoes();
    const at = $('telao').querySelector('.mini.atual');
    if (at) at.scrollIntoView({block: 'nearest', inline: 'center'});
    const lista = $('telao').querySelector('.letra-lista'), linha = lista && lista.querySelector('.ll.atual');
    if (linha) lista.scrollTop = Math.max(0, linha.offsetTop - lista.clientHeight / 3);
  }
}

// -- retorno do palco (06/12/2026) -------------------------------------------------
// O que a TV do altar mostra, montado com o que a Ponte sabe: o slide no ar, o
// proximo, os recados "//" do slide e o recado que a Ponte pos no palco. O
// Holyrics nao manda a imagem do retorno; aqui e uma reconstrucao.
function htmlRetorno(p, slides, i, vazio) {
  const recado = D.operador.recado_palco;
  const atual = vazio ? null : slides[i], prox = vazio ? null : slides[i + 1];
  const instr = s => ((s && s.instrucoes) || []).map(x => (x.para && x.para !== 'Banda' ? x.para + ': ' : '') + x.texto).join(' · ');
  const preta = p.telao && p.telao.preta;
  let corpo;
  if (vazio) corpo = '<span class="ret-vazio">Nada no telão</span>';
  else if (atual && atual.imagem && !textoDe(atual)) corpo = '<span class="ret-vazio">Imagem no telão</span>';
  else corpo = '<div class="ret-atual">' + esc(textoDe(atual) || (p.telao_ao_vivo.nome || '')) + '</div>';
  const rec = instr(atual);
  return '<div class="retorno" title="Reconstrução do retorno do palco pela Ponte: o Holyrics não manda a imagem da TV.">' +
    '<span class="tela-rotulo ret-rot">RETORNO DO PALCO</span><span class="ret-hora">' + esc(p.hora || '') + '</span>' +
    (recado ? '<div class="ret-recado"><span>' + esc(recado) + '</span>' + botao('Limpar', {tipo: 'aviso_limpar_palco'}, 'peq') + '</div>' : '') +
    (preta ? '<div class="ret-nota">Telão em tela preta</div>' : '') + corpo +
    (rec ? '<div class="ret-instr">// ' + esc(rec) + '</div>' : '') +
    (prox && textoDe(prox) ? '<div class="ret-prox"><b>Próximo</b> ' + esc(textoDe(prox)) + '</div>' : '') + '</div>';
}

// -- versiculo no ar: anterior, atual e proximo (Biblia da Ponte) ------------------
const VERSOS = {};      // nome do Holyrics -> resposta de /api/biblia (ou {erro})
async function buscarVersiculo(nome) {
  VERSOS[nome] = {carregando: true};
  try {
    const r = await fetch('/api/biblia?ref=' + encodeURIComponent(nome));
    const j = await r.json();
    VERSOS[nome] = r.ok ? j : {erro: j.erro || 'não deu'};
  } catch (e) { VERSOS[nome] = {erro: 'sem resposta da Ponte'}; }
  telaoAntes = ''; if (D) desenhar();
}
function htmlVersiculoNoAr(nome) {
  const v = VERSOS[nome];
  if (!v) { buscarVersiculo(nome); return '<p class="nota">Lendo o versículo…</p>'; }
  if (v.carregando) return '<p class="nota">Lendo o versículo…</p>';
  if (v.erro) return '<p class="nota">' + esc(v.erro) + '</p>';
  const linha = (x, classe, rotulo) => x ? '<div class="vv ' + classe + '"><div class="vr">' + esc(rotulo) + ' · ' + esc(x.referencia) + '</div><div class="vt">' + esc(x.texto) + '</div></div>' : '';
  return htmlVersoesDoVerso(nome) + htmlGradeBiblia(nome, v) + '<div class="versos">' + linha(v.anterior, 'ant', 'Anterior') + linha(v.atual, 'atual', 'No ar') + linha(v.proximo, 'prox', 'Próximo') + '</div>' +
    '<p class="credito-biblia">Texto da ' + esc(v.credito || 'Bíblia Livre') + '. Pode não ser a mesma versão do telão.</p>';
}

// O versiculo no ar em outra versao (06/12/2026): um botao por Biblia instalada
// no Holyrics; tocar reprojeta o mesmo versiculo nela, sem mudar a padrao (a
// caixinha da busca). O Holyrics nao entrega o texto das versoes: comparar e
// olhando o telao.
// A versao escolhida num chip vale tambem para os versiculos tocados na grade
// de numeros (12/12/2026); um versiculo novo pela busca volta a padrao.
let versaoNav = null;
let versoesAbertas = false;
function htmlVersoesDoVerso(nome) {
  const lista = (bibliaVersoes && bibliaVersoes.versoes) || [];
  if (lista.length < 2) return '';
  const ativa = versaoNav || (bibliaVersoes.atual || null);
  const sigla = v => (v.id.split('_')[1] || v.id).toUpperCase();
  // Uma linha so (12/12/2026): o que nao cabe some e vira o "+N" (ajustarVersoes).
  return '<div class="versoes-verso' + (versoesAbertas ? ' abertas' : '') + '" role="group" aria-label="Ver este versículo em outra versão"><span class="nota">Ver em:</span>' +
    lista.map(v => '<button type="button" class="chip-versao' + (v.id === ativa ? ' ativa' : '') + '" data-versao-chip="' + esc(v.id) +
      '" data-a="' + acao({tipo: 'versiculo', referencia: nome, versao: v.id}) + '" title="' + esc(v.titulo) + ' (só este versículo; a padrão fica na busca)"' +
      (v.id === ativa ? ' aria-pressed="true"' : ' aria-pressed="false"') + '>' + esc(sigla(v)) + '</button>').join('') +
    '<button type="button" class="chip-versao mais" data-versoes-mais' + (versoesAbertas ? ' title="Mostrar menos">−' : ' hidden title="Mostrar as outras versões">') + '</button></div>';
}
// Esconde as versoes que nao cabem na linha (a ativa fica) e conta no "+N".
function ajustarVersoes() {
  const caixa = document.querySelector('#telao .versoes-verso');
  if (!caixa || versoesAbertas) return;
  const mais = caixa.querySelector('[data-versoes-mais]');
  const chips = [...caixa.querySelectorAll('[data-versao-chip]')];
  chips.forEach(c => { c.hidden = false; });
  mais.hidden = true;
  if (caixa.scrollWidth <= caixa.clientWidth) return;
  mais.hidden = false;
  let escondidas = 0;
  for (let n = chips.length - 1; n >= 0 && caixa.scrollWidth > caixa.clientWidth; n--) {
    if (chips[n].classList.contains('ativa')) continue;
    chips[n].hidden = true;
    escondidas++;
    mais.textContent = '+' + escondidas;
  }
}
window.addEventListener('resize', ajustarVersoes);
document.addEventListener('click', ev => {
  const c = ev.target.closest('[data-versao-chip]');
  if (c) versaoNav = c.dataset.versaoChip;
  if (ev.target.closest('[data-versoes-mais]')) { versoesAbertas = !versoesAbertas; telaoAntes = ''; if (D) desenhar(); }
}, true);

// -- grade de capitulo e versiculo (12/12/2026) -------------------------------------
// Quadradinhos por cima do versiculo no ar. Tocar num capitulo so troca os
// versiculos da grade (nada vai ao telao); tocar num versiculo projeta.
let bibliaNav = {nome: null, cap: null};
function htmlGradeBiblia(nome, v) {
  const L = v.livro;
  if (!L || !L.capitulos || !L.capitulos.length) return '';
  if (bibliaNav.nome !== nome) bibliaNav = {nome, cap: v.capitulo};
  const cap = Math.min(Math.max(1, bibliaNav.cap || 1), L.capitulos.length);
  const ate = v.ate || v.versiculo;
  const caps = L.capitulos.map((_, n) => '<button type="button" class="gb-n' + (n + 1 === cap ? ' sel' : '') + (n + 1 === v.capitulo ? ' no-ar' : '') +
    '" data-bib-cap="' + (n + 1) + '" title="' + esc(L.nome + ' ' + (n + 1)) + ' (só mostra os versículos)">' + (n + 1) + '</button>').join('');
  const versos = [];
  for (let n = 1; n <= L.capitulos[cap - 1]; n++) {
    const noAr = cap === v.capitulo && n >= v.versiculo && n <= ate;
    const ref = L.abrev + ' ' + cap + ':' + n;
    const pedido = versaoNav ? {tipo: 'versiculo', referencia: ref, versao: versaoNav} : {tipo: 'versiculo', referencia: ref};
    versos.push('<button type="button" class="gb-n' + (noAr ? ' no-ar' : '') + '" data-a="' + acao(pedido) + '" title="Projetar ' + esc(ref) + '">' + n + '</button>');
  }
  return '<div class="grade-biblia">' +
    '<div class="gb-rot">' + esc(L.nome) + ' · capítulo</div><div class="gb-nums gb-caps">' + caps + '</div>' +
    '<div class="gb-rot">Versículo · ' + esc(L.abrev + ' ' + cap) + (cap !== v.capitulo ? ' <span class="nota">(no ar: ' + v.capitulo + ')</span>' : '') + '</div>' +
    '<div class="gb-nums">' + versos.join('') + '</div></div>';
}
document.addEventListener('click', ev => {
  const b = ev.target.closest('[data-bib-cap]');
  if (!b) return;
  bibliaNav.cap = Number(b.dataset.bibCap);
  telaoAntes = ''; if (D) desenhar();
});

// A parte de cada slide: o Holyrics so marca o primeiro slide de cada parte
// (slide_description); os seguintes herdam.
function partesDosSlides(slides) {
  let atual = '';
  return slides.map(s => { if (s.descricao) atual = s.descricao; return atual; });
}
function corDaParteDoSlide(nome) {
  const n = semAcento(nome);
  if (!n) return 'p-outra';
  if (n.includes('pre')) return 'p-pre';
  if (n.includes('refr') || n.includes('coro') || n.includes('chorus')) return 'p-refrao';
  if (n.includes('ponte') || n.includes('bridge')) return 'p-ponte';
  if (/intro|final|instrument|solo|fim|outro|tag/.test(n)) return 'p-outra';
  return 'p-verso';
}
// alvo(n): o atributo de cada bloco; o padrao projeta (a previa so escolhe).
function htmlFaixaDasPartes(slides, i, alvo) {
  alvo = alvo || (n => 'data-a="' + acao({tipo: 'telao_slide', para: n}) + '"');
  const partes = partesDosSlides(slides);
  if (!partes.some(Boolean)) return '';
  const blocos = [];
  partes.forEach((nome, n) => {
    const ult = blocos[blocos.length - 1];
    if (ult && ult.nome === nome) ult.fim = n; else blocos.push({nome, ini: n, fim: n});
  });
  return '<div class="faixa-partes">' + blocos.map(b => '<button type="button" class="fp ' + corDaParteDoSlide(b.nome) +
    (i >= b.ini && i <= b.fim ? ' atual' : '') + '" style="flex:' + (b.fim - b.ini + 1) + '" title="' + esc(b.nome || 'sem nome') + ' · slides ' +
    (b.ini + 1) + '–' + (b.fim + 1) + '" ' + alvo(b.ini) + '>' + esc(b.nome || '·') + '</button>').join('') + '</div>';
}
function htmlLetraEmLista(slides, i) {
  const partes = partesDosSlides(slides);
  return '<div class="letra-lista" role="list">' + slides.map((s, n) => {
    const recados = (s.instrucoes || []).map(x => (x.para && x.para !== 'Banda' ? x.para + ': ' : '') + x.texto).join(' · ');
    return '<button type="button" role="listitem" class="ll ' + corDaParteDoSlide(partes[n]) + (n === i ? ' atual' : (n === i + 1 ? ' prox' : '')) +
      '" data-a="' + acao({tipo: 'telao_slide', para: n}) + '"><span class="n">' + (n + 1) + '</span><span class="bp"></span><span class="t">' +
      (s.descricao ? '<b class="parte">' + esc(s.descricao) + '</b>' : '') +
      esc((s.linhas || []).join('\n') || (s.imagem ? '(imagem)' : '')) +
      (recados ? '<i class="recado">// ' + esc(recados) + '</i>' : '') + (n === i + 1 ? '<em class="eprox">próximo</em>' : '') + '</span></button>';
  }).join('') + '</div>';
}

// -- previa: olhar antes de exibir (12/12/2026) -------------------------------------
// Tocar numa linha (musica, pasta, imagem, video, item da lista) ou no olho
// abre a PREVIA ao lado do telao. Nada vai ao telao: so o botao Projetar (ou
// um duplo toque num slide) manda. A descricao `d` vem do data-previa da linha:
//   {k: 'musica', hid?, do_dia?, titulo}   {k: 'pasta', ref}   {k: 'imagem'|'video', ref}
//   {k: 'apres', arquivos, titulo}         + uid quando e um item da lista do culto
let PREVIA = null;     // {d, chave, sel, itens, carregando, erro}
const chaveDe = d => JSON.stringify(d);
const ehPrevia = d => !!PREVIA && PREVIA.chave === chaveDe(d);
const urlMidia = (ref, video) => '/api/midia/arquivo?' + (video ? 'de=video&' : '') + 'ref=' + encodeURIComponent(ref);

function abrirPrevia(d) {
  if (ehPrevia(d)) { fecharPrevia(); return; }      // tocar de novo fecha
  PREVIA = {d, chave: chaveDe(d), sel: 0, itens: null, carregando: false, erro: null};
  carregarPrevia(PREVIA);
  telaoAntes = ''; contextoHtml = ''; if (D) desenhar();
}
function fecharPrevia() { PREVIA = null; telaoAntes = ''; contextoHtml = ''; if (D) desenhar(); }

async function carregarPrevia(pv) {
  const d = pv.d;
  let url = null;
  if (d.k === 'musica' && d.hid) url = '/api/conteudo/musica/' + encodeURIComponent(d.hid);
  else if (d.k === 'pasta') url = '/api/midia/pasta?nome=' + encodeURIComponent(d.ref);
  else if (d.k === 'apres') { pv.itens = d.arquivos || []; return; }
  if (!url) return;
  pv.carregando = true;
  try {
    const r = await fetch(url, {cache: 'no-store'});
    const j = await r.json();
    if (!r.ok) pv.erro = j.erro || 'não deu para ler';
    else pv.itens = d.k === 'musica' ? (j.slides || []) : (j.arquivos || []);
  } catch (e) { pv.erro = 'sem resposta da Ponte'; }
  pv.carregando = false;
  if (PREVIA === pv) { telaoAntes = ''; if (D) desenhar(); }
}

// O pedido que projeta a previa, a partir do slide n.
function pedidoDaPrevia(d, n) {
  n = n || 0;
  if (d.uid) return d.k === 'apres' ? {tipo: 'lista_projetar', uid: d.uid, slide: n} : {tipo: 'lista_projetar', uid: d.uid};
  if (d.k === 'musica') {
    const base = d.do_dia ? {tipo: 'musica', do_dia: d.do_dia} : {tipo: 'musica', holyrics_id: d.hid, titulo: d.titulo};
    return n ? Object.assign(base, {slide: n}) : base;
  }
  if (d.k === 'pasta') return {tipo: 'midia_projetar', qual: 'pasta', ref: d.ref, slide: n};
  return {tipo: 'midia_projetar', qual: d.k, ref: d.ref};
}
// Item da lista do culto que e musica nao abre num slide: o Projetar vai do inicio.
const previaTemSlide = d => !(d.uid && d.k !== 'apres') && ['musica', 'pasta', 'apres'].includes(d.k);

function htmlPrevia() {
  const pv = PREVIA, d = pv.d;
  const nome = d.titulo || (d.ref ? String(d.ref).split('/').pop() : 'Prévia');
  const sel = previaTemSlide(d) ? pv.sel : 0;
  let h = '<div class="previa-cab"><span class="marca-previa" title="Só olhando: o telão não muda">PRÉVIA</span>' +
    '<span class="previa-nome" title="' + esc(nome) + '">' + esc(nome) + '</span>' +
    botao(IC.play + '<span>' + (sel ? 'Projetar do ' + (sel + 1) : 'Projetar') + '</span>', pedidoDaPrevia(d, sel), 'peq forte bt-projetar-previa', ' data-previa-projetar') +
    '<button type="button" class="bt peq bt-ic" data-previa-fechar' + ic('Fechar a prévia (Esc)') + '>' + ICONE.tirar + '</button></div>';
  if (pv.carregando) return h + '<p class="nota">Lendo…</p>';
  if (pv.erro) return h + '<p class="nota">' + esc(pv.erro) + '</p>';
  const dica = '<p class="nota previa-dica">Toque para escolher, duplo toque projeta a partir dele.</p>';
  if (d.k === 'musica') {
    if (!d.hid) return h + '<p class="nota">Esta música ainda não tem letra no Holyrics.</p>';
    const slides = (pv.itens || []).map(x => ({descricao: x.parte, linhas: String(x.texto || '').split('\n')}));
    if (!slides.length) return h + '<p class="nota">A letra está vazia.</p>';
    const partes = partesDosSlides(slides);
    return h + htmlFaixaDasPrevia(slides, sel) + '<div class="letra-lista" role="list">' + slides.map((x, n) =>
      '<button type="button" role="listitem" class="ll ' + corDaParteDoSlide(partes[n]) + (n === sel ? ' sel' : '') + '" data-previa-slide="' + n + '">' +
      '<span class="n">' + (n + 1) + '</span><span class="bp"></span><span class="t">' + (x.descricao ? '<b class="parte">' + esc(x.descricao) + '</b>' : '') +
      esc(x.linhas.join('\n')) + '</span></button>').join('') + '</div>' + (d.uid ? '' : dica);
  }
  if (d.k === 'pasta' || d.k === 'apres') {
    const arqs = pv.itens || [];
    if (!arqs.length) return h + '<p class="nota">A pasta está vazia.</p>';
    return h + '<div class="previa-grade">' + arqs.map((a, n) => '<button type="button" class="mini' + (n === sel ? ' sel' : '') + '" data-previa-slide="' + n + '" title="' + esc(a.split('/').pop()) + '">' +
      '<img alt="" loading="lazy" src="' + esc(urlMidia(a)) + '"><span class="n">' + (n + 1) + '</span></button>').join('') + '</div>' + dica;
  }
  if (d.k === 'imagem') return h + '<img class="previa-uma" alt="" src="' + esc(urlMidia(d.ref)) + '">';
  if (d.k === 'video') return h + '<video class="previa-uma" controls muted preload="metadata" src="' + esc(urlMidia(d.ref, true)) + '"></video>' +
    '<p class="nota">O vídeo toca só aqui, sem som. Projetar manda para o telão.</p>';
  return h;
}
function htmlFaixaDasPrevia(slides, i) {
  return htmlFaixaDasPartes(slides, i, n => 'data-previa-slide="' + n + '"');
}

// Linha que abre a previa: data-previa na linha e no olho.
const attrPrevia = d => ' data-previa="' + acao(d) + '"';
const olho = d => '<button type="button" class="bt peq bt-ic bt-olho' + (ehPrevia(d) ? ' ativo' : '') + '"' + attrPrevia(d) + ic('Prévia: só olhar, o telão não muda') + '>' + IC.olho + '</button>';

document.addEventListener('click', ev => {
  if (ev.target.closest('[data-previa-fechar]')) { ev.preventDefault(); fecharPrevia(); return; }
  if (ev.target.closest('[data-previa-projetar]')) { PREVIA = null; telaoAntes = ''; contextoHtml = ''; return; }   // o data-a manda
  const s = ev.target.closest('[data-previa-slide]');
  if (s && PREVIA) {
    PREVIA.sel = Number(s.dataset.previaSlide) || 0;
    telaoAntes = ''; if (D) desenhar();
    return;
  }
  const linha = ev.target.closest('[data-previa]');
  if (!linha) return;
  // Botao de acao dentro da linha (play, lapis) faz o dele.
  const outro = ev.target.closest('[data-a], [data-letra-editar], [data-letra-nova], a, input, select, textarea');
  if (outro && !outro.hasAttribute('data-previa')) return;
  ev.preventDefault();
  abrirPrevia(JSON.parse(linha.dataset.previa));
});
document.addEventListener('dblclick', ev => {
  const s = ev.target.closest('[data-previa-slide]');
  if (!s || !PREVIA || !previaTemSlide(PREVIA.d)) return;
  ev.preventDefault();
  const pedido = pedidoDaPrevia(PREVIA.d, Number(s.dataset.previaSlide) || 0);
  PREVIA = null; telaoAntes = ''; contextoHtml = '';
  agir(pedido);
});
// Esc fecha a previa antes de tirar o telao.
window.addEventListener('keydown', ev => {
  if (ev.key !== 'Escape' || !PREVIA || document.querySelector('dialog[open]')) return;
  if (ev.target.closest && ev.target.closest('input,textarea,select,[contenteditable]')) return;
  ev.preventDefault();
  ev.stopPropagation();      // o Esc do telao (tirar) nao roda junto
  fecharPrevia();
}, true);

// -- aba Midia: tudo da pasta de midia do Holyrics (12/12/2026) ---------------------
let MIDIA = null, midiaEm = 0, midiaBuscando = false, midiaPedido = null;
function buscarMidia() {
  if (midiaBuscando) return midiaPedido;
  midiaPedido = lerMidia();
  return midiaPedido;
}
async function lerMidia() {
  midiaBuscando = true;
  try {
    const r = await fetch('/api/midia', {cache: 'no-store'});
    const j = await r.json();
    MIDIA = r.ok ? j : {erro: j.erro || 'não deu para ler a pasta do Holyrics'};
  } catch (e) { MIDIA = {erro: 'sem resposta da Ponte'}; }
  midiaEm = Date.now(); midiaBuscando = false;
  contextoHtml = ''; if (D) desenhar();
}
setInterval(() => { if (D && abaAtual(D.operador) === 'midia' && Date.now() - midiaEm > 20000) buscarMidia(); }, 1000);

function linhaDeMidia(d, icone, nome, det, pedido) {
  return '<li class="item item-previa' + (ehPrevia(d) ? ' em-previa' : '') + '"' + attrPrevia(d) + '><span class="ic-tipo">' + icone + '</span>' +
    '<span class="nome" title="' + esc(nome) + '">' + esc(nome) + '</span>' + (det ? '<span class="det">' + esc(det) + '</span>' : '') +
    olho(d) + botao(IC.play, pedido, 'peq forte bt-ic', ic('Projetar')) + '</li>';
}
function ctxMidia() {
  if (MIDIA === null) { buscarMidia(); return '<p class="nota">Lendo a pasta de mídia do Holyrics…</p>'; }
  const M = MIDIA;
  let h = M.erro ? '<p class="aviso-ctx curto">' + esc(M.erro) + '</p>' : '';
  const pastas = M.pastas || [], imagens = M.imagens || [], videos = M.videos || [];
  const audios = () => window.MidiasAoVivo ? MidiasAoVivo.secaoAudios(() => { contextoHtml = ''; if (D) desenhar(); }) : '';
  if (!pastas.length && !imagens.length && !videos.length) return h + '<p class="vazio-ctx">A pasta de mídia do Holyrics está vazia.</p>' + audios();
  if (pastas.length) h += '<div class="titulo-area secao-hoje">Pastas de imagens · ' + pastas.length + '</div><ul class="lista">' +
    pastas.map(x => linhaDeMidia({k: 'pasta', ref: x.nome}, IC.pasta, x.nome, x.imagens + ' imagens', {tipo: 'midia_projetar', qual: 'pasta', ref: x.nome})).join('') + '</ul>';
  if (videos.length) h += '<div class="titulo-area secao-hoje">Vídeos · ' + videos.length + '</div><ul class="lista">' +
    videos.map(x => linhaDeMidia({k: 'video', ref: x.ref}, IC.video, x.nome, x.ref.includes('/') ? x.ref.split('/')[0] : '', {tipo: 'midia_projetar', qual: 'video', ref: x.ref})).join('') + '</ul>';
  if (imagens.length) h += '<div class="titulo-area secao-hoje">Imagens soltas · ' + imagens.length + '</div><ul class="lista">' +
    imagens.map(x => linhaDeMidia({k: 'imagem', ref: x.ref}, IC.imagem, x.nome, '', {tipo: 'midia_projetar', qual: 'imagem', ref: x.ref})).join('') + '</ul>';
  h += audios();     // audios do PC (midias-ao-vivo.js): tocam junto com o telao
  return h + '<p class="nota" style="margin-top:8px">Toque na linha ou no olho para ver antes. O play projeta.</p>';
}

// Teclado, como no Holyrics: fora da busca e dos campos de texto.
document.addEventListener('keydown', ev => {
  if (ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey) return;
  if (typeof tourPasso !== 'undefined' && tourPasso >= 0) return;
  if (ev.target.closest && ev.target.closest('input,textarea,select,[contenteditable]')) return;
  if (document.querySelector('dialog[open]')) return;
  if (!D || !D.painel || !D.painel.telao) return;
  const tv = D.painel.telao_ao_vivo, vazio = !tv || tv.vazio;
  let corpo = null;
  if (['ArrowDown', 'ArrowRight', 'PageDown', ' '].includes(ev.key)) corpo = vazio ? null : {tipo: 'telao_slide', para: 'proximo'};
  else if (['ArrowUp', 'ArrowLeft', 'PageUp'].includes(ev.key)) corpo = vazio ? null : {tipo: 'telao_slide', para: 'anterior'};
  else if (ev.key === 'Home') corpo = vazio ? null : {tipo: 'telao_slide', para: 0};
  else if (ev.key === 'F10') corpo = {tipo: 'telao_preta', ligar: !(D.painel.telao || {}).preta};
  else if (ev.key === 'Escape') corpo = vazio ? null : {tipo: 'telao_tirar'};
  if (!corpo) return;
  ev.preventDefault();
  agir(corpo);
});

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
  // O Plano fecha quando o culto passa para outro momento (a aba do momento volta).
  const atualId = ((D.painel || {}).ordem || {}).atual_id || null;
  // So um momento de verdade fecha: a troca de ordem do proprio Plano deixa o ponteiro vazio ou no Plano.
  if (momentoDoPlano !== atualId) { if (momentoDoPlano !== undefined && atualId && atualId !== 'plano_do_dia') planoAberto = false; momentoDoPlano = atualId; }
  if (planoAberto) return 'plano';
  // Foco da preparacao: o checklist (aba Preparacao) na frente.
  if (!abaFixada && modoFoco === 'preparacao') return 'preparacao';
  return abaFixada || doMomento;
}

function desenharAbas(o) {
  const doMomento = ABA_DO_TIPO[o.contexto] || o.contexto;
  const sel = abaAtual(o);
  const html = ABAS.map(([id, nome]) => [id, id === 'preparacao' && emEncerramento(o) ? 'Encerrar' : nome]).map(([id, nome]) => '<button type="button" role="tab" class="aba' + (id === doMomento ? ' do-momento' : '') +
    '" aria-selected="' + (id === sel) + '" data-aba="' + id + '">' + nome + '</button>').join('');
  if ($('abas').innerHTML !== html) $('abas').innerHTML = html;
}
$('abas').addEventListener('click', ev => {
  const b = ev.target.closest('[data-aba]');
  if (!b) return;
  if (b.dataset.aba === 'plano') abrirPlano();
  else {
    planoAberto = false;
    abaFixada = b.dataset.aba;
    if (location.hash === '#plano') history.replaceState(null, '', location.pathname + location.search);
  }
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
  // O Plano ocupa o centro: o telao sai da frente enquanto ele esta aberto.
  document.body.classList.toggle('plano-aberto', aba === 'plano');
  // Plano: nao redesenha com alguem digitando num campo dele (hora, titulo).
  if (aba === 'plano' && document.activeElement && $('contexto').contains(document.activeElement) &&
      document.activeElement.matches('input,select')) return;
  if (aba === 'plano') h = ctxPlano(p, o);
  else if (aba === 'preparacao') h = emEncerramento(o) ? ctxEncerrar(p, o) : ctxPreparacao(p, o);
  else if (aba === 'hoje') h = ctxHoje(p, o);
  else if (aba === 'midia') h = ctxMidia();
  else if (aba === 'mais') h = '<div class="titulo-area secao-hoje">Ofertório</div>' + ctxOfertorio(p) +
    '<div class="titulo-area secao-hoje">Celulares e live</div>' + ctxCelulares(p);
  else h = ctxAvisos(p);
  if (h !== contextoHtml) {
    contextoHtml = h; $('contexto').innerHTML = h;
    const ta = $('aviso-texto');
    if (ta) ta.value = avisoRascunho;
  }
}

// -- Plano do dia (13/12/2026) ----------------------------------------------------
// A tela do primeiro momento da ordem: hora, ordem, titulo da live, a
// conferencia (pontos com dica) e uma linha por momento com as vagas. Le
// /api/operador/plano de 3 em 3 s enquanto aberta. Tocar numa vaga abre a
// escolha (midia do Holyrics, cena de luz, pasta da Palavra, link ou texto).
let PL = null, planoEm = 0, planoBuscando = false, planoSemYoutube = false;
async function buscarPlano() {
  if (planoBuscando) return;
  planoBuscando = true;
  try {
    const r = await fetch('/api/operador/plano', {cache: 'no-store'});
    if (r.ok) PL = await r.json();
  } catch (e) { /* sem resposta: a faixa de conexao ja avisa */ }
  planoBuscando = false;
  planoEm = Date.now();
  if (D) desenhar();
}
setInterval(() => { if (planoAberto && Date.now() - planoEm > 3000) buscarPlano(); }, 1000);
window.addEventListener('hashchange', () => { if (location.hash === '#plano') { abrirPlano(); if (D) desenhar(); } });
if (planoAberto) buscarPlano();

const svgP = d => '<svg viewBox="0 0 24 24" aria-hidden="true">' + d + '</svg>';
const IC_PLANO = {
  data: svgP('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  hora: svgP('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  ordem: svgP('<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>'),
  pronto: svgP('<circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/>'),
  falta: svgP('<path d="M12 3l10 18H2z"/><path d="M12 10v4M12 17.5v.01"/>'),
  opcional: svgP('<circle cx="12" cy="12" r="9" stroke-dasharray="3 3"/>'),
  video: IC.video, imagem: IC.imagem,
  playlist: svgP('<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>'),
  luz: svgP('<path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/>'),
  slides: IC.pasta,
  versiculos: svgP('<path d="M2 4h7a3 3 0 0 1 3 3v14a2 2 0 0 0-2-2H2zM22 4h-7a3 3 0 0 0-3 3v14a2 2 0 0 1 2-2h8z"/>'),
};
const IC_TIPO_MOMENTO = {preparacao: IC_PLANO.hora, louvor: IC_PLANO.playlist, palavra: IC_PLANO.versiculos,
  ofertorio: IC_PLANO.imagem, encerramento: IC_PLANO.playlist, geral: svgP('<circle cx="12" cy="12" r="3"/>')};
const ESTADO_MOMENTO = {pronto: 'pronto', falta: 'falta algo', opcional: 'opcional vazio'};

function nomeDaRef(v, ref, p) {
  if (!ref) return '';
  if (v.tipo === 'video' || v.tipo === 'imagem') return ref.slice(v.tipo.length + 1).split('/').pop();
  if (v.tipo === 'playlist') return /spotify/.test(ref) ? 'Spotify' : ref.replace(/^https:\/\//, '');
  if (v.tipo === 'luz') return (((p.luz || {}).cenas || []).find(c => c.id === ref) || {nome: ref}).nome;
  return ref;
}

function ctxPlano(p, o) {
  if (!PL) { buscarPlano(); return '<p class="nota">Lendo o plano do dia…</p>'; }
  const pl = PL.plano, pr = PL.prontos, vagas = {};
  PL.vagas.forEach(v => { vagas[v.id] = v; });
  const ordemAtual = (p.ordem || {}).id;
  const todos = pr.prontos === pr.total;
  let h = '<div class="plano-cab">' +
    '<span class="plano-item" title="Dia do culto">' + IC_PLANO.data + esc(pl.dia.split('-').reverse().join('/')) + '</span>' +
    '<label class="plano-item" title="Hora do culto: a contagem e os horários automáticos contam daqui">' + IC_PLANO.hora +
      '<input type="time" id="plano-hora" value="' + esc(PL.hora_do_culto || pl.hora || '') + '" aria-label="Hora do culto"></label>' +
    '<label class="plano-item" title="Ordem do culto">' + IC_PLANO.ordem + '<select id="plano-ordem" aria-label="Ordem do culto">' +
      (p.ordens || []).map(x => '<option value="' + esc(x.id) + '"' + (x.id === ordemAtual ? ' selected' : '') + '>' + esc(x.nome) + '</option>').join('') +
    '</select></label>' +
    '<span class="plano-selo' + (todos ? ' ok' : '') + '" title="Momentos com as vagas obrigatórias escolhidas">' + pr.prontos + ' de ' + pr.total + ' prontos</span></div>';
  h += '<div class="plano-titulo"><input id="plano-titulo" maxlength="100" placeholder="' + esc(PL.titulo_sugerido) + '" value="' +
    esc(pl.titulo_youtube || PL.titulo_sugerido) + '" aria-label="Título da live no YouTube">' +
    '<button type="button" class="bt peq forte" id="plano-aplicar" title="Manda o título (e a miniatura padrão) para a live de hoje">Aplicar</button>' +
    '<span class="plano-mini" title="O Aplicar também põe a miniatura padrão na live">' + IC.imagem + '</span></div>' +
    (planoSemYoutube ? '<p class="plano-aviso">YouTube não autorizado neste PC: confira o título à mão</p>' : '');
  h += '<div class="plano-conf" role="group" aria-label="Conferência">' + PL.conferencia.map(c => c.manual
    ? '<button type="button" class="ponto ' + c.estado + '" data-plano-conf="' + esc(c.id) + '" data-feito="' + (c.estado === 'ok') + '" title="' + esc(c.dica) + '" aria-pressed="' + (c.estado === 'ok') + '"><i></i>' + esc(c.rotulo) + '</button>'
    : '<span class="ponto ' + c.estado + '" title="' + esc(c.dica) + '"><i></i>' + esc(c.rotulo) + '</span>').join('') + '</div>';
  h += '<ul class="plano-momentos">' + PL.momentos.map(m => {
    let chips = m.vagas.map(id => {
      const v = vagas[id] || {id, rotulo: id, tipo: ''}, ref = pl.vagas[id];
      const icone = IC_PLANO[v.tipo] || '';
      return ref
        ? '<button type="button" class="chip-vaga cheia" data-vaga="' + esc(id) + '" title="' + esc(v.rotulo + ': ' + ref) + '">' + icone + '<span>' + esc(nomeDaRef(v, ref, p)) + '</span></button>'
        : '<button type="button" class="chip-vaga vazia' + (v.obrigatoria ? '' : ' opcional') + '" data-vaga="' + esc(id) + '" title="' + esc(v.rotulo) + (v.obrigatoria ? '' : ' (opcional)') + '">+ ' + esc(v.rotulo) + '</button>';
    }).join('');
    if (m.tipo === 'louvor') chips += (PL.musicas || []).map((x, n) => x.falta_letra
      ? '<button type="button" class="chip-musica falta" data-letra-nova="' + esc(x.titulo) + '" title="Sem letra no Holyrics: toque para criar">' + (n + 1) + '. ' + esc(x.titulo) + '</button>'
      : '<span class="chip-musica" title="' + esc(x.titulo) + '">' + (n + 1) + '. ' + esc(x.titulo) + '</span>').join('');
    return '<li class="plano-m ' + m.estado + '"><span class="plano-ic">' + (IC_TIPO_MOMENTO[m.tipo] || IC_TIPO_MOMENTO.geral) + '</span>' +
      '<span class="plano-nome">' + esc(m.nome) + (m.hora_prevista ? '<small>' + esc(m.hora_prevista) + '</small>' : '') + '</span>' +
      '<span class="plano-vagas">' + chips + '</span>' +
      '<span class="plano-estado" title="' + ESTADO_MOMENTO[m.estado] + '" aria-label="' + ESTADO_MOMENTO[m.estado] + '">' + IC_PLANO[m.estado] + '</span></li>';
  }).join('') + '</ul>';
  return h;
}

async function agirPlano(corpo, bt) {
  const r = await agir(corpo, bt);
  if (corpo.tipo === 'plano_titulo_aplicar') planoSemYoutube = !!(r && r.erro && /YouTube não autorizado/.test(r.erro));
  contextoHtml = '';   // redesenha mesmo sem mudanca: um campo recusado volta ao valor da Ponte
  await buscarPlano();
  return r;
}

$('contexto').addEventListener('change', ev => {
  const alvo = ev.target;
  if (alvo.id === 'plano-hora' && alvo.value) agirPlano({tipo: 'plano_hora', hora: alvo.value});
  else if (alvo.id === 'plano-ordem') agirPlano({tipo: 'plano_ordem', ordem: alvo.value});
  else if (alvo.id === 'plano-titulo') agirPlano({tipo: 'plano_titulo', titulo: alvo.value.trim()});
  else return;
  alvo.blur();
});
$('contexto').addEventListener('keydown', ev => {
  if (ev.key === 'Enter' && ev.target.id === 'plano-titulo') { ev.preventDefault(); $('plano-aplicar').click(); }
});
$('contexto').addEventListener('click', ev => {
  const ap = ev.target.closest('#plano-aplicar');
  if (ap) { const t = $('plano-titulo'); agirPlano({tipo: 'plano_titulo_aplicar', titulo: t.value.trim()}, ap); t.blur(); return; }
  const conf = ev.target.closest('[data-plano-conf]');
  if (conf) { agirPlano({tipo: 'plano_conferido', id: conf.dataset.planoConf, conferido: conf.dataset.feito !== 'true'}, conf); return; }
  const chip = ev.target.closest('[data-vaga]');
  if (chip) abrirEscolhaVaga(chip.dataset.vaga);
});

// A escolha de uma vaga: lista do que existe neste PC, ou um campo de texto.
let vagaEscolhendo = null;
function abrirEscolhaVaga(id) {
  vagaEscolhendo = id;
  desenharEscolhaVaga();
  const dlg = $('dlg-vaga');
  if (!dlg.open) dlg.showModal();
}
function desenharEscolhaVaga() {
  if (!PL || !vagaEscolhendo) return;
  const v = PL.vagas.find(x => x.id === vagaEscolhendo);
  if (!v) return;
  const ref = PL.plano.vagas[v.id] || '', p = D ? D.painel : {}, o = D ? D.operador : {};
  $('vaga-titulo').textContent = v.rotulo;
  $('vaga-limpar').hidden = !ref;
  const opcao = (valor, nome, det, icone) => '<li><button type="button" class="escolha' + (valor === ref ? ' atual' : '') + '" data-escolha="' + esc(valor) + '">' +
    (icone || '') + '<span class="nome">' + esc(nome) + '</span>' + (det ? '<small>' + esc(det) + '</small>' : '') + '</button></li>';
  let h = '';
  if (v.tipo === 'video' || v.tipo === 'imagem') {
    // Um pedido so: espera o que ja esta em andamento; se falhar, o erro aparece (sem repetir).
    if (MIDIA === null) { buscarMidia().then(desenharEscolhaVaga); h = '<p class="nota">Lendo a pasta de mídia do Holyrics…</p>'; }
    else {
      const lista = (v.tipo === 'video' ? MIDIA.videos : MIDIA.imagens) || [];
      h = (MIDIA.erro ? '<p class="nota">' + esc(MIDIA.erro) + '</p>' : '') + (lista.length
        ? '<ul class="lista-escolha">' + lista.map(x => opcao(v.tipo + ':' + x.ref, x.nome, x.ref.includes('/') ? x.ref.split('/')[0] : '', IC_PLANO[v.tipo])).join('') + '</ul>'
        : '<p class="nota">Nenhum' + (v.tipo === 'video' ? ' vídeo' : 'a imagem') + ' na pasta de mídia do Holyrics.</p>');
    }
  } else if (v.tipo === 'luz') {
    const cenas = ((p.luz || {}).cenas || []).filter(c => !c.oculta && !c.teatro);
    h = cenas.length ? '<ul class="lista-escolha">' + cenas.map(c => opcao(c.id, c.nome, '', IC_PLANO.luz)).join('') + '</ul>' : '<p class="nota">A luz está desligada neste PC.</p>';
  } else if (v.tipo === 'slides') {
    const pastas = o.pastas_palavra || [];
    h = pastas.length ? '<ul class="lista-escolha">' + pastas.map(x => opcao(x.nome, x.nome, x.imagens + ' imagens', IC.pasta)).join('') + '</ul>'
      : '<p class="nota">Nenhuma pasta com “Palavra” ou “Pregação” no nome entre as imagens do Holyrics.</p>';
  } else {
    h = '<div class="vaga-texto"><input id="vaga-valor" value="' + esc(ref) + '" maxlength="300" placeholder="' +
      (v.tipo === 'playlist' ? 'https://open.spotify.com/playlist/…' : 'ex.: Rm 8:28; Sl 23') + '" aria-label="' + esc(v.rotulo) + '">' +
      '<button type="button" class="bt forte" id="vaga-salvar">Salvar</button></div>';
  }
  $('vaga-corpo').innerHTML = h;
}
async function escolherVaga(ref) {
  const id = vagaEscolhendo;
  const r = await agirPlano({tipo: 'plano_vaga', vaga: id, ref});
  if (r && !r.erro) $('dlg-vaga').close();
}
$('vaga-corpo').addEventListener('click', ev => {
  const b = ev.target.closest('[data-escolha]');
  if (b) { escolherVaga(b.dataset.escolha); return; }
  if (ev.target.closest('#vaga-salvar')) escolherVaga($('vaga-valor').value.trim());
});
$('vaga-corpo').addEventListener('keydown', ev => {
  if (ev.key === 'Enter' && ev.target.id === 'vaga-valor') { ev.preventDefault(); escolherVaga(ev.target.value.trim()); }
});
$('vaga-limpar').addEventListener('click', () => escolherVaga(''));
$('dlg-vaga').addEventListener('close', () => { vagaEscolhendo = null; });

function ctxPreparacao(p, o) {
  const t = p.transmissao, c = o.canal;
  let h = '<div class="grupo-checa">';
  h += checa(t ? 'ok' : 'falha', 'OBS', t ? 'conectado. Câmera ou som travado a Ponte reativa sozinha; a chave de fenda no topo força agora.' : 'não responde. O notebook está ligado, com o OBS aberto?');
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
  const f = o.fonte_culto || {};
  if (f.fonte === 'cultos') {
    const hoje = new Date().toLocaleDateString('sv-SE');
    const deHoje = f.culto && String(f.culto.data || '').slice(0, 10) === hoje;
    h += checa(deHoje ? 'ok' : (f.erro && !f.culto ? 'falha' : 'atencao'), 'Culto no ChurchManager',
      deHoje ? (f.culto.nome || 'culto de hoje') + ' — músicas e Palavra carregadas'
        : (f.culto ? 'o carregado é de ' + String(f.culto.data || '').slice(0, 10).split('-').reverse().join('/') + ', não de hoje'
          : (f.erro ? 'não deu para ler: ' + f.erro : 'nenhum culto de hoje cadastrado: Louvor e Palavra ficam vazios')),
      '<a class="bt peq" href="/conteudo">Escolher culto</a>');
  }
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

// Por que o louvor/palavra veio vazio: sem culto cadastrado no ChurchManager,
// erro ao ler, ou fonte local. Texto para o operador saber o que fazer.
function motivoSemCulto(o, oque) {
  const f = (o && o.fonte_culto) || {};
  if (f.fonte !== 'cultos') return '';
  if (f.erro && !f.culto) return '<p class="aviso-ctx">Não deu para ler o ChurchManager: ' + esc(f.erro) + '. ' + oque + ' aparece assim que a internet voltar.</p>';
  if (!f.culto) return '<p class="aviso-ctx"><strong>Nenhum culto de hoje no ChurchManager.</strong> Cadastre o culto de hoje em Cultos (no ChurchManager), com as músicas e a Palavra; ' +
    'a Ponte puxa sozinha em até 5 minutos, ou escolha o culto em <a href="/conteudo">Conteúdo</a>.</p>';
  const hoje = new Date().toLocaleDateString('sv-SE');
  if (f.culto.data && String(f.culto.data).slice(0, 10) !== hoje) return '<p class="aviso-ctx">O culto carregado é de ' +
    esc(String(f.culto.data).slice(0, 10).split('-').reverse().join('/')) + ' (' + esc(f.culto.nome || '') + '), não de hoje. Se hoje tem culto, cadastre-o no ChurchManager ou escolha em <a href="/conteudo">Conteúdo</a>.</p>';
  return '';
}

// A lista de musicas do Holyrics (a coluna "Letras" da direita dele). Entra no
// Louvor sempre, e e o que sobra quando o ChurchManager nao tem culto de hoje.
let LH = null, lhEm = 0, lhBuscando = false;
async function buscarListaHolyrics() {
  if (lhBuscando) return;
  lhBuscando = true;
  try {
    const r = await fetch('/api/letras/lista', {cache: 'no-store'});
    const j = await r.json();
    LH = r.ok ? (j.musicas || []) : {erro: j.erro || 'o Holyrics não respondeu'};
  } catch (e) { LH = {erro: 'sem resposta da Ponte'}; }
  lhEm = Date.now(); lhBuscando = false;
  if (D) desenhar();
}
setInterval(() => { if (D && abaAtual(D.operador) === 'hoje' && Date.now() - lhEm > 10000) buscarListaHolyrics(); }, 1000);

function htmlListaHolyrics(musicasDoDia) {
  if (LH === null) { buscarListaHolyrics(); return '<p class="nota" style="margin-top:10px">Lendo a lista do Holyrics…</p>'; }
  if (!Array.isArray(LH)) return '<p class="nota" style="margin-top:10px">Lista do Holyrics: ' + esc(LH.erro) + '</p>';
  const ja = new Set(musicasDoDia.map(m => String(m.holyrics_id || '')).filter(Boolean));
  const lista = LH.filter(m => !ja.has(String(m.id)));
  if (!lista.length) return musicasDoDia.length ? '' : '<p class="vazio-ctx">A lista do Holyrics também está vazia.</p>';
  return '<div class="titulo-area sub-hoje">Lista do Holyrics · ' + lista.length + '</div><ul class="lista">' +
    lista.map((m, n) => {
      const d = {k: 'musica', hid: String(m.id), titulo: m.titulo};
      return '<li class="item item-previa' + (ehPrevia(d) ? ' em-previa' : '') + '"' + attrPrevia(d) + '><span class="ord">' + (n + 1) + '</span><span class="nome">' + esc(m.titulo) + '</span>' + olho(d) +
      '<button type="button" class="bt peq bt-ic" data-letra-editar="' + esc(m.id) + '" data-tit="' + esc(m.titulo) + '"' + ic('Editar letra') + '>' + IC.lapis + '</button>' +
      botao(IC.play, {tipo: 'musica', holyrics_id: m.id, titulo: m.titulo}, 'peq forte bt-ic', ic('Projetar')) + '</li>';
    }).join('') + '</ul>';
}

// As pastas de imagens do Holyrics com os slides do pregador ("Pregação",
// "Palavra"...): um play abre a pasta no telão e Avançar/Voltar passam (06/12/2026).
function htmlPastasDaPalavra(o) {
  const pastas = o.pastas_palavra || [];
  if (!pastas.length) return '<p class="nota" title="Ponha as imagens do pregador numa pasta “Pregação” nas imagens do Holyrics, ou cadastre a Palavra no ChurchManager.">Sem slides da Palavra hoje. Versículo: digite na busca.</p>';
  return '<ul class="lista">' + pastas.map(x => {
    const d = {k: 'pasta', ref: x.nome};
    return '<li class="item item-previa' + (ehPrevia(d) ? ' em-previa' : '') + '"' + attrPrevia(d) + '><span class="nome">' + esc(x.nome) + '</span><span class="det">' + x.imagens + ' imagens</span>' +
      olho(d) + botao(IC.play, {tipo: 'pasta_palavra', pasta: x.nome}, 'peq forte bt-ic', ic('Abrir no telão')) + '</li>';
  }).join('') + '</ul>';
}

// "Hoje": o culto numa lista so, em blocos na ordem do culto. O aviso de "sem
// culto no ChurchManager" aparece uma vez, em cima.
// Compacto (06/12/2026): o aviso vira uma linha (o texto inteiro no title), as
// linhas sao baixas e Nova letra / acervo viram icones no titulo do Louvor, para
// a Palavra aparecer sem rolar.
function motivoCurto(o) {
  const longo = motivoSemCulto(o, 'O louvor e a Palavra');
  if (!longo) return '';
  const texto = longo.replace(/<[^>]+>/g, '');
  const f = (o && o.fonte_culto) || {};
  const curto = f.erro && !f.culto ? 'Sem contato com o ChurchManager' : (!f.culto ? 'Nenhum culto de hoje no ChurchManager' : 'O culto carregado não é de hoje');
  return '<p class="aviso-ctx curto" title="' + esc(texto) + '">' + curto + ' · <a href="/conteudo">escolher culto</a></p>';
}
function ctxHoje(p, o) {
  const semAviso = Object.assign({}, o, {fonte_culto: null});
  let h = '<div class="hoje">' + motivoCurto(o);
  h += '<div class="titulo-area secao-hoje cab-secao">Louvor<span class="cab-bts">' +
    '<button type="button" class="bt peq bt-ic" data-letra-nova=""' + ic('Nova letra') + '>' + IC.novo + '</button>' +
    '<button type="button" class="bt peq bt-ic" data-letra-acervo' + ic('Editar letra do acervo') + '>' + IC.lapis + '</button></span></div>' +
    ctxLouvor(p, semAviso, true);
  const w = p.palavra;
  h += '<div class="titulo-area secao-hoje">Palavra</div>' + (w && w.ativa ? ctxPalavra(p, semAviso) : htmlPastasDaPalavra(o));
  const L = o.lista || {itens: []};
  if (L.itens.length) h += '<div class="titulo-area secao-hoje">Lista do culto</div>' + ctxLista(o);
  return h + '</div>';
}

function ctxLouvor(p, o, compacto) {
  const musicas = (C && C.musicas) || [];
  const atual = p.louvor && p.louvor.musica ? p.louvor.musica.id : null;
  let criar = '<div class="linha-botoes" style="margin-top:8px"><button type="button" class="bt peq" data-letra-nova="">+ Nova letra</button>' +
    '<button type="button" class="bt peq" data-letra-acervo>Editar letra do acervo…</button></div>';
  if (compacto) criar = '';
  const motivo = motivoSemCulto(o, 'O louvor');
  if (!musicas.length) {
    const doHolyrics = htmlListaHolyrics([]);
    return (doHolyrics.includes('class="lista"') ? '' : motivo) + doHolyrics + criar;
  }
  const dDe = m => ({k: 'musica', hid: m.holyrics_id ? String(m.holyrics_id) : null, do_dia: m.id, titulo: m.titulo});
  return '<ul class="lista">' + musicas.map((m, n) => '<li class="item item-previa' + (m.id === atual ? ' atual' : '') + (ehPrevia(dDe(m)) ? ' em-previa' : '') + '"' + attrPrevia(dDe(m)) + '>' +
    '<span class="ord">' + (n + 1) + '</span><span class="nome">' + esc(m.titulo) + '</span>' +
    (m.tom ? '<span class="det">' + esc(m.tom) + '</span>' : '') +
    (m.id === atual ? '<span class="marca-ar">NO TELÃO</span>' : '') +
    (m.holyrics_id ? olho(dDe(m)) + '<button type="button" class="bt peq bt-ic" data-letra-editar="' + esc(m.holyrics_id) + '" data-tit="' + esc(m.titulo) + '"' + ic('Editar letra') + '>' + IC.lapis + '</button>' +
      botao(m.id === atual ? IC.inicio : IC.play, {tipo: 'musica', do_dia: m.id}, 'peq bt-ic' + (m.id === atual ? '' : ' forte'), ic(m.id === atual ? 'Do início' : 'Projetar'))
      : '<button type="button" class="bt peq forte bt-ic" data-letra-nova="' + esc(m.titulo) + '" title="Criar letra (ainda não tem no Holyrics)" aria-label="Criar letra">' + IC.novo + '</button>') +
    '</li>').join('') + '</ul>' + htmlListaHolyrics(musicas) + criar;
}

function ctxPalavra(p, o) {
  const w = p.palavra;
  const slides = (C && C.palavra) || [];
  if (!w || !w.ativa) return motivoSemCulto(o, 'A Palavra') + '<p class="vazio-ctx">Sem slides da Palavra para hoje. Versículos: digite na busca (ex.: Rm 8:28).</p>';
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
      (atual ? '<span class="marca-ar">NO TELÃO</span>' : botao(IC.play, {tipo: 'palavra_slide', para: n}, 'peq bt-ic', ic('Mostrar no telão'))) + '</li>';
  }).join('') + '</ul>';
  if (w.aviso) h += '<p class="nota" style="margin-top:8px">' + esc(w.aviso) + '</p>';
  return h;
}

// O item da lista do culto como previa (musica, imagem, video, apresentacao).
function previaDoItem(it) {
  const ref = it.ref;
  if (it.tipo === 'musica' && ref) return {k: 'musica', hid: String(ref), titulo: it.titulo, uid: it.uid};
  if ((it.tipo === 'imagem' || it.tipo === 'video') && typeof ref === 'string' && ref) return {k: it.tipo, ref, titulo: it.titulo, uid: it.uid};
  if (it.tipo === 'apresentacao' && ref && (ref.arquivos || []).length) return {k: 'apres', arquivos: ref.arquivos, titulo: it.titulo, uid: it.uid};
  return null;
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
    const d = previaDoItem(it);
    return '<li class="item' + (atual ? ' atual' : '') + (d ? ' item-previa' + (ehPrevia(d) ? ' em-previa' : '') : '') + '"' + (d ? attrPrevia(d) : '') + '><span class="ord">' + (n + 1) + '</span>' +
      '<span class="det" style="width:80px">' + (ROTULO_ITEM[it.tipo] || it.tipo) + '</span><span class="nome">' + esc(it.titulo) + '</span>' + extra + (d ? olho(d) : '') +
      (atual ? '<span class="marca-ar">ÚLTIMO</span>' : '') + botao(atual ? IC.inicio : IC.play, {tipo: 'lista_projetar', uid: it.uid}, 'peq bt-ic' + (atual ? '' : ' forte'), ic(atual ? 'De novo' : 'Projetar')) + '</li>';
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

const semAcento = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function ctxOfertorio(p) {
  const al = p.telao && p.telao.alerta;
  const mostrando = al && al.mostrando;
  // Sem o estado do alerta (Holyrics antigo ou token sem permissao), os dois
  // botoes ficam: tirar o Pix nunca pode depender de a Ponte saber que ele esta la.
  const sabe = !!al, sem = !p.telao ? ' disabled' : '';
  const bts = sabe ? botao(mostrando ? 'Tirar Pix' : 'Mostrar Pix', {tipo: 'pix', ligar: !mostrando}, mostrando ? 'peq forte' : 'peq forte', sem)
    : botao('Mostrar Pix', {tipo: 'pix', ligar: true}, 'peq forte', sem) + botao('Tirar Pix', {tipo: 'pix', ligar: false}, 'peq', sem);
  let h = '<div class="grupo-checa">' + checa(mostrando ? 'ok' : (sabe ? 'neutro' : 'atencao'), 'Pix no telão',
    mostrando ? 'aparecendo para o público' : (!sabe ? 'o Holyrics não diz se está aparecendo' : (!al.tem_texto ? 'o alerta do Holyrics está vazio' : 'escondido')), bts) + '</div>';
  // A cena do OBS do ofertorio: as que tem "ofert", "dizimo" ou "oferta" no nome primeiro.
  const cenas = (D.operador.cenas_obs || []);
  const doOfertorio = cenas.filter(c => /ofert|dizim/.test(semAcento(c.id + ' ' + c.nome)));
  h += '<div class="titulo-area" style="margin:14px 0 6px">Câmera (OBS) · ' + (modoCamera === 'previa' ? 'vai para a prévia' : 'vai direto ao ar') + '</div>';
  if (!p.transmissao) return h + '<p class="nota">O OBS não responde.</p>';
  if (!cenas.length) return h + '<p class="nota">O OBS não tem cenas.</p>';
  const resto = cenas.filter(c => !doOfertorio.includes(c));
  h += '<div class="fila">' + doOfertorio.map(htmlCena).join('') + (doOfertorio.length ? '<span class="separa"></span>' : '') + resto.map(htmlCena).join('') + '</div>';
  if (!doOfertorio.length) h += '<p class="nota" style="margin-top:6px">Nenhuma cena com “Ofertório” no nome. Crie uma no OBS para ela aparecer primeiro aqui.</p>';
  return h;
}

// Avisos: texto digitado na hora ou pre-set salvo, para o palco (retorno)
// ou para o telao (publico). O rascunho fica na tela: redesenhar nao apaga.
let avisoDestino = lembrar('aviso_destino', 'telao');
const NOME_DESTINO = {palco: 'Palco (retorno)', telao: 'Telão (público)'};
// A agenda da semana direto no projetor: a Ponte abre a pagina em tela cheia
// no monitor escolhido (sem a pergunta do Holyrics nem o navegador atras).
let AG = null, agBuscando = false;
async function buscarTelasDaAgenda() {
  if (agBuscando) return;
  agBuscando = true;
  try { const r = await fetch('/api/agenda/telas', {cache: 'no-store'}); AG = await r.json(); if (!r.ok) AG = {erro: AG.erro || 'não deu certo', telas: []}; }
  catch (e) { AG = {erro: 'sem resposta da Ponte', telas: []}; }
  agBuscando = false;
  if (D) desenhar();
}
function htmlAgenda() {
  const ag = D.operador.agenda;
  if (!ag) return '';
  if (AG === null) buscarTelasDaAgenda();
  const telas = (AG && AG.telas) || [];
  const escolhida = ag.tela || (telas.find(t => !t.principal) || {}).nome || '';
  const opcoes = telas.map(t => '<option value="' + esc(t.nome) + '"' + (t.nome === escolhida ? ' selected' : '') + '>' +
    esc((t.monitor || t.nome) + ' · ' + t.largura + 'x' + t.altura + (t.principal ? ' (principal)' : '')) + '</option>').join('');
  return '<div class="aviso-novo" style="margin-bottom:12px"><div class="cab"><span class="titulo-area">Agenda da semana no projetor</span>' +
    (ag.aberta ? '<span class="marca-ar">NO PROJETOR</span>' : '') + '</div>' +
    '<div class="linha-botoes">' + (telas.length ? '<select id="agenda-tela" class="bt peq" title="Em qual tela abrir">' + opcoes + '</select>' :
      '<span class="nota">' + esc(AG && AG.erro ? AG.erro : 'lendo as telas…') + '</span>') +
    '<button type="button" class="bt peq forte" data-agenda-abrir>' + (ag.aberta ? 'Abrir de novo' : 'Abrir no projetor') + '</button>' +
    (ag.aberta ? botao('Tirar', {tipo: 'agenda_projetor', ligar: false}, 'peq') : '') + '</div>' +
    '<p class="nota">Abre ' + esc(ag.url.replace(/^https?:\/\//, '')) + ' em tela cheia direto no projetor, sem passar pelo Holyrics.</p></div>';
}
document.addEventListener('click', ev => {
  if (!ev.target.closest('[data-agenda-abrir]')) return;
  const sel = $('agenda-tela');
  agir({tipo: 'agenda_projetor', ligar: true, tela: sel ? sel.value : ''}, ev.target.closest('button'));
});

function ctxAvisos(p) {
  const recados = p.recados || [], salvos = D.operador.avisos || [];
  let h = htmlAgenda() + '<div class="aviso-novo">' +
    '<div class="cab"><span class="titulo-area">Escrever aviso</span><div class="alternar" role="radiogroup" aria-label="Onde o aviso aparece">' +
    ['telao', 'palco'].map(d => '<button type="button" role="radio" data-aviso-destino="' + d + '" aria-checked="' + (avisoDestino === d) + '">' + NOME_DESTINO[d] + '</button>').join('') +
    '</div></div>' +
    '<textarea id="aviso-texto" rows="2" maxlength="240" placeholder="' + (avisoDestino === 'palco' ? 'Ex.: FALTAM 5 MINUTOS' : 'Ex.: Culto de jovens sábado às 19h') + '"></textarea>' +
    '<div class="linha-botoes"><button type="button" class="bt peq forte" data-aviso-mostrar>' + (avisoDestino === 'palco' ? 'Mandar ao palco' : 'Mostrar no telão') + '</button>' +
    '<button type="button" class="bt peq" data-aviso-salvar>Salvar como pré-set…</button><span style="flex:1"></span>' +
    (avisoDestino === 'palco' ? botao('Limpar recado do palco', {tipo: 'aviso_limpar_palco'}, 'peq') : botao('Tirar aviso do telão', {tipo: 'aviso_tirar_telao'}, 'peq')) + '</div></div>';
  h += '<div class="titulo-area" style="margin:14px 0 6px">Pré-sets</div>';
  if (!salvos.length && !recados.length) h += '<p class="nota">Nenhum ainda. Escreva acima e toque em “Salvar como pré-set”.</p>';
  h += '<p class="nota">Dica: escreva um campo entre chaves, como <b>{nome}</b> ou <b>{placa}</b> (“O carro {modelo} placa {placa} está com o farol aceso”). Ao usar o pré-set, a Ponte pergunta o valor.</p>';
  h += '<div class="presets">' + salvos.map(a => '<span class="preset"><button type="button" class="bt peq" data-a="' + acao({tipo: 'aviso', preset: a.id}) + '" title="' +
      esc(a.texto) + '"><span class="dest">' + (a.destino === 'palco' ? 'PALCO' : 'TELÃO') + '</span>' + esc(a.nome) + '</button>' +
      '<button type="button" class="bt peq x" data-aviso-apagar="' + esc(a.id) + '" title="Apagar este pré-set" aria-label="Apagar ' + esc(a.nome) + '">×</button></span>').join('') +
    recados.map(r => botao('<span class="dest">PALCO</span>' + esc(r.nome), {tipo: 'recado', id: r.id}, 'peq', ' title="Recado do config.yaml"')).join('') + '</div>';
  h += '<p class="nota" style="margin-top:10px">Palco: só o retorno do palco vê. Telão: o público vê. Mídia dos avisos: pela busca ou pelo Holyrics.</p>';
  return h;
}
let avisoRascunho = '';
document.addEventListener('input', ev => { if (ev.target.id === 'aviso-texto') avisoRascunho = ev.target.value; });
document.addEventListener('click', async ev => {
  const d = ev.target.closest('[data-aviso-destino]');
  if (d) { avisoDestino = d.dataset.avisoDestino; guardar('aviso_destino', avisoDestino); contextoHtml = ''; desenhar(); return; }
  if (ev.target.closest('[data-aviso-mostrar]')) {
    const texto = avisoRascunho.trim();
    if (!texto) { mostrarUltima('Escreva o aviso antes', false); $('aviso-texto').focus(); return; }
    agir({tipo: 'aviso', texto, destino: avisoDestino}, ev.target.closest('button'));
    return;
  }
  if (ev.target.closest('[data-aviso-salvar]')) {
    const texto = avisoRascunho.trim();
    if (!texto) { mostrarUltima('Escreva o aviso antes de salvar', false); $('aviso-texto').focus(); return; }
    const nome = prompt('Nome do pré-set (' + NOME_DESTINO[avisoDestino] + '):', texto.split('\n')[0].slice(0, 40));
    if (nome && nome.trim()) agir({tipo: 'aviso_salvar', nome: nome.trim(), texto, destino: avisoDestino});
    return;
  }
  const ap = ev.target.closest('[data-aviso-apagar]');
  if (ap) {
    const a = (D.operador.avisos || []).find(x => x.id === ap.dataset.avisoApagar);
    if (a && await perguntar({titulo: 'Apagar o pré-set?', texto: a.nome + '\n\n' + a.texto, sim: 'Apagar'})) agir({tipo: 'aviso_apagar', preset: a.id}, ap);
  }
});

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

// Um botao de cena do OBS (usado na Transmissao e no Ofertorio).
function htmlCena(c) {
  // Bolinha: vermelha = no ar, verde = na previa (06/12/2026: sem as etiquetas grandes).
  const tag = c.no_ar ? '<span class="bola-cena ar" title="no ar"></span>' : (c.previa ? '<span class="bola-cena pre" title="na prévia"></span>' : '<span class="bola-cena"></span>');
  return '<button type="button" class="cena' + (c.no_ar ? ' no-ar' : '') + (c.previa ? ' previa' : '') + '" data-a="' +
    acao({tipo: 'obs_cena', cena: c.id, destino: modoCamera}) + '" title="' + esc((c.nome || c.id) + (c.audio ? ' · áudio: ' + c.audio : '')) + '"' +
    (c.no_ar && modoCamera === 'ar' ? ' disabled' : '') + '>' + tag + '<span class="nome-cena">' + esc(c.nome || c.id) + '</span>' +
    (c.audio ? '<span class="aud" aria-hidden="true">♪</span>' : '') + '</button>';
}

let txAntes = '';
function desenharTransmissao(p, o) {
  const t = p.transmissao;
  const cenas = o.cenas_obs || [];
  let cenasH = !t ? '<p class="nota">O OBS não responde. Trocar câmera e gravar ficam travados até ele voltar.</p>' :
    cenas.map(c => htmlCena(c)).join('');
  if (t && modoCamera === 'previa' && !o.modo_estudio) cenasH += '<p class="nota aviso-cenas">O Modo Estúdio do OBS está desligado: a prévia não funciona.</p>';
  const previa = cenas.find(c => c.previa);
  const cortarH = modoCamera === 'previa' && t ?
    // So o icone, entre as duas imagens (06/12/2026); o nome vai no title.
    botao('<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h12M13 6l6 6-6 6"/></svg>', {tipo: 'obs_cortar'}, 'ar bt-cortar',
      (previa ? ' title="Pôr no ar: ' + esc(previa.nome) + '" aria-label="Pôr no ar: ' + esc(previa.nome) + '"'
        : ' disabled title="Escolha uma cena para a prévia" aria-label="Escolha uma cena para a prévia"')) : '';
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
    // Botao grande de transicao (06/12/2026): a previa vai para o ar com a
    // transicao do OBS. Fica no espaco que sobrava embaixo do YouTube.
    if (modoCamera === 'previa') {
      const noAr = cenas.find(c => c.no_ar);
      const igual = previa && noAr && previa.id === noAr.id;
      saidas += botao('<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h13M13 6l6 6-6 6"/></svg><span>' +
        (!previa ? 'Escolha uma cena na prévia' : (igual ? 'Prévia igual ao ar' : 'Transição: <b>' + esc(previa.nome || previa.id) + '</b> no ar')) + '</span>',
        {tipo: 'obs_cortar'}, 'bt-transicao' + (previa && !igual ? ' pronta' : ''),
        (!previa || igual ? ' disabled' : '') + ' title="Passa a prévia para o ar com a transição do OBS"');
    }
    // CAMERA PTZ seguindo o pastor (19/12/2026). Liga e desliga; vem desligada
    // e nao religa sozinha ao reiniciar (no teatro nao pode). Detalhes em /camera.
    const cam = t.camera;
    if (cam) {
      const ligada = cam.estado !== 'desligado';
      const val = {desligado: 'desligada', ninguem: 'procurando', seguindo: 'seguindo', perdido: 'perdeu a pessoa',
        pausado: 'joystick: esperando', erro: 'com problema'}[cam.estado] || cam.estado;
      const sub = cam.estado === 'erro' ? esc(cam.motivo || '') : '<a href="/camera" target="_blank" rel="noopener">abrir a câmera</a>';
      saidas += '<div class="saida' + (ligada ? ' ativa-cam' : '') + '"><div class="topo-s"><span class="rot">Seguir o pastor</span><span class="val">' +
        esc(val) + '</span></div><div class="sub">' + sub + '</div>' +
        botao(ligada ? 'Parar' : 'Seguir', {tipo: 'camera_seguir', ligar: !ligada}, ligada ? '' : 'forte',
          ' title="' + (ligada ? 'A câmera para de seguir e fica onde está' : 'A câmera PTZ segue quem estiver mais perto do centro da imagem') + '"') + '</div>';
    }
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
// A previa (Modo Estudio) segue o mesmo botao, num fluxo proprio.
let fluxoDesde = 0, previaDesde = 0, previaCena = null;
function cuidarDaPrevia(ativa) {
  const img = $('imagem-previa'), o = D && D.operador;
  const previa = o && (o.cenas_obs || []).find(c => c.previa);
  $('previa-vazia').textContent = !o || !o.modo_estudio ? 'Prévia: ligue o Modo Estúdio no OBS' :
    (previa ? (ativa ? 'Carregando…' : 'Imagem desligada') : 'Prévia igual ao ar');
  const cena = ativa && previa ? previa.id : null;
  if (!cena) {
    if (previaDesde) { img.removeAttribute('src'); img.hidden = true; previaDesde = 0; previaCena = null; }
    return;
  }
  if (previaDesde && previaCena === cena && Date.now() - previaDesde < 280000) return;
  previaDesde = Date.now(); previaCena = cena;
  img.src = '/api/painel/video-previa?t=' + previaDesde;
}
$('imagem-previa').addEventListener('load', () => { $('imagem-previa').hidden = false; });
$('imagem-previa').addEventListener('error', () => { $('imagem-previa').hidden = true; previaDesde = Date.now() - 277000; });

function cuidarDaImagem() {
  const img = $('imagem-obs'), bt = $('bt-imagem');
  const p = D && D.painel;
  const disponivel = p && p.transmissao && p.imagem && p.imagem.disponivel;
  const ativa = disponivel && p.imagem.ativa && !document.hidden;
  cuidarDaPrevia(ativa);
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

let luzAntes = '', luzNoPalco = null;
// Culto ou Teatro (19/12/2026): as cenas marcadas do teatro so aparecem na aba Teatro.
let luzVisao = localStorage.getItem('ponte-luz-visao') === 'teatro' ? 'teatro' : 'culto';
function desenharLuz(p, o) {
  const l = p.luz;
  let h;
  if (!l) h = '<p class="nota">A luz está desligada neste PC (luzes.driver: nenhum).</p>';
  else {
    // Escondidas (Organizar) nao aparecem, a nao ser a que esta no ar agora.
    const doTeatro = (l.cenas || []).filter(c => c.teatro).length;
    const visao = doTeatro ? luzVisao : 'culto';
    const vis = (l.cenas || []).filter(c => (!c.oculta && !!c.teatro === (visao === 'teatro')) || l.cena === c.id);
    const abas = doTeatro ? '<span class="luz-visao" role="group" aria-label="Cenas do culto ou do teatro">' +
      '<button type="button" data-luz-visao="culto" aria-pressed="' + (visao === 'culto') + '" title="Cenas do culto">Culto</button>' +
      '<button type="button" data-luz-visao="teatro" aria-pressed="' + (visao === 'teatro') + '" title="Cenas da apresentação (teatro)">Teatro · ' + doTeatro + '</button></span>' : '';
    h = '<div class="luz-rot luz-rot-linha">Altar · cena' + abas + '</div><div class="luz-cenas" role="group" aria-label="Cenas de luz">' + vis.map(c => {
      const cores = coresDaCena(o, c).slice(0, 6);
      return '<button type="button" class="luz-card' + (l.cena === c.id ? ' atual' : '') + '" data-a="' + acao({tipo: 'luz_cena', cena: c.id}) + '"' +
        (l.cena === c.id ? ' aria-current="true"' : '') + '><span class="amostra">' +
        cores.map(cor => '<span style="background:' + esc(typeof cor === 'string' ? cor : (cor.cor || '#333')) + '"></span>').join('') +
        '</span><span class="rot">' + esc(c.nome) + '</span></button>';
    }).join('') + '</div>';
    if (!vis.length) h += '<p class="nota">' + (visao === 'teatro' ? 'Nenhuma cena do teatro à mostra.' : 'Todas as cenas estão escondidas. Use a engrenagem para mostrar.') + '</p>';
  }
  h += htmlAjustesDeLuz(p, o);
  if (h !== luzAntes) { luzAntes = h; $('luzes').innerHTML = h; }
  // "Apagar o altar" (20/12/2026): longe das cenas, no pe, e continua pedindo o Sim.
  const pe = l ? '<button type="button" class="bt-apagar-altar' + (l.cena === 'apagar' ? ' atual' : '') + '" data-a="' + acao({tipo: 'luz_apagar'}) +
    '" title="Apagar toda a luz do altar (pede confirmação)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v8M6.3 7.5a8 8 0 1 0 11.4 0"/></svg>' +
    (l.cena === 'apagar' ? 'Altar apagado' : 'Apagar o altar') + '</button>' : '';
  if ($('luz-pe').innerHTML !== pe) $('luz-pe').innerHTML = pe;
  if (l && l.cena !== luzNoPalco) { luzNoPalco = l.cena; desenharDetalhesDaLuz(); }
  const aj = o.luz_ajustes || {};
  const cenaId = aj.ajustado ? aj.cena : l && l.cena;
  // Interruptor "Fixa" (os momentos nao trocam a luz).
  const fx = '<button type="button" class="interruptor" role="switch" id="bt-luz-fixa" aria-checked="' + !!o.luz_fixa + '" data-a="' + acao({tipo: 'luz_fixa', ligar: !o.luz_fixa}) +
    '" title="' + (o.luz_fixa ? 'Ligada: os momentos não trocam a luz; troque na mão aqui.' : 'Desligada: cada momento troca a luz como configurado.') + '">Fixa<i></i></button>';
  if ($('luz-fixa-slot').innerHTML !== fx) $('luz-fixa-slot').innerHTML = l ? fx : '';
  $('bt-ajustes').setAttribute('aria-pressed', String(ajustesAbertos));
  $('bt-ajustes').hidden = $('bt-luz-organizar').hidden = !l;
  const nomeCena = cenaId ? (cenaId === 'apagar' ? 'Apagada' : ((l.cenas || []).find(c => c.id === cenaId) || {nome: cenaId}).nome) : '—';
  const mov = l && l.modo && l.modo !== 'parado' ? l.modo.split('+').map(id => ((l.modos || []).find(m => m.id === id) || {nome: id}).nome).join(' + ') : 'Parado';
  $('luz-nota').textContent = l ? nomeCena + (aj.ajustado ? ' (ajustada)' : '') + ' · ' + mov : '';
  $('luz-nota').title = l ? 'Enviado para a luz, sem confirmação física: confira no palco.' : '';
  if ($('dlg-luz-org') && $('dlg-luz-org').open) desenharOrganizarLuz();
}

// Beam e luzes do templo no painel (20/12/2026): so o estado e o gesto do dia
// (fechar o beam, acender/apagar o templo). Abrir o beam e mexer nele continua
// em /beam, com as travas de la (area, zonas, lampada).
const luzExtras = {beam: null, templo: null, html: '', ocupado: false};
async function lerJson(url) {
  try { const r = await fetch(url, {cache: 'no-store'}); return r.ok ? await r.json() : null; } catch (e) { return null; }
}
async function consultarLuzExtras() {
  const [beam, templo] = await Promise.all([lerJson('/api/beam'), lerJson('/api/luzes-templo')]);
  luzExtras.beam = beam && !beam.erro ? beam : null;
  luzExtras.templo = templo && !templo.erro && (templo.luzes || []).length ? templo : null;
  desenharLuzExtras();
}
function desenharLuzExtras() {
  const b = luzExtras.beam, t = luzExtras.templo, trava = luzExtras.ocupado ? ' disabled' : '';
  let h = '';
  if (b) {
    const est = !b.ligado ? 'desligado' : b.aberto ? 'aberto' + (b.efeito ? ' · ' + (((b.efeitos || []).find(e => e.id === b.efeito) || {}).nome || '') : '') : 'fechado';
    h += '<div class="luz-tile" data-on="' + (b.ligado && b.aberto ? '1' : '0') + '"><span class="cresce"><b>Beam</b><small>' + esc(est) + '</small></span>' +
      (b.ligado && b.aberto
        ? '<button type="button" class="luz-bt" data-beam="fechar"' + trava + ' title="Fechar o feixe do beam">Fechar</button>'
        : '<a class="luz-bt" href="/beam" title="Abrir o beam: posição, cor e efeitos, com as travas de segurança">Abrir</a>') + '</div>';
  }
  if (t) {
    const ls = t.luzes.filter(x => x.configurada !== false);
    const acesas = ls.filter(x => x.ligada).length;
    const fora = ls.filter(x => x.online === false || x.erro).length;
    const est = acesas + ' de ' + ls.length + ' acesas' + (fora ? ' · ' + fora + ' sem resposta' : '');
    h += '<div class="luz-tile" data-on="' + (acesas ? '1' : '0') + '"><span class="cresce"><b>Templo</b><small>' + esc(est) + '</small></span>' +
      '<button type="button" class="luz-bt" data-templo="' + (acesas ? 'apagar' : 'acender') + '"' + trava + ' title="' +
      (acesas ? 'Apagar todas as luzes do templo (pede confirmação)' : 'Acender todas as luzes do templo') + '">' + (acesas ? 'Apagar' : 'Acender') + '</button>' +
      '<a class="luz-bt so-ic" href="/luzes-templo" title="Luzes do templo: uma a uma, grupos e cenas" aria-label="Abrir as luzes do templo"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></a></div>';
  }
  const el = $('luz-extras');
  el.hidden = !h;
  if (h !== luzExtras.html) { luzExtras.html = h; el.innerHTML = h; }
}
document.addEventListener('click', async ev => {
  const bb = ev.target.closest('[data-beam], [data-templo]');
  if (!bb || bb.disabled || luzExtras.ocupado) return;
  ev.preventDefault();
  let url, corpo, nome;
  if (bb.dataset.beam) {
    url = '/api/beam/fechar'; corpo = {}; nome = 'Beam fechado';
  } else {
    const ligar = bb.dataset.templo === 'acender';
    if (!ligar && !(await perguntar({titulo: 'Apagar as luzes do templo?', texto: 'O salão fica escuro para quem está sentado.', sim: 'Apagar'}))) {
      mostrarUltima('Cancelado', true);
      return;
    }
    const luzes = {};
    ((luzExtras.templo || {}).luzes || []).filter(x => x.configurada !== false).forEach(x => { luzes[x.id] = ligar; });
    url = '/api/luzes-templo/aplicar'; corpo = {luzes}; nome = 'Luzes do templo ' + (ligar ? 'acesas' : 'apagadas');
  }
  luzExtras.ocupado = true; desenharLuzExtras();
  try {
    const r = await fetch(url, {method: 'POST', cache: 'no-store', headers: {'Content-Type': 'application/json', 'X-Ponte-Operador': '1'},
      body: JSON.stringify(corpo)});
    let j = {};
    try { j = await r.json(); } catch (e) { j = {}; }
    const falhas = url.includes('templo') && r.ok ? Object.keys(j).filter(k => j[k] && j[k].ok === false) : [];
    const ok = r.ok && !j.erro && !falhas.length;
    mostrarUltima(ok ? nome : nome.split(' ')[0] + ': ' + (j.erro || (falhas.length ? 'falhou em ' + falhas.join(', ') : 'não deu certo (' + r.status + ')')), ok);
  } catch (e) {
    mostrarUltima('Luz: sem resposta da Ponte', false);
  } finally {
    luzExtras.ocupado = false;
    consultarLuzExtras();
  }
});
// Menu Montar: fecha ao escolher, ao clicar fora e com Esc.
document.addEventListener('click', ev => {
  const m = $('luz-montar');
  if (!m || !m.open) return;
  if (!m.contains(ev.target) || ev.target.closest('.luz-montar-menu [role="menuitem"]')) m.open = false;
});
document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && $('luz-montar') && $('luz-montar').open) $('luz-montar').open = false; });
setInterval(consultarLuzExtras, 5000);
consultarLuzExtras();

// As cores de uma cena: do retrato do operador (por grupo); a da propria cena
// se vier; cinza se nada.
function coresDaCena(o, c) {
  const porGrupo = ((o && o.luz_cores) || {})[c.id];
  if (porGrupo && porGrupo.length) return porGrupo.map(x => x.cor);
  if (c.cores && c.cores.length) return c.cores;
  return ['#333'];
}

// Ajustes rapidos (discretos: so abrem a pedido). Movem um grupo por cima da
// cena salva; os outros grupos ficam como estao. Salvar e outro botao.
let ajustesAbertos = false;
let somarLuz = lembrar('somar_luz', '0') === '1';
document.addEventListener('change', ev => {
  if (ev.target.id === 'ck-somar') { somarLuz = ev.target.checked; guardar('somar_luz', somarLuz ? '1' : '0'); luzAntes = ''; if (D) desenhar(); }
  if (ev.target.id === 'ck-suave') agir({tipo: 'luz_suave', ligar: ev.target.checked});
});
const CORES_RAPIDAS = [['vermelho', '#ff0000'], ['laranja', '#ff5a00'], ['ambar', '#ffa000'], ['amarelo', '#ffdc00'],
  ['verde', '#00ff28'], ['ciano', '#00dcff'], ['azul', '#0028ff'], ['roxo', '#8c00ff'], ['rosa', '#ff28a0'], ['branco', '#ffffff']];
function htmlAjustesDeLuz(p, o) {
  if (!p.luz) return '';
  const aj = o.luz_ajustes || {ajustes: {}}, modos = p.luz.modos || [];
  // SOMAR (06/12/2026): ligado, tocar num movimento junta ao que ja roda
  // ("lento+onda"); tocar de novo tira. Parado limpa tudo.
  const ativos = (p.luz.modo && p.luz.modo !== 'parado') ? p.luz.modo.split('+') : [];
  const alvoDe = id => {
    if (id === 'parado' || !somarLuz) return id;
    const lista = ativos.includes(id) ? ativos.filter(x => x !== id) : ativos.concat(id);
    return lista.length ? lista.join('+') : 'parado';
  };
  // Redesenho (06/12/2026): uma barra so com Parado e os movimentos visiveis; o
  // + cria; Suave e Somar viram caixinhas. Ajustes foi para o icone do topo.
  const visiveis = modos.filter(m => !m.oculto || ativos.includes(m.id));
  let h = '<div class="luz-rot">Movimento</div><div class="luz-mov" role="group" aria-label="Movimento da luz">' +
    [{id: 'parado', nome: 'Parado'}].concat(visiveis).map(m => {
      const ligado = m.id === 'parado' ? !ativos.length : ativos.includes(m.id);
      return '<button type="button" class="seg' + (ligado ? ' ligado' : '') + '" aria-pressed="' + ligado + '" data-a="' + acao({tipo: 'modo_luz', modo: alvoDe(m.id)}) +
        '"' + (m.descricao ? ' title="' + esc(m.descricao) + '"' : '') + '>' + esc(m.nome) + '</button>';
    }).join('') +
    '<a class="seg seg-mais" href="/movimentos" title="Movimentos: montar no 3D, ponto a ponto" aria-label="Movimentos">+</a></div>' +
    '<div class="luz-opcoes"><label title="A troca de movimento esmaece em vez de saltar"><input type="checkbox" id="ck-suave"' + (p.luz.suave ? ' checked' : '') + '> Suave</label>' +
    '<label title="Tocar num movimento junta ao que já roda; tocar de novo tira"><input type="checkbox" id="ck-somar"' + (somarLuz ? ' checked' : '') + '> Somar</label></div>';
  if (aj.ajustado) h += '<div class="chamada"><span class="nota">Ajustado: difere da cena salva "' + esc(aj.cena) + '".</span><span>' +
    botao('Desfazer', {tipo: 'luz_desfazer'}, 'peq') + ' <button type="button" class="bt peq" id="bt-salvar-cena">Salvar como cena…</button></span></div>';
  if (!ajustesAbertos) return h;
  h += '<div style="display:flex;flex-direction:column;gap:8px;margin-top:6px">' + (o.luz_grupos || []).map(g => {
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
  if (ev.target.closest('#bt-ajustes')) { ajustesAbertos = !ajustesAbertos; luzAntes = ''; desenhar(); }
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
  const fixa = D.operador.luz_fixa;
  $('lista-acoes').innerHTML = m.acoes.length ? m.acoes.map(a => '<li><label><input type="checkbox" value="' + a.indice + '"' +
    (a.critico || (fixa && a.luz) ? '' : ' checked') + '> ' + esc(a.texto) + (a.critico ? '<span class="crit">TIRA DO AR / APAGA</span>' : '') +
    (fixa && a.luz && !a.critico ? '<span class="nota"> · luz fixa: desmarcada</span>' : '') + '</label></li>').join('')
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

// -- completar sozinho (06/12/2026) ------------------------------------------------
// "mal" -> Malaquias, "joa" -> João: so quando o comeco ja nao deixa duvida. O
// pedaco completado fica SELECIONADO: digitar por cima continua, Backspace
// desfaz, Tab/→/espaco aceitam. Musicas: o titulo da primeira musica achada.
const LIVROS_BIBLIA = ["Gênesis", "Êxodo", "Levítico", "Números", "Deuteronômio", "Josué", "Juízes", "Rute", "1 Samuel", "2 Samuel", "1 Reis", "2 Reis", "1 Crônicas", "2 Crônicas", "Esdras", "Neemias", "Ester", "Jó", "Salmos", "Provérbios", "Eclesiastes", "Cânticos", "Isaías", "Jeremias", "Lamentações", "Ezequiel", "Daniel", "Oseias", "Joel", "Amós", "Obadias", "Jonas", "Miqueias", "Naum", "Habacuque", "Sofonias", "Ageu", "Zacarias", "Malaquias", "Mateus", "Marcos", "Lucas", "João", "Atos", "Romanos", "1 Coríntios", "2 Coríntios", "Gálatas", "Efésios", "Filipenses", "Colossenses", "1 Tessalonicenses", "2 Tessalonicenses", "1 Timóteo", "2 Timóteo", "Tito", "Filemom", "Hebreus", "Tiago", "1 Pedro", "2 Pedro", "1 João", "2 João", "3 João", "Judas", "Apocalipse"];
let completar = lembrar('completar', '1') === '1';
function marcarCompletar() { $('bt-completar').setAttribute('aria-pressed', String(completar)); }
marcarCompletar();
$('bt-completar').addEventListener('click', () => { completar = !completar; guardar('completar', completar ? '1' : '0'); marcarCompletar(); $('busca').focus(); });

// Poe `completo` no campo, com o que passa do que foi digitado selecionado.
function sugerir(completo, digitadoNormal) {
  const el = $('busca');
  let n = 0, pos = 0;
  while (pos < completo.length && n < digitadoNormal.length) {
    const c = semAcento(completo[pos]);
    if (c.trim()) n += c.length;
    pos++;
  }
  if (pos >= completo.length) return false;
  el.value = completo;
  el.setSelectionRange(pos, completo.length);
  return true;
}
function livroPara(texto) {
  const m = /^\s*([123])?\s*([a-zà-ú]+)$/i.exec(texto);
  if (!m) return null;
  const chave = (m[1] || '') + semAcento(m[2]);
  if (chave.replace(/^\d/, '').length < 2) return null;
  const achados = LIVROS_BIBLIA.filter(l => semAcento(l).replace(/\s/g, '').startsWith(chave));
  return achados.length === 1 ? {nome: achados[0], chave} : null;
}
// Os livros que o comeco digitado pode ser, contando os numerados: "tessa" ->
// 1 Tessalonicenses e 2 Tessalonicenses; "joa" -> João, 1 João, 2 João, 3 João.
function livrosPossiveis(texto) {
  const m = /^\s*([123])?\s*([a-zà-ú]+)$/i.exec(texto || '');
  if (!m) return [];
  const palavra = semAcento(m[2]);
  if (palavra.length < 2) return [];
  const comNumero = l => semAcento(l).replace(/\s/g, '');
  const semNumero = l => comNumero(l).replace(/^\d/, '');
  return LIVROS_BIBLIA.filter(l => m[1] ? comNumero(l).startsWith(m[1] + palavra) : semNumero(l).startsWith(palavra)).slice(0, 8);
}
function temSugestao() { const el = $('busca'); return el.selectionStart < el.selectionEnd && el.selectionEnd === el.value.length; }
function aceitarSugestao(espaco) {
  const el = $('busca');
  let v = el.value;
  if (espaco && !v.endsWith(' ')) v += ' ';
  el.value = v; el.setSelectionRange(v.length, v.length);
  clearTimeout(buscaTimer); buscaTimer = setTimeout(buscar, 120);
}

$('busca').addEventListener('input', ev => {
  clearTimeout(buscaTimer);
  buscaTimer = setTimeout(buscar, 180);
  if (!completar || !ev.inputType || !ev.inputType.startsWith('insert')) return;
  const el = $('busca');
  if (el.selectionEnd !== el.value.length) return;
  const livro = livroPara(el.value);
  if (livro) sugerir(livro.nome, livro.chave);
});
$('busca').addEventListener('keydown', ev => {
  if (temSugestao() && (ev.key === 'Tab' || ev.key === 'ArrowRight' || ev.key === 'End' || ev.key === ' ')) {
    ev.preventDefault();
    aceitarSugestao(ev.key === ' ' || Boolean(livroPara($('busca').value)));
    return;
  }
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
    completarMusica(q);
  } catch (e) { /* a proxima tecla tenta de novo */ }
}

function completarMusica(q) {
  const el = $('busca');
  if (!completar || document.activeElement !== el || r_versiculo()) return;
  // So se a pessoa nao mexeu enquanto a busca ia e o cursor esta no fim.
  if (el.value.trim() !== q || el.selectionStart !== el.value.length || el.selectionEnd !== el.value.length) return;
  const m = resultados.find(x => x.tipo === 'musica');
  if (!m || !semAcento(m.m.titulo).startsWith(semAcento(el.value))) return;
  sugerir(m.m.titulo, semAcento(el.value).replace(/\s/g, ''));
}
function r_versiculo() { return resultados.some(x => x.tipo === 'versiculo') || Boolean(livroPara($('busca').value)); }

function htmlLivrosPossiveis() {
  const livros = livrosPossiveis($('busca').value.slice(0, $('busca').selectionStart || undefined));
  if (livros.length < 2) return '';
  return '<div class="res-livros"><span class="tipo">Livro</span>' + livros.map(l =>
    '<button type="button" class="bt peq" data-livro="' + esc(l) + '">' + esc(l) + '</button>').join('') + '</div>';
}
function desenharResultados(aviso) {
  const el = $('resultados');
  const livros = htmlLivrosPossiveis();
  if (livros) {
    el.innerHTML = livros + (resultados.length ? '' : '<div class="res-vazio">Toque no livro e digite o capítulo e o versículo.</div>');
    if (!resultados.length) { el.hidden = false; return; }
  }
  if (!resultados.length) {
    el.innerHTML = '<div class="res-vazio">Nada encontrado.' + (aviso ? ' ' + esc(aviso) : '') + '</div>' + rodapeDaBusca();
    el.hidden = false; return;
  }
  el.innerHTML = livros + resultados.map((r, n) => {
    const sel = n === selecao ? ' sel' : '';
    if (r.tipo === 'versiculo') return '<div class="res' + sel + '" data-n="' + n + '"><span class="tipo">Versículo</span><span class="nome">' +
      esc(r.ref.texto) + (r.ref.trecho ? '<small class="trecho">' + esc(r.ref.trecho) + '</small>' : '') +
      '</span><button type="button" class="bt peq forte bt-ic" data-proj="' + n + '"' + ic('Projetar') + '>' + IC.play + '</button></div>';
    return '<div class="res' + sel + '" data-n="' + n + '"><span class="tipo">Música</span><span class="nome">' + esc(r.m.titulo) +
      (r.m.artista ? '<small>' + esc(r.m.artista) + '</small>' : '') + '</span>' + (r.m.do_dia ? '<span class="selo">do dia</span>' : '') +
      (r.m.holyrics_id ? '<button type="button" class="bt peq bt-ic" data-letra-editar="' + esc(r.m.holyrics_id) + '" data-tit="' + esc(r.m.titulo) + '"' + ic('Editar letra') + '>' + IC.lapis + '</button>' +
        '<button type="button" class="bt peq forte bt-ic" data-proj="' + n + '"' + ic('Projetar') + '>' + IC.play + '</button>'
        : '<button type="button" class="bt peq bt-ic" data-letra-nova="' + esc(r.m.titulo) + '"' + ic('Criar letra') + '>' + IC.novo + '</button>') + '</div>';
  }).join('') + (aviso ? '<div class="res-vazio">' + esc(aviso) + '</div>' : '') + rodapeDaBusca();
  el.hidden = false;
}
// Achou ou nao, da para comecar uma letra nova com o que foi digitado.
function rodapeDaBusca() {
  const q = $('busca').value.trim();
  if (q.length < 2 || resultados.some(r => r.tipo === 'versiculo')) return '';
  return '<div class="res-rodape"><button type="button" class="bt peq" data-letra-nova="' + esc(q) + '">+ Nova letra “' + esc(q.slice(0, 40)) + '”</button></div>';
}

// Abrir o editor de letra (letra.js) de qualquer lugar do painel.
document.addEventListener('click', ev => {
  const nova = ev.target.closest('[data-letra-nova]'), ed = ev.target.closest('[data-letra-editar]'), ac = ev.target.closest('[data-letra-acervo]');
  if (!nova && !ed && !ac) return;
  if (ev.target.closest('#dlg-letra')) return;
  $('resultados').hidden = true;
  if (ed) abrirLetraDoHolyrics(ed.dataset.letraEditar, ed.dataset.tit);
  else if (ac) { abrirLetraNova(''); L.fonte = 'holyrics'; desenharLetra(); }
  else abrirLetraNova(nova.dataset.letraNova);
});

$('resultados').addEventListener('click', ev => {
  const livro = ev.target.closest('[data-livro]');
  if (livro) {
    const el = $('busca');
    el.value = livro.dataset.livro + ' '; el.focus(); el.setSelectionRange(el.value.length, el.value.length);
    clearTimeout(buscaTimer); buscaTimer = setTimeout(buscar, 60);
    return;
  }
  const b = ev.target.closest('[data-proj]');
  if (b) { projetar(resultados[Number(b.dataset.proj)], b); return; }
  const linha = ev.target.closest('[data-n]');
  if (linha) { selecao = Number(linha.dataset.n); desenharResultados(); $('busca').focus(); }
});

async function projetar(r, botao) {
  if (!r) return;
  let corpo;
  if (r.tipo === 'versiculo') { corpo = {tipo: 'versiculo', referencia: r.ref.referencia}; versaoNav = null; }
  else if (r.m.do_dia) corpo = {tipo: 'musica', do_dia: r.m.id};
  else if (r.m.holyrics_id) corpo = {tipo: 'musica', holyrics_id: r.m.holyrics_id, titulo: r.m.titulo};
  else return;
  const res = await agir(corpo, botao);
  if (res && res.ok !== false && !res.erro) limparBusca();
}

// -- detalhes das cenas de luz -------------------------------------------------
//
// So MOSTRA: escolher uma cena na lista desenha as cores no templo (visto de
// cima) e lista cada grupo. Nada vai para a luz sem "Aplicar esta cena".
// O desenho usa o modelo do templo (/templo); sem ele, um palco generico.

let T = null, luzSel = null;
// O mesmo id que o modelo provisorio do templo da aos grupos (ponte/templo.py).
const slug = s => String(s || '').toLowerCase().replace(/[^a-z0-9_\-]/g, '-').slice(0, 40);

async function abrirDetalhesDaLuz() {
  if (!D || !D.painel.luz) { mostrarUltima('A luz está desligada neste PC', false); return; }
  luzSel = (D.painel.luz.cena && D.painel.luz.cena !== 'apagar') ? D.painel.luz.cena : ((D.painel.luz.cenas || [])[0] || {}).id;
  $('dlg-luz').showModal();
  desenharDetalhesDaLuz();
  if (!T) {
    try { T = (await (await fetch('/api/templo', {cache: 'no-store'})).json()).rascunho || null; } catch (e) { T = null; }
    desenharDetalhesDaLuz();
  }
}
$('bt-luz-detalhes').addEventListener('click', abrirDetalhesDaLuz);
$('luz-fechar').addEventListener('click', () => $('dlg-luz').close());
$('luz-lista').addEventListener('click', ev => {
  const b = ev.target.closest('[data-luz-ver]');
  if (b) { luzSel = b.dataset.luzVer; desenharDetalhesDaLuz(); }
});
$('luz-lista').addEventListener('keydown', ev => {
  if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
  const cenas = D.painel.luz.cenas || [], i = cenas.findIndex(c => c.id === luzSel);
  const n = Math.max(0, Math.min(cenas.length - 1, i + (ev.key === 'ArrowDown' ? 1 : -1)));
  luzSel = cenas[n].id; desenharDetalhesDaLuz();
  const b = $('luz-lista').querySelector('[data-luz-ver="' + CSS.escape(luzSel) + '"]'); if (b) b.focus();
  ev.preventDefault();
});

function desenharDetalhesDaLuz() {
  if (!$('dlg-luz').open || !D || !D.painel.luz) return;
  const l = D.painel.luz, o = D.operador;
  const cenas = l.cenas || [];
  $('luz-lista').innerHTML = cenas.map(c => '<li><button type="button" data-luz-ver="' + esc(c.id) + '" aria-pressed="' + (c.id === luzSel) + '">' +
    '<span class="amostra">' + coresDaCena(o, c).slice(0, 6).map(cor => '<span style="background:' + esc(cor) + '"></span>').join('') + '</span>' +
    '<span class="rot">' + esc(c.nome) + (l.cena === c.id ? ' <em>no palco</em>' : '') + '</span></button></li>').join('');
  const cena = cenas.find(c => c.id === luzSel);
  const cores = ((o.luz_cores || {})[luzSel]) || [];
  const corDoGrupo = {};
  cores.forEach(x => { corDoGrupo[slug(x.grupo)] = x.cor; });
  $('luz-sel-nome').textContent = cena ? cena.nome + (l.cena === cena.id ? ' · no palco agora' : '') : '—';
  const grupos = o.luz_grupos || [];
  $('luz-grupos').innerHTML = (grupos.length ? grupos : cores.map(x => ({id: x.grupo, nome: x.grupo}))).map(g => {
    const cor = corDoGrupo[slug(g.id)] || corDoGrupo[slug(g.nome)];
    return '<li class="item"><span class="cor-grupo" style="background:' + (cor ? esc(cor) : 'transparent') + '"' + (cor ? '' : ' data-apagado') + '></span>' +
      '<span class="nome">' + esc(g.nome || g.id) + '</span><span class="det">' + (cor ? esc(cor.toUpperCase()) : 'apagado ou sem cor') + '</span></li>';
  }).join('') || '<li class="nota">Nenhum grupo de luz no config.</li>';
  $('luz-sel-botoes').innerHTML = cena ? botao(l.cena === cena.id ? 'Aplicar de novo' : 'Aplicar esta cena', {tipo: 'luz_cena', cena: cena.id}, 'forte') +
    '<a class="bt" href="/templo" style="display:inline-flex;align-items:center">Editor do templo →</a>' : '';
  desenharTemplo(corDoGrupo);
}

function desenharTemplo(corDoGrupo) {
  const cv = $('luz-canvas'), ctx = cv.getContext('2d');
  const dpr = window.devicePixelRatio || 1, larg = cv.clientWidth || 720, alt = cv.clientHeight || 440;
  if (cv.width !== Math.round(larg * dpr)) { cv.width = Math.round(larg * dpr); cv.height = Math.round(alt * dpr); }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#06080D'; ctx.fillRect(0, 0, larg, alt);
  const m = T || modeloGenerico();
  const dim = m.dimensoes || {largura: 14, profundidade: 22};
  // So a frente do templo interessa para a luz: palco e as primeiras fileiras.
  const prof = Math.min(dim.profundidade || 22, Math.max(9, ...((m.equipamentos || []).map(e => (e.y || 0) + 2))));
  const margem = 18, esc_ = Math.min((larg - margem * 2) / dim.largura, (alt - margem * 2 - 16) / prof);
  const ox = (larg - dim.largura * esc_) / 2, oy = margem;
  const X = x => ox + x * esc_, Y = y => oy + y * esc_;
  ctx.strokeStyle = '#222B3B'; ctx.lineWidth = 1; ctx.strokeRect(X(0), Y(0), dim.largura * esc_, prof * esc_);
  ctx.font = '11px system-ui, sans-serif'; ctx.textBaseline = 'top';
  (m.elementos || []).forEach(e => {
    if (e.y > prof) return;
    const w = (e.largura || 0) * esc_, h = Math.max(2, Math.min(prof - e.y, e.profundidade || 0) * esc_);
    if (e.tipo === 'palco') { ctx.fillStyle = '#141B28'; ctx.fillRect(X(e.x), Y(e.y), w, h); }
    else if (e.tipo === 'telao') { ctx.fillStyle = '#3A4660'; ctx.fillRect(X(e.x), Y(e.y), w, Math.max(3, h)); }
    else if (e.tipo === 'plateia') { ctx.setLineDash([4, 4]); ctx.strokeStyle = '#26324A'; ctx.strokeRect(X(e.x), Y(e.y), w, h); ctx.setLineDash([]); }
    else { ctx.strokeStyle = '#33405A'; ctx.strokeRect(X(e.x), Y(e.y), w, h); }
    ctx.fillStyle = '#5D677A'; ctx.fillText(e.nome || e.tipo, X(e.x) + 4, Y(e.y) + (e.tipo === 'telao' ? 6 : 4));
  });
  const grupoDe = {};
  (m.grupos || []).forEach(g => (g.membros || []).forEach(id => { grupoDe[id] = g; }));
  const luzes = (m.equipamentos || []).filter(e => grupoDe[e.id] && e.y <= prof);
  // 1) os fachos (atras), 2) os refletores (na frente).
  ctx.globalCompositeOperation = 'lighter';
  luzes.forEach(e => {
    const cor = corDoGrupo[slug(grupoDe[e.id].id)] || corDoGrupo[slug(grupoDe[e.id].nome)];
    if (!cor) return;
    const alvo = e.mira || {x: e.x, y: e.y + 2};
    const r = esc_ * 1.5, gx = X(alvo.x), gy = Y(alvo.y);
    const grad = ctx.createRadialGradient(gx, gy, 0, gx, gy, r);
    grad.addColorStop(0, hexA(cor, .32)); grad.addColorStop(.6, hexA(cor, .12)); grad.addColorStop(1, hexA(cor, 0));
    ctx.fillStyle = grad; ctx.beginPath(); ctx.arc(gx, gy, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = hexA(cor, .35); ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(X(e.x), Y(e.y)); ctx.lineTo(gx, gy); ctx.stroke();
  });
  ctx.globalCompositeOperation = 'source-over';
  luzes.forEach(e => {
    const cor = corDoGrupo[slug(grupoDe[e.id].id)] || corDoGrupo[slug(grupoDe[e.id].nome)];
    ctx.beginPath(); ctx.arc(X(e.x), Y(e.y), 6, 0, Math.PI * 2);
    ctx.fillStyle = cor || '#0B0F17'; ctx.fill();
    ctx.lineWidth = 1.5; ctx.strokeStyle = cor ? '#EEF1F6' : '#5D677A'; ctx.stroke();
  });
  // legenda dos grupos
  let lx = margem;
  ctx.textBaseline = 'middle';
  (m.grupos || []).forEach(g => {
    const cor = corDoGrupo[slug(g.id)] || corDoGrupo[slug(g.nome)];
    ctx.fillStyle = cor || '#0B0F17'; ctx.strokeStyle = cor ? '#EEF1F6' : '#5D677A';
    ctx.beginPath(); ctx.arc(lx + 5, alt - 10, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#8C97AB'; ctx.fillText(g.nome || g.id, lx + 14, alt - 10);
    lx += 24 + ctx.measureText(g.nome || g.id).width;
  });
  $('luz-modelo').textContent = T ? (T.provisorio ? 'Desenho provisório do templo (posições genéricas). O modelo fiel entra pelo editor do templo.' : (T.nome || 'Modelo do templo'))
    : 'Sem o modelo do templo: desenho genérico, um refletor por grupo.';
}

function hexA(hex, a) {
  const h = String(hex).replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h.slice(0, 6), 16) || 0;
  return 'rgba(' + (n >> 16 & 255) + ',' + (n >> 8 & 255) + ',' + (n & 255) + ',' + a + ')';
}

function modeloGenerico() {
  const grupos = (D.operador.luz_grupos || []);
  return {dimensoes: {largura: 14, profundidade: 12},
    elementos: [{tipo: 'palco', nome: 'Palco', x: 2, y: 0, largura: 10, profundidade: 5}, {tipo: 'plateia', nome: 'Nave', x: 1, y: 7, largura: 12, profundidade: 5}],
    equipamentos: grupos.map((g, i) => ({id: 'g' + i, x: 1.5 + 11 * ((i + .5) / Math.max(1, grupos.length)), y: 1 + (i % 2) * 2, mira: {x: 1.5 + 11 * ((i + .5) / Math.max(1, grupos.length)), y: 3}})),
    grupos: grupos.map((g, i) => ({id: g.id, nome: g.nome, membros: ['g' + i]}))};
}
window.addEventListener('resize', () => { if ($('dlg-luz').open) desenharDetalhesDaLuz(); });

// -- tour rapido ao abrir ----------------------------------------------------------
// A Ponte abre o PC principal em /?inicio=1: deixa o painel pronto para um culto
// novo (so na preparacao, nunca no meio de um culto), mostra em 30 segundos
// onde fica cada coisa e termina na aba Preparacao, com o resto escurecido.
// O link "Tour rápido" do rodape repete o tour sem mexer no culto.
// Tour (atualizado em 06/12/2026 com o que entrou no dia). `alvo` pode ser uma
// lista: vale o primeiro que estiver na tela (no foco, a luz e a transmissao
// viram uma linha de resumo).
const TOUR = [
  {alvo: '.area-proj .contexto', titulo: 'Comece pela preparação', texto: 'No pré-culto o painel abre no foco da preparação: este checklist fica em evidência. Verde está certo, amarelo pede atenção, vermelho precisa de você. Quando estiver tudo verde, toque em “Iniciar culto”.'},
  {alvo: ['.area-tx', '#resumos [data-gaveta="tx"]'], titulo: 'Transmissão', texto: 'À esquerda a prévia, à direita o que está NO AR; embaixo as cenas do OBS, Gravar e Transmitir. Nada vai ao ar sozinho: só quando você toca. A chave do YouTube errada é corrigida sozinha, mas só fora do ar.'},
  {alvo: ['#resumos [data-gaveta="luz"]', '.area-luz'], titulo: 'Luz', texto: 'Toque para abrir a luz. “Fixa” ligada: os momentos não trocam a luz, você escolhe a cena aqui. A engrenagem esconde ou exclui cenas e movimentos que vocês não usam. Confira no palco: a luz não avisa se acendeu.'},
  {alvo: '#linha', titulo: 'Momentos do culto', texto: 'Toque para marcar em que parte do culto estamos (só muda o painel). Tocar de novo no momento atual abre as ações dele em lote (câmera, telão…), para você escolher o que aplicar.'},
  {alvo: '#bt-foco', titulo: 'Modo foco', texto: 'No Louvor, na Pregação ou com a live no ar, o foco põe a projeção grande, a letra em lista e o retorno do palco embaixo. Transmissão e luz viram uma linha que fica amarela ou vermelha se algo der errado; toque para abrir por cima, Esc fecha. Este botão alterna com “Ver tudo”.'},
  {alvo: '.area-proj .busca', alvo2: '#telao', titulo: 'Projeção', texto: 'Busque uma música ou um versículo (ex.: Jo 3:16; “1 tes” completa o livro). Setas ou espaço passam o slide, Esc tira do telão. Na aba Hoje ficam as músicas do dia, a lista do Holyrics e as pastas da Palavra com o play.'},
  {alvo: '#bt-atalho-aviso', titulo: 'Avisos', texto: 'Aviso no telão aparece na tarja, por cima da projeção; ao tirar, o Pix volta se estava lá. O recado para o palco só o retorno vê. Pré-sets com {campo} pedem o texto na hora.'},
  {alvo: '#status', titulo: 'Os sinais do topo', texto: 'OBS, gravação, telão, TV, luz e internet. Se a luz disser “ATUALIZE O PC DO SOM”, atualize a Ponte lá. Câmera ou som travados: a chave de fenda no topo conserta.', fim: true},
];
let tourPasso = -1;

function tourCaixa() {
  let el = $('tour');
  if (el) return el;
  el = document.createElement('div');
  el.id = 'tour';
  el.innerHTML = '<div class="tour-foco" id="tour-foco"></div><div class="tour-cartao" id="tour-cartao" role="dialog" aria-live="polite">' +
    '<div class="tour-conta" id="tour-conta"></div><h3 id="tour-titulo"></h3><p id="tour-texto"></p>' +
    '<div class="linha-botoes"><button type="button" class="bt peq" id="tour-pular">Pular</button><span style="flex:1"></span>' +
    '<button type="button" class="bt peq" id="tour-voltar">← Voltar</button><button type="button" class="bt peq forte" id="tour-prox">Próximo →</button></div></div>';
  document.body.appendChild(el);
  $('tour-pular').onclick = () => tourFechar();
  $('tour-voltar').onclick = () => tourIr(tourPasso - 1);
  $('tour-prox').onclick = () => (TOUR[tourPasso].fim ? tourFechar() : tourIr(tourPasso + 1));
  window.addEventListener('resize', () => { if (tourPasso >= 0) tourPosicionar(); });
  window.addEventListener('scroll', () => { if (tourPasso >= 0) tourPosicionar(); }, true);
  document.addEventListener('keydown', ev => {
    if (tourPasso < 0) return;
    if (ev.key === 'Escape') tourFechar();
    else if (ev.key === 'ArrowRight' || ev.key === 'Enter') { ev.preventDefault(); $('tour-prox').click(); }
    else if (ev.key === 'ArrowLeft' && tourPasso > 0) tourIr(tourPasso - 1);
  }, true);
  return el;
}

function tourRet() {
  const ps = TOUR[tourPasso];
  const visivel = e => { if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const achar = a => [].concat(a || []).map(sel => document.querySelector(sel)).find(visivel);
  const els = [ps.alvo, ps.alvo2].map(achar).filter(Boolean);
  if (!els.length) return null;
  const rs = els.map(e => e.getBoundingClientRect());
  return {left: Math.min(...rs.map(r => r.left)), top: Math.min(...rs.map(r => r.top)),
    right: Math.max(...rs.map(r => r.right)), bottom: Math.max(...rs.map(r => r.bottom))};
}

function tourPosicionar() {
  const r = tourRet(), foco = $('tour-foco'), cartao = $('tour-cartao');
  const m = 6, W = window.innerWidth, H = window.innerHeight;
  if (!r) { foco.style.cssText = 'left:50%;top:50%;width:0;height:0'; }
  else {
    foco.style.left = (r.left - m) + 'px'; foco.style.top = (r.top - m) + 'px';
    foco.style.width = (r.right - r.left + 2 * m) + 'px'; foco.style.height = (r.bottom - r.top + 2 * m) + 'px';
  }
  const cw = cartao.offsetWidth, ch = cartao.offsetHeight;
  let x, y;
  if (!r) { x = (W - cw) / 2; y = (H - ch) / 2; }
  else if (W - r.right > cw + 24) { x = r.right + 16; y = r.top; }          // a direita
  else if (r.left > cw + 24) { x = r.left - cw - 16; y = r.top; }           // a esquerda
  else if (H - r.bottom > ch + 24) { x = r.left; y = r.bottom + 16; }        // embaixo
  else { x = (W - cw) / 2; y = Math.max(12, r.top - ch - 16); }              // em cima
  cartao.style.left = Math.max(12, Math.min(x, W - cw - 12)) + 'px';
  cartao.style.top = Math.max(12, Math.min(y, H - ch - 12)) + 'px';
}

function tourIr(n) {
  if (n < 0 || n >= TOUR.length) return;
  tourPasso = n;
  const ps = TOUR[n];
  tourCaixa().hidden = false;
  document.body.classList.add('em-tour');
  if (ps.fim) { abaFixada = 'preparacao'; if (D) desenhar(); }
  $('tour-conta').textContent = (n + 1) + ' de ' + TOUR.length;
  $('tour-titulo').textContent = ps.titulo;
  $('tour-texto').textContent = ps.texto;
  $('tour-voltar').hidden = n === 0;
  $('tour-prox').textContent = ps.fim ? 'Começar a preparação' : 'Próximo →';
  const alvo = [].concat(ps.alvo).map(x => document.querySelector(x)).find(e => e && e.getBoundingClientRect().width > 0);
  if (alvo) alvo.scrollIntoView({block: 'nearest', inline: 'nearest'});
  requestAnimationFrame(tourPosicionar);
  setTimeout(tourPosicionar, 300);
  $('tour-prox').focus({preventScroll: true});
}

function tourFechar() {
  tourPasso = -1;
  const el = $('tour');
  if (el) el.hidden = true;
  document.body.classList.remove('em-tour');
  abaFixada = 'preparacao';
  if (D) { contextoAntes = D.operador.contexto; desenhar(); }
}

async function tourComecar(novoCulto) {
  if (novoCulto) {
    try {
      const j = (await enviar({tipo: 'culto_novo'})).json;
      if (j && j.titulo) mostrarUltima(j.titulo + (j.detalhe ? ' — ' + j.detalhe : ''), j.ok !== false);
    } catch (e) { /* sem resposta: o tour segue, so nao zerou */ }
    await consultar();
  }
  if (D) contextoAntes = D.operador.contexto;
  abaFixada = 'preparacao';
  if (D) desenhar();
  tourIr(0);
}

(function () {
  const nav = document.querySelector('.rodape .atalhos');
  if (nav) {
    const a = document.createElement('a');
    a.href = '#'; a.textContent = 'Tour rápido';
    a.addEventListener('click', ev => { ev.preventDefault(); tourComecar(false); });
    nav.insertBefore(a, nav.firstChild);
  }
  const q = new URLSearchParams(location.search);
  if (q.get('inicio')) {
    history.replaceState(null, '', location.pathname);
    // espera o primeiro retrato para as areas terem tamanho
    // Antes do tour: a janelinha "Que horas começa o culto?" (06/12/2026).
    const esperar = () => (D ? perguntarHora().then(() => tourComecar(true)) : setTimeout(esperar, 200));
    esperar();
  }
})();

// -- abrir no celular: QR que ja pareia ---------------------------------------
// So o PC da projecao gera o codigo (uso unico, 10 min). O QR leva o codigo no
// endereco; a pagina /parear do celular pareia sozinha e abre o painel.
let celPerfil = 'operador', celTimer = null;
async function gerarQrCelular() {
  $('cel-qr').textContent = 'Gerando…'; $('cel-url').textContent = ''; $('cel-validade').textContent = '';
  clearInterval(celTimer);
  try {
    const r = await fetch('/api/acesso/celular', {method: 'POST', cache: 'no-store',
      headers: {'Content-Type': 'application/json', 'X-Ponte-Operador': '1'}, body: JSON.stringify({perfil: celPerfil})});
    const j = await r.json();
    if (!r.ok) { $('cel-qr').textContent = j.erro || 'não deu certo'; return; }
    $('cel-qr').innerHTML = j.qr;
    $('cel-url').textContent = j.endereco;
    const fim = Date.now() + j.validade_s * 1000;
    const contar = () => {
      const s = Math.max(0, Math.round((fim - Date.now()) / 1000));
      $('cel-validade').textContent = s ? 'Vale uma vez, por mais ' + Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') +
        '. Sem o QR: abra o endereço acima e digite o código ' + j.codigo + '.' : 'Venceu. Toque em Gerar outro.';
      if (!s) clearInterval(celTimer);
    };
    contar(); celTimer = setInterval(contar, 1000);
  } catch (e) { $('cel-qr').textContent = 'Sem resposta da Ponte'; }
}
$('bt-celular').addEventListener('click', () => { $('dlg-celular').showModal(); gerarQrCelular(); });
$('cel-outro').addEventListener('click', gerarQrCelular);
$('dlg-celular').addEventListener('close', () => clearInterval(celTimer));
document.querySelectorAll('[data-cel-perfil]').forEach(b => b.addEventListener('click', () => {
  celPerfil = b.dataset.celPerfil;
  document.querySelectorAll('[data-cel-perfil]').forEach(x => x.setAttribute('aria-checked', String(x === b)));
  gerarQrCelular();
}));

// -- tema claro / escuro (botao sol e lua) -------------------------------------------
$('bt-tema').addEventListener('click', () => {
  const claro = document.documentElement.dataset.tema !== 'claro';
  if (claro) document.documentElement.dataset.tema = 'claro'; else delete document.documentElement.dataset.tema;
  guardar('tema', claro ? 'claro' : 'escuro');
});


// -- horarios do culto (06/12/2026) ---------------------------------------------------
// Janelas pequenas, com o fundo desfocado: a hora do culto (antes do tour e ao
// tocar no relogio), o pedido "Iniciar transmissão agora?" (nunca inicia
// sozinha) e os dados da live 20 min antes. A faixa avisa o que roda sozinho
// no proximo minuto, com Cancelar.
function janela(id, html) {
  let d = $(id);
  if (!d) { d = document.createElement('dialog'); d.id = id; d.className = 'janela-leve'; document.body.appendChild(d); }
  d.innerHTML = html;
  if (!d.open) d.showModal();
  return d;
}
function perguntarHora() {
  return new Promise(resolve => {
    const a = (D && D.operador.automatico) || {};
    const d = janela('dlg-hora', '<form method="dialog"><h3>Que horas começa o culto?</h3>' +
      '<p class="nota">Os horários automáticos (abertura, transmissão, live) contam a partir daqui.' + (a.de_onde === 'ChurchManager' ? ' Veio do ChurchManager.' : '') + '</p>' +
      '<input type="time" id="hora-culto" value="' + esc(a.sugestao_hora || '') + '" required>' +
      '<div class="linha-botoes"><button value="pular" class="bt" type="submit">Agora não</button><span style="flex:1"></span>' +
      '<button value="ok" class="bt forte" type="submit">Confirmar</button></div></form>');
    setTimeout(() => { const i = $('hora-culto'); if (i) { i.focus(); } }, 30);
    d.onclose = async () => {
      const hora = ($('hora-culto') || {}).value;
      if (d.returnValue !== 'pular' && hora) await enviar({tipo: 'hora_culto', hora});
      consultar(); resolve();
    };
  });
}
$('relogio').style.cursor = 'pointer';
$('relogio').title = 'Hora do culto: toque para mudar';
$('relogio').addEventListener('click', () => perguntarHora());

let faixaAutoAntes = '', pedidoTxVisto = false, liveVista = false;
function desenharAutomatico(o) {
  const a = o.automatico || {};
  let f = $('faixa-auto');
  if (!f) { f = document.createElement('div'); f.id = 'faixa-auto'; f.className = 'faixa-auto'; $('faixa-atualizar').after(f); }
  const h = (a.em_breve || []).map(x => '<span><b>Em ' + x.em_s + ' s:</b> ' + esc(x.nome) + ' roda sozinho.</span>' +
    botao('Cancelar', {tipo: 'automatico_cancelar', id: x.id}, 'peq')).join('');
  if (h !== faixaAutoAntes) { faixaAutoAntes = h; f.innerHTML = h; f.hidden = !h; }
  const rel = $('relogio');
  rel.dataset.culto = a.hora ? 'culto ' + a.hora : '';
  if (a.pedir_transmissao && !pedidoTxVisto && !document.querySelector('dialog[open]')) {
    pedidoTxVisto = true;
    const d = janela('dlg-transmitir', '<form method="dialog"><h3>Iniciar a transmissão agora?</h3>' +
      '<p class="nota">O culto começa às ' + esc(a.hora || '') + '. O OBS começa a enviar para o YouTube.</p>' +
      '<div class="linha-botoes"><button value="nao" class="bt">Agora não</button><span style="flex:1"></span>' +
      '<button value="sim" class="bt ar grande">Transmitir</button></div></form>');
    d.onclose = () => {
      if (d.returnValue === 'sim') agir({tipo: 'transmitir', ligar: true, confirmado: true});
      else agir({tipo: 'transmissao_dispensar'});
    };
  }
  const L = a.live || {};
  if (L.pedir && !liveVista && !document.querySelector('dialog[open]')) {
    liveVista = true;
    const publica = L.publica === false ? 'unlisted' : 'public';
    const d = janela('dlg-live', '<form method="dialog"><h3>Dados da live de hoje</h3>' +
      '<p class="nota">Faltam 20 minutos ou menos. Confira o que vai aparecer no YouTube.</p>' +
      '<label class="nota" for="live-titulo">Título</label><input id="live-titulo" maxlength="100" value="' + esc(L.titulo || L.atual || '') + '">' +
      '<label class="nota" for="live-desc">Descrição (opcional)</label><textarea id="live-desc" rows="3" maxlength="4800"></textarea>' +
      '<label class="nota" for="live-priv">Quem vê</label><select id="live-priv">' +
      [['public', 'Pública'], ['unlisted', 'Não listada (só com o link)'], ['private', 'Privada']].map(([v, r]) => '<option value="' + v + '"' + (v === publica ? ' selected' : '') + '>' + r + '</option>').join('') +
      '</select><div class="linha-botoes"><button value="nao" class="bt">Agora não</button><span style="flex:1"></span>' +
      '<button value="sim" class="bt forte">Salvar no YouTube</button></div></form>');
    d.onclose = () => {
      if (d.returnValue === 'sim') agir({tipo: 'live_dados', titulo: $('live-titulo').value, descricao: $('live-desc').value, privacidade: $('live-priv').value});
      else agir({tipo: 'live_dispensar'});
    };
  }
}

// -- digitar em qualquer lugar vai para a busca (06/12/2026) --------------------------
// So letras e numeros: setas, espaco, Home, F10, Esc e "/" continuam atalhos.
document.addEventListener('keydown', ev => {
  if (ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey) return;
  if (ev.key.length !== 1 || !/[\p{L}\p{N}]/u.test(ev.key)) return;
  if (ev.target.closest && ev.target.closest('input,textarea,select,[contenteditable]')) return;
  if (document.querySelector('dialog[open]') || (typeof tourPasso !== 'undefined' && tourPasso >= 0)) return;
  const el = $('busca');
  ev.preventDefault();
  el.focus();
  el.value = ev.key;
  el.setSelectionRange(1, 1);
  el.dispatchEvent(new InputEvent('input', {inputType: 'insertText', data: ev.key, bubbles: true}));
});

// -- atalhos: aviso no telao e recado do palco, sem ir ate a aba (06/12/2026) ----------
function abrirAtalhoDeAviso(destino) {
  const palco = destino === 'palco';
  const salvos = ((D && D.operador.avisos) || []).filter(a => (a.destino || 'telao') === destino);
  const recados = palco ? ((D && D.painel.recados) || []) : [];
  const presets = salvos.map(a => botao(esc(a.nome), {tipo: 'aviso', preset: a.id}, 'peq', ' title="' + esc(a.texto) + '"')).join('') +
    recados.map(r => botao(esc(r.nome), {tipo: 'recado', id: r.id}, 'peq')).join('');
  const d = janela('dlg-atalho-aviso', '<form method="dialog"><h3>' + (palco ? 'Recado para o palco' : 'Aviso no telão') + '</h3>' +
    '<p class="nota">' + (palco ? 'Só o retorno do palco vê.' : 'Aparece na tarja do telão, por cima da projeção. Se o Pix estava na tarja, ele volta ao tirar o aviso.') + '</p>' +
    '<textarea id="atalho-texto" rows="3" maxlength="240" placeholder="' + (palco ? 'Ex.: FALTAM 5 MINUTOS' : 'Ex.: Culto de jovens sábado às 19h') + '"></textarea>' +
    '<p class="nota">Pré-set com campo: escreva {nome} no texto e salve na aba Avisos.</p>' +
    (presets ? '<div class="presets">' + presets + '</div>' : '') +
    '<div class="linha-botoes">' + botao(palco ? 'Limpar recado' : 'Tirar aviso', palco ? {tipo: 'aviso_limpar_palco'} : {tipo: 'aviso_tirar_telao'}, 'peq') +
    '<span style="flex:1"></span><button type="button" class="bt" value="fechar" id="atalho-fechar">Fechar</button>' +
    '<button type="button" class="bt forte" id="atalho-enviar">' + (palco ? 'Mandar ao palco' : 'Mostrar no telão') + '</button></div></form>');
  setTimeout(() => $('atalho-texto') && $('atalho-texto').focus(), 30);
  $('atalho-fechar').onclick = () => d.close();
  $('atalho-enviar').onclick = async () => {
    const texto = $('atalho-texto').value.trim();
    if (!texto) { $('atalho-texto').focus(); return; }
    const r = await agir({tipo: 'aviso', texto, destino}, $('atalho-enviar'));
    if (r && r.ok !== false && !r.erro) d.close();
  };
  $('atalho-texto').onkeydown = ev => { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); $('atalho-enviar').click(); } };
}
$('bt-atalho-aviso').addEventListener('click', () => abrirAtalhoDeAviso('telao'));
$('bt-atalho-palco').addEventListener('click', () => abrirAtalhoDeAviso('palco'));


// -- criar movimento com pecas prontas (06/12/2026) ----------------------------------
const NOMES_VEL = [['lento', 'Lento'], ['medio', 'Médio'], ['rapido', 'Rápido']];
const NOMES_FORCA = [['suave', 'Suave'], ['media', 'Média'], ['forte', 'Forte']];
let rascunhoMov = null, modoAntesDaPrevia = null;
function pecaPadrao(info) {
  const tipos = info.tipos || [], grupos = info.grupos || [];
  const t = tipos[0] || {id: 'respirar', mexe: false};
  const g = grupos.find(x => t.mexe ? x.mexe : x.brilho) || grupos[0] || {id: ''};
  return {peca: t.id, grupo: g.id, velocidade: 'medio', forca: 'media'};
}
function htmlEditorMovimento() {
  const info = (D && D.painel.luz && D.painel.luz.pecas) || {tipos: [], grupos: []};
  const criados = ((D && D.painel.luz && D.painel.luz.modos) || []).filter(m => m.criado);
  const sel = (n, k, opcoes, atual) => '<select data-mp="' + n + '" data-k="' + k + '">' + opcoes.map(([v, r]) =>
    '<option value="' + esc(v) + '"' + (v === atual ? ' selected' : '') + '>' + esc(r) + '</option>').join('') + '</select>';
  const linhas = rascunhoMov.pecas.map((p, n) => {
    const tipo = info.tipos.find(t => t.id === p.peca) || {};
    const grupos = info.grupos.filter(g => tipo.mexe ? g.mexe : g.brilho).map(g => [g.id, g.id]);
    return '<div class="linha-botoes peca-mov">' + sel(n, 'peca', info.tipos.map(t => [t.id, t.nome]), p.peca) +
      sel(n, 'grupo', grupos, p.grupo) + sel(n, 'velocidade', NOMES_VEL, p.velocidade) + sel(n, 'forca', NOMES_FORCA, p.forca) +
      '<button type="button" class="bt peq" data-mp-tira="' + n + '" aria-label="Tirar a peça">✕</button></div>';
  }).join('');
  return '<form method="dialog"><h3>Novo movimento</h3>' +
    '<p class="nota">Junte peças: girar as cabeças, onda na cortina, respirar… Velocidade e força de cada uma. "Ver na luz" mostra no palco antes de salvar.</p>' +
    '<label class="nota" for="mov-nome">Nome</label><input id="mov-nome" maxlength="30" value="' + esc(rascunhoMov.nome) + '" placeholder="Ex.: Giro com onda">' +
    linhas + '<div class="linha-botoes"><button type="button" class="bt peq" id="mov-mais">+ Peça</button></div>' +
    (criados.length ? '<div class="nota" style="margin-top:6px">Já criados:</div><div class="presets">' + criados.map(m =>
      '<span class="preset"><button type="button" class="bt peq" data-mov-editar="' + esc(m.id) + '">' + esc(m.nome) + '</button>' +
      '<button type="button" class="bt peq x" data-mov-apagar="' + esc(m.id) + '" aria-label="Apagar ' + esc(m.nome) + '">×</button></span>').join('') + '</div>' : '') +
    '<div class="linha-botoes"><button type="button" class="bt" id="mov-previa">Ver na luz</button><span style="flex:1"></span>' +
    '<button type="button" class="bt" id="mov-fechar">Fechar</button><button type="button" class="bt forte" id="mov-salvar">Salvar</button></div></form>';
}
function abrirEditorMovimento(base) {
  const info = (D && D.painel.luz && D.painel.luz.pecas) || {};
  if (!rascunhoMov || base) rascunhoMov = base ? JSON.parse(JSON.stringify(base)) : {id: '', nome: '', pecas: [pecaPadrao(info)]};
  if (modoAntesDaPrevia === null) modoAntesDaPrevia = (D && D.painel.luz && D.painel.luz.modo) || 'parado';
  const d = janela('dlg-movimento', htmlEditorMovimento());
  d.classList.add('janela-larga');
  d.onclose = () => {
    // Fechou sem salvar com a previa no ar: volta o movimento de antes.
    if (D && D.painel.luz && D.painel.luz.modo === 'c__previa') agir({tipo: 'modo_luz', modo: modoAntesDaPrevia || 'parado'});
    modoAntesDaPrevia = null; rascunhoMov = null;
  };
}
function lerEditorMovimento() { if ($('mov-nome')) rascunhoMov.nome = $('mov-nome').value; }
document.addEventListener('click', async ev => {
  if (ev.target.closest('#bt-novo-movimento')) { abrirEditorMovimento(null); return; }
  const d = $('dlg-movimento');
  if (!d || !d.open || !d.contains(ev.target)) return;
  const info = (D && D.painel.luz && D.painel.luz.pecas) || {};
  lerEditorMovimento();
  if (ev.target.closest('#mov-mais')) { if (rascunhoMov.pecas.length < 6) rascunhoMov.pecas.push(pecaPadrao(info)); d.innerHTML = htmlEditorMovimento(); return; }
  const tira = ev.target.closest('[data-mp-tira]');
  if (tira) { rascunhoMov.pecas.splice(Number(tira.dataset.mpTira), 1); d.innerHTML = htmlEditorMovimento(); return; }
  const ed = ev.target.closest('[data-mov-editar]');
  if (ed) { const m = D.painel.luz.modos.find(x => x.id === ed.dataset.movEditar); rascunhoMov = {id: m.id, nome: m.nome, pecas: JSON.parse(JSON.stringify(m.pecas))}; d.innerHTML = htmlEditorMovimento(); return; }
  const ap = ev.target.closest('[data-mov-apagar]');
  if (ap) { if (await perguntar({titulo: 'Apagar o movimento?', texto: '', sim: 'Apagar'})) { await agir({tipo: 'movimento_apagar', id: ap.dataset.movApagar}); await consultar(); abrirEditorMovimento(rascunhoMov); } return; }
  if (ev.target.closest('#mov-previa')) { agir({tipo: 'movimento_previa', pecas: rascunhoMov.pecas}, ev.target.closest('button')); return; }
  if (ev.target.closest('#mov-fechar')) { d.close(); return; }
  if (ev.target.closest('#mov-salvar')) {
    if (!rascunhoMov.nome.trim()) { $('mov-nome').focus(); mostrarUltima('Dê um nome ao movimento', false); return; }
    const r = await agir({tipo: 'movimento_salvar', id: rascunhoMov.id, nome: rascunhoMov.nome, pecas: rascunhoMov.pecas}, ev.target.closest('button'));
    if (r && r.ok !== false && !r.erro) { modoAntesDaPrevia = null; rascunhoMov = null; d.onclose = null; d.close(); }
  }
});
document.addEventListener('change', ev => {
  const el = ev.target.closest('[data-mp]');
  if (!el || !rascunhoMov) return;
  lerEditorMovimento();
  const p = rascunhoMov.pecas[Number(el.dataset.mp)];
  p[el.dataset.k] = el.value;
  if (el.dataset.k === 'peca') {
    const info = D.painel.luz.pecas, tipo = info.tipos.find(t => t.id === el.value) || {};
    const ok = info.grupos.find(g => g.id === p.grupo && (tipo.mexe ? g.mexe : g.brilho));
    if (!ok) p.grupo = (info.grupos.find(g => tipo.mexe ? g.mexe : g.brilho) || {}).id || '';
  }
  $('dlg-movimento').innerHTML = htmlEditorMovimento();
});


// -- chave de fenda: tenta resolver camera, audio, TV e chave do YouTube -------------
$('bt-consertar').addEventListener('click', ev => agir({tipo: 'consertar'}, ev.currentTarget));

// -- pre-sets de aviso com variaveis: "{nome} favor ir à recepção" -------------------
// Ao usar, a Ponte pergunta o valor de cada {campo} e manda o texto pronto.
const CAMPOS_DO_TEXTO = t => [...new Set((String(t || '').match(/\{([^{}]{1,30})\}/g) || []).map(x => x.slice(1, -1).trim()))];
document.addEventListener('click', ev => {
  const b = ev.target.closest('[data-a]');
  if (!b) return;
  let corpo; try { corpo = JSON.parse(b.dataset.a); } catch (e) { return; }
  if (corpo.tipo !== 'aviso' || !corpo.preset) return;
  const a = ((D && D.operador.avisos) || []).find(x => x.id === corpo.preset);
  const campos = a ? CAMPOS_DO_TEXTO(a.texto) : [];
  if (!campos.length) return;
  ev.stopImmediatePropagation(); ev.preventDefault();
  const d = janela('dlg-aviso-var', '<form method="dialog"><h3>' + esc(a.nome) + '</h3><p class="nota">' + esc(a.texto) + '</p>' +
    campos.map((c, n) => '<label class="nota" for="var-' + n + '">' + esc(c) + '</label><input id="var-' + n + '" data-var="' + esc(c) + '" maxlength="80">').join('') +
    '<div class="linha-botoes"><button value="nao" class="bt">Cancelar</button><span style="flex:1"></span><button value="sim" class="bt forte">' +
    (a.destino === 'palco' ? 'Mandar ao palco' : 'Mostrar no telão') + '</button></div></form>');
  setTimeout(() => $('var-0') && $('var-0').focus(), 30);
  d.onclose = () => {
    if (d.returnValue !== 'sim') return;
    let texto = a.texto;
    d.querySelectorAll('[data-var]').forEach(i => { texto = texto.split('{' + i.dataset.var + '}').join(i.value.trim()); });
    agir({tipo: 'aviso', texto, destino: a.destino || 'telao'});
  };
}, true);

// Etiqueta com o nome inteiro do momento sob o mouse (sem mexer no tamanho da linha).
(function () {
  const dica = document.createElement('div');
  dica.id = 'dica-etapa'; dica.hidden = true; document.body.appendChild(dica);
  $('linha').addEventListener('mouseover', ev => {
    const b = ev.target.closest('.etapa');
    if (!b) return;
    dica.textContent = b.textContent.replace(/^✓\s*/, '');
    const r = b.getBoundingClientRect();
    dica.hidden = false;
    dica.style.top = (r.bottom + 6) + 'px';
    dica.style.left = Math.max(8, Math.min(window.innerWidth - dica.offsetWidth - 8, r.left + r.width / 2 - dica.offsetWidth / 2)) + 'px';
  });
  $('linha').addEventListener('mouseout', ev => { if (!ev.relatedTarget || !ev.relatedTarget.closest || !ev.relatedTarget.closest('.etapa')) dica.hidden = true; });
})();

// -- organizar a luz (06/12/2026) ---------------------------------------------------
// Olho: mostra ou esconde no painel (nao apaga; momento que usa continua
// funcionando). Lixeira: exclui de verdade o que da para excluir (cena salva na
// mesa, movimento criado). As do config.yaml so escondem.
const OLHO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const OLHO_FECHADO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.1 6.1C3.5 7.8 2 12 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.9-2"/></svg>';
const MASCARA = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5c5 2 11 2 16 0v6c0 5-3.6 9-8 9s-8-4-8-9z"/><path d="M8.5 11h2M13.5 11h2M9 15.5c1.8 1.3 4.2 1.3 6 0"/></svg>';
const LIXEIRA = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>';
function linhaOrganizar(qual, item, escondido, podeExcluir, porQue) {
  return '<li class="org-item' + (escondido ? ' escondido' : '') + '"><span class="nome">' + esc(item.nome) + (escondido ? ' <small>escondido</small>' : '') + '</span>' +
    '<button type="button" class="bt peq bt-ic" data-org-renomear="' + esc(item.id) + '" data-qual="' + qual + '" data-nome="' + esc(item.nome) +
      '" title="Renomear" aria-label="Renomear ' + esc(item.nome) + '">' + IC.lapis + '</button>' +
    (qual === 'cena' ? botao(MASCARA, {tipo: 'luz_teatro', id: item.id, teatro: !item.teatro}, 'peq bt-ic' + (item.teatro ? ' teatro-on' : ''),
      ' aria-pressed="' + !!item.teatro + '" title="' + (item.teatro ? 'Do teatro: toque para voltar ao culto' : 'Do culto: toque para mandar ao teatro') + '" aria-label="' + (item.teatro ? 'Voltar ao culto: ' : 'Mandar ao teatro: ') + esc(item.nome) + '"') : '') +
    botao(escondido ? OLHO_FECHADO : OLHO, {tipo: 'luz_esconder', qual, id: item.id, esconder: !escondido}, 'peq bt-ic',
      ' title="' + (escondido ? 'Mostrar no painel' : 'Esconder do painel') + '" aria-label="' + (escondido ? 'Mostrar ' : 'Esconder ') + esc(item.nome) + '"') +
    (podeExcluir ? '<button type="button" class="bt peq bt-ic perigo" data-org-excluir="' + esc(item.id) + '" data-qual="' + qual + '" data-nome="' + esc(item.nome) +
      '" title="Excluir" aria-label="Excluir ' + esc(item.nome) + '">' + LIXEIRA + '</button>'
      : '<span class="bt-ic-vazio" title="' + esc(porQue) + '"></span>') + '</li>';
}
let orgFiltro = '', orgUltimo = '';
function desenharOrganizarLuz() {
  const l = D && D.painel.luz;
  if (!l) return;
  const f = orgFiltro.trim().toLowerCase();
  const cenas = (l.cenas || []).filter(c => !f || (c.nome + ' ' + c.id).toLowerCase().includes(f));
  const html = '<form method="dialog"><h3>Organizar luz</h3>' +
    '<p class="nota">A máscara manda a cena para o teatro (sai do painel do culto). O lápis renomeia. O olho mostra ou esconde. A lixeira exclui de vez (só cena salva na mesa e movimento criado aqui).</p>' +
    '<div class="org-colunas"><div><div class="luz-rot">Cenas</div>' +
    '<div class="org-filtro"><input id="org-filtro" type="search" placeholder="Filtrar (ex.: cena, ato)" aria-label="Filtrar cenas" value="' + esc(orgFiltro) + '">' +
    (cenas.length ? botao(MASCARA + ' Teatro', {tipo: 'luz_teatro', ids: cenas.map(c => c.id), teatro: true}, 'peq', ' title="Mandar as ' + cenas.length + ' cenas da lista para o teatro"') +
      botao('Culto', {tipo: 'luz_teatro', ids: cenas.map(c => c.id), teatro: false}, 'peq', ' title="Voltar as ' + cenas.length + ' cenas da lista para o culto"') : '') +
    '</div><ul class="org-lista">' +
    cenas.map(c => linhaOrganizar('cena', c, c.oculta, c.salva, 'Vem do config.yaml: só dá para esconder')).join('') + '</ul></div>' +
    '<div><div class="luz-rot">Movimentos</div><ul class="org-lista">' +
    (l.modos || []).map(m => linhaOrganizar('modo', m, m.oculto, m.criado, 'Movimento pronto: só dá para esconder')).join('') + '</ul></div></div>' +
    '<div class="linha-botoes"><span style="flex:1"></span><button class="bt forte" value="ok">Pronto</button></div></form>';
  const d = $('dlg-luz-org');
  // Compara com o ultimo HTML gerado (o innerHTML do navegador reescreve o SVG e
  // nunca bate): sem isso o filtro perdia o cursor a cada consulta.
  if (d && d.open) {
    if (orgUltimo !== html) {
      const foco = document.activeElement && document.activeElement.id === 'org-filtro';
      d.innerHTML = orgUltimo = html;
      if (foco) { const i = $('org-filtro'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
    }
    return;
  }
  orgUltimo = html;
  janela('dlg-luz-org', html).classList.add('janela-larga');
}
$('bt-luz-organizar').addEventListener('click', desenharOrganizarLuz);
document.addEventListener('input', ev => {
  if (ev.target.id !== 'org-filtro') return;
  orgFiltro = ev.target.value;
  desenharOrganizarLuz();
});
document.addEventListener('click', ev => {
  const b = ev.target.closest('[data-luz-visao]');
  if (!b) return;
  luzVisao = b.dataset.luzVisao;
  localStorage.setItem('ponte-luz-visao', luzVisao);
  if (D) desenhar();
});
document.addEventListener('click', async ev => {
  const r = ev.target.closest('[data-org-renomear]');
  if (!r) return;
  ev.preventDefault();
  const novo = prompt('Novo nome para “' + r.dataset.nome + '” (vazio volta ao nome de fábrica):', r.dataset.nome);
  if (novo === null) return;
  await agir({tipo: 'luz_renomear', qual: r.dataset.qual, id: r.dataset.orgRenomear, nome: novo.trim()});
  await consultar();
  desenharOrganizarLuz();
});
document.addEventListener('click', async ev => {
  const b = ev.target.closest('[data-org-excluir]');
  if (!b) return;
  ev.preventDefault();
  const nome = b.dataset.nome, cena = b.dataset.qual === 'cena';
  if (!(await perguntar({titulo: 'Excluir ' + (cena ? 'a cena' : 'o movimento') + ' “' + nome + '”?', texto: 'Não dá para desfazer. Se for só para tirar do painel, use o olho.', sim: 'Excluir'}))) return;
  await agir(cena ? {tipo: 'luz_cena_excluir', id: b.dataset.orgExcluir} : {tipo: 'movimento_apagar', id: b.dataset.orgExcluir});
  await consultar();
  desenharOrganizarLuz();
});

// -- versao da Biblia (06/12/2026) ------------------------------------------------
// As Biblias instaladas no Holyrics, numa caixinha da busca. A escolha vale para o
// proximo versiculo (e e a mesma de Configuracoes > Projecao).
let bibliaVersoes = null, bibliaEm = 0;
async function carregarVersoesBiblia() {
  try {
    const r = await fetch('/api/biblia/versoes', {cache: 'no-store'});
    if (!r.ok) return;
    const j = await r.json();
    bibliaVersoes = j; bibliaEm = Date.now();
    const sel = $('biblia-versao');
    const sigla = v => (v.id.split('_')[1] || v.id).toUpperCase();
    // Fechada mostra so a sigla (ACF); aberta, o nome inteiro.
    const op = (id, curta, longa) => '<option value="' + esc(id) + '" data-curta="' + esc(curta) + '" data-longa="' + esc(longa) + '">' + esc(curta) + '</option>';
    const opcoes = op('', 'Bíblia', 'Bíblia padrão do Holyrics') + (j.versoes || []).map(v => op(v.id, sigla(v), sigla(v) + ' · ' + v.titulo)).join('') +
      (j.atual && !(j.versoes || []).some(v => v.id === j.atual) ? op(j.atual, j.atual, j.atual) : '');
    if (sel.dataset.opcoes !== opcoes) { sel.innerHTML = opcoes; sel.dataset.opcoes = opcoes; }
    if (document.activeElement !== sel) sel.value = j.atual || '';
    sel.title = 'Versão da Bíblia: ' + (j.atual ? ((j.versoes || []).find(v => v.id === j.atual) || {titulo: j.atual}).titulo : 'a padrão do Holyrics') + '. Vale para o próximo versículo.';
  } catch (e) { /* sem Holyrics agora: tenta de novo depois */ }
}
setInterval(() => { if (Date.now() - bibliaEm > 60000) carregarVersoesBiblia(); }, 5000);
carregarVersoesBiblia();
const rotulosBiblia = longo => [...$('biblia-versao').options].forEach(o => { o.textContent = longo ? o.dataset.longa : o.dataset.curta; });
['focus', 'mousedown'].forEach(n => $('biblia-versao').addEventListener(n, () => rotulosBiblia(true)));
$('biblia-versao').addEventListener('blur', () => rotulosBiblia(false));
$('biblia-versao').addEventListener('change', async ev => {
  rotulosBiblia(false);
  await agir({tipo: 'biblia_versao', versao: ev.target.value});
  bibliaEm = 0; carregarVersoesBiblia();
});

// -- Som: acoes de mesa favoritas (13/12/2026) ----------------------------------
// Le /api/operador/som (sempre 200, o motivo vem no corpo): as acoes deste PC
// ou do PC do som (som.dono, repasse com chave). Clicar executa pela guarda da
// mesa em /api/som/acoes/<id>/executar. Estudio fora: botoes travados com o
// motivo na dica, e o resto do painel nao muda. Nunca houve estudio: a faixa some.
const IC_SOM = {
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  'mic-off': '<path d="M15 9.3V6a3 3 0 0 0-5.7-1.3M9 9v2a3 3 0 0 0 5 2.2M5 11a7 7 0 0 0 11.5 5.4M19 11a7 7 0 0 1-.6 2.8M12 18v3M3 3l18 18"/>',
  pc: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  'pc-off': '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4M3 3l18 18"/>',
  vozes: '<circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.4"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M14.5 14.6c.8-.4 1.6-.6 2.5-.6 2.5 0 4.5 2 4.5 4.5"/>',
  silencio: '<path d="M11 5 6 9H3v6h3l5 4zM22 9l-6 6M16 9l6 6"/>',
  mais: '<path d="M11 5 6 9H3v6h3l5 4zM19 9v6M16 12h6"/>',
  menos: '<path d="M11 5 6 9H3v6h3l5 4zM16 12h6"/>',
  musica: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  palavra: '<path d="M2 4h7a3 3 0 0 1 3 3v14a2 2 0 0 0-2-2H2zM22 4h-7a3 3 0 0 0-3 3v14a2 2 0 0 1 2-2h8z"/>',
  transmissao: '<circle cx="12" cy="12" r="2"/><path d="M16.2 7.8a6 6 0 0 1 0 8.4M7.8 16.2a6 6 0 0 1 0-8.4M19.1 4.9a10 10 0 0 1 0 14.2M4.9 19.1a10 10 0 0 1 0-14.2"/>',
  estrela: '<path d="M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z"/>',
  luz: '<path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/>',
  sino: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0"/>',
};
const somEstado = {acoes: null, canais: [], disponivel: false, motivo: '', ocupado: false, html: '', htmlCanais: '', ultimoCanal: null};
try { somEstado.acoes = JSON.parse(lembrar('som_acoes', 'null')); } catch (e) { somEstado.acoes = null; }

async function consultarSom() {
  try {
    const r = await fetch('/api/operador/som', {cache: 'no-store'});
    if (!r.ok) return;           // aparelho nao pareado: o painel ja avisa
    const j = await r.json();
    somEstado.disponivel = !!j.disponivel;
    somEstado.motivo = j.motivo || '';
    if (j.disponivel) {
      somEstado.canais = j.canais || [];
      somEstado.acoes = (j.acoes || []).filter(a => a.favorita);
      guardar('som_acoes', JSON.stringify(somEstado.acoes.map(a => ({id: a.id, nome: a.nome, icone: a.icone, confirmar: a.confirmar, resumo: a.resumo}))));
    }
  } catch (e) {
    somEstado.disponivel = false;
    somEstado.motivo = 'Sem resposta da Ponte';
  }
  desenharSom();
}

// Canais (20/12/2026): cada canal liberado da mesa e uma linha com estado lido
// da X32, chave de ligar/desligar e -/+ de 2 dB, pela mesma guarda das acoes
// (POST /api/som/canal). O desfazer usa a execucao que a resposta devolve.
const IC_CANAL = {
  mic: IC_SOM.mic, pc: IC_SOM.pc, transmissao: IC_SOM.transmissao,
  menos: '<path d="M5 12h14"/>', mais: '<path d="M12 5v14M5 12h14"/>',
};

function textoCanal(c) {
  if (c.tipo === 'transmissao') return c.db == null ? 'o que vai para a live' : 'live · ' + fmtDb(c.db);
  if (c.ligado == null) return 'sem leitura da mesa';
  return (c.ligado ? 'ligado' : 'desligado') + (c.ligado && c.db != null ? ' · ' + fmtDb(c.db) : '');
}

function fmtDb(v) { return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(Math.abs(v) % 1 ? 1 : 0) + ' dB'; }

function htmlCanal(c, trava) {
  const est = c.tipo === 'transmissao' ? '' : c.ligado == null ? '?' : c.ligado ? '1' : '0';
  const nome = esc(c.nome);
  let h = '<div class="som-canal" data-ligado="' + est + '"><span class="ic" aria-hidden="true"><svg viewBox="0 0 24 24">' +
    (IC_CANAL[c.icone] || IC_CANAL.mic) + '</svg></span><span class="som-nome"><b>' + nome + '</b><small>' +
    esc(textoCanal(c)) + '</small></span>';
  let vol = '';
  if (c.pode_volume) {
    const semVol = trava || (c.tipo !== 'transmissao' && c.ligado !== true);
    vol += '<button type="button" class="som-passo" data-canal="' + esc(c.id) + '" data-verbo="menos"' + (semVol ? ' disabled' : '') +
      ' title="Baixar ' + nome + ' (2 dB)" aria-label="Baixar ' + nome + '"><svg viewBox="0 0 24 24" aria-hidden="true">' + IC_CANAL.menos + '</svg></button>' +
      '<button type="button" class="som-passo" data-canal="' + esc(c.id) + '" data-verbo="mais"' + (semVol ? ' disabled' : '') +
      ' title="Subir ' + nome + ' (2 dB)" aria-label="Subir ' + nome + '"><svg viewBox="0 0 24 24" aria-hidden="true">' + IC_CANAL.mais + '</svg></button>';
  }
  if (c.pode_ligar) {
    h += '<button type="button" class="som-chave" role="switch" aria-checked="' + (c.ligado === true) + '" data-canal="' + esc(c.id) +
      '" data-verbo="' + (c.ligado ? 'desligar' : 'ligar') + '"' + (trava || c.ligado == null ? ' disabled' : '') +
      ' title="' + (c.ligado ? 'Desligar ' : 'Ligar ') + nome + '" aria-label="' + nome + ' ligado"></button>';
  }
  return h + (vol ? '<span class="som-vol">' + vol + '</span>' : '') + '</div>';
}

function desenharCanais() {
  const canais = somEstado.disponivel ? (somEstado.canais || []) : [];
  const trava = somEstado.ocupado;
  const h = canais.map(c => htmlCanal(c, trava)).join('');
  if (h !== somEstado.htmlCanais) { somEstado.htmlCanais = h; $('som-canais').innerHTML = h; }
  const aviso = $('som-aviso');
  const temAlgo = canais.length || (somEstado.acoes || []).length;
  aviso.hidden = somEstado.disponivel || !temAlgo;
  aviso.textContent = somEstado.disponivel ? '' : 'Mesa fora: ' + (somEstado.motivo || 'sem resposta');
}

function desenharSom() {
  const lista = somEstado.acoes || [];
  const canais = somEstado.canais || [];
  const cs = textoSomCel();
  if ($('cel-som').textContent !== cs) $('cel-som').textContent = cs;
  document.querySelector('[data-cel="som"]').dataset.on = (canais.some(c => c.tipo === 'canal' && c.ligado)) ? '1' : '0';
  document.querySelector('[data-cel="som"]').hidden = !lista.length && !canais.length;
  $('area-som').hidden = !lista.length && !canais.length;
  desenharCanais();
  if (!lista.length && !canais.length) return;
  const trava = !somEstado.disponivel || somEstado.ocupado;
  const h = lista.map(a => {
    const dica = somEstado.disponivel ? a.nome + ((a.resumo || []).length ? ': ' + a.resumo.join(', ') : '') : a.nome + ' — ' + somEstado.motivo;
    const ult = a.ultima && somEstado.disponivel ? (a.ultima.status === 'confirmado' ? ' feito' : ' falhou') : '';
    return '<button type="button" class="bt-som' + ult + '" data-som="' + esc(a.id) + '" title="' + esc(dica) + '" aria-label="' + esc(dica) + '"' +
      (trava ? ' disabled' : '') + '><svg viewBox="0 0 24 24" aria-hidden="true">' + (IC_SOM[a.icone] || IC_SOM.estrela) + '</svg></button>';
  }).join('');
  if (h !== somEstado.html) { somEstado.html = h; $('som-acoes').innerHTML = h; }
  // Desfazer: a execucao mais recente que ainda pode voltar (acao ou canal).
  const cands = somEstado.disponivel ? lista.filter(a => a.ultima && a.ultima.desfazer) : [];
  const uc = somEstado.ultimoCanal;
  if (uc && somEstado.disponivel && Date.now() / 1000 < uc.ate) cands.push({id: uc.id, nome: uc.nome, ultima: {em: uc.em, execucao_id: uc.exec}});
  const volta = cands.sort((x, y) => y.ultima.em - x.ultima.em)[0] || null;
  const bd = $('som-desfazer');
  bd.hidden = !volta;
  if (volta) {
    bd.dataset.som = volta.id; bd.dataset.exec = volta.ultima.execucao_id;
    bd.title = 'Desfazer: ' + volta.nome; bd.setAttribute('aria-label', bd.title);
    bd.disabled = somEstado.ocupado;
  }
}

async function postarSom(rota, corpo) {
  const r = await fetch('/api/som/' + rota, {method: 'POST', cache: 'no-store',
    headers: {'Content-Type': 'application/json', 'X-Ponte-Operador': '1'}, body: JSON.stringify(corpo)});
  let json = {};
  try { json = await r.json(); } catch (e) { json = {erro: 'resposta estranha (' + r.status + ')'}; }
  return {status: r.status, json};
}

function motivoSom(j, status) {
  if (j.erro || j.indisponivel) return j.erro || j.indisponivel;
  const ruim = (j.passos || []).find(p => p.status !== 'confirmado' && p.status !== 'nao_executado');
  return ruim ? (ruim.motivo || ruim.status) : (j.status || 'não deu certo (' + status + ')');
}

document.addEventListener('click', async ev => {
  const b = ev.target.closest('[data-som]');
  if (!b || b.disabled || somEstado.ocupado) return;
  ev.preventDefault();
  const a = (somEstado.acoes || []).find(x => x.id === b.dataset.som) || {id: b.dataset.som, nome: b.dataset.som};
  const desfazer = b.id === 'som-desfazer';
  if (desfazer && somEstado.ultimoCanal && b.dataset.exec === somEstado.ultimoCanal.exec) a.nome = somEstado.ultimoCanal.nome;
  if (!desfazer && a.confirmar && !(await perguntar({titulo: a.nome + '?', texto: (a.resumo || []).join('\n'), sim: 'Executar'}))) {
    mostrarUltima('Cancelado', true);
    return;
  }
  somEstado.ocupado = true; desenharSom();
  try {
    const r = desfazer
      ? await postarSom('acoes/' + encodeURIComponent(a.id) + '/desfazer', {execucao_id: b.dataset.exec})
      : await postarSom('acoes/' + encodeURIComponent(a.id) + '/executar', {
        idempotency_key: (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)),
        confirmado: true});
    const j = r.json;
    if (desfazer) {
      if (somEstado.ultimoCanal && somEstado.ultimoCanal.exec === b.dataset.exec) somEstado.ultimoCanal = null;
      const ok = r.status === 200 && j.ok !== false;
      mostrarUltima('Som: ' + a.nome + (ok ? ' — desfeito' + (j.pulados ? ' (' + j.pulados + ' mexido à mão, ficou)' : '') : ' — ' + motivoSom(j, r.status)), ok);
    } else {
      const ok = r.status === 200 && j.status === 'confirmado';
      mostrarUltima('Som: ' + a.nome + (ok ? ' — feito' : ' — ' + motivoSom(j, r.status)), ok);
    }
  } catch (e) {
    mostrarUltima('Som: sem resposta da Ponte', false);
  } finally {
    somEstado.ocupado = false;
    consultarSom();
  }
});
document.addEventListener('click', async ev => {
  const b = ev.target.closest('[data-canal]');
  if (!b || b.disabled || somEstado.ocupado) return;
  ev.preventDefault();
  const c = (somEstado.canais || []).find(x => x.id === b.dataset.canal);
  if (!c) return;
  somEstado.ocupado = true; desenharSom();
  try {
    const r = await postarSom('canal', {id: c.id, verbo: b.dataset.verbo,
      idempotency_key: (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2))});
    const j = r.json;
    const ok = r.status === 200 && (j.status === 'confirmado' || j.status === 'sem_mudanca');
    if (j.canal) somEstado.canais = somEstado.canais.map(x => x.id === j.canal.id ? j.canal : x);
    if (ok && j.desfazer && j.execucao_id) {
      somEstado.ultimoCanal = {id: c.id, nome: c.nome, exec: j.execucao_id, em: Date.now() / 1000,
        ate: Date.now() / 1000 + (j.desfazer_s || 300)};
    }
    mostrarUltima('Som: ' + c.nome + ' — ' + (ok ? (j.nota || textoCanal(j.canal || c)) : motivoSom(j, r.status)), ok);
  } catch (e) {
    mostrarUltima('Som: sem resposta da Ponte', false);
  } finally {
    somEstado.ocupado = false;
    desenharSom();
  }
});
setInterval(consultarSom, 5000);
consultarSom();

// -- Minimizar areas (20/12/2026) -----------------------------------------------
// Fora do foco, Transmissao, Luz e Som podem ficar so com o titulo: a seta ao
// lado do titulo recolhe e abre, e o aparelho lembra a escolha. No foco elas ja
// viram resumo, e a gaveta aberta por cima sempre mostra tudo.
(function minimizarAreas() {
  const AREAS = {tx: '.area-tx', luz: '.area-luz', som: '.area-som'};
  let fechadas = [];
  try { fechadas = JSON.parse(lembrar('areas_minimizadas', '[]')) || []; } catch (e) { fechadas = []; }
  Object.entries(AREAS).forEach(([id, sel]) => {
    const area = document.querySelector(sel), titulo = area && area.querySelector('.cab .titulo-area');
    if (!titulo) return;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'bt-minimizar'; b.dataset.minimizar = id;
    b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
    titulo.before(b);
    const aplicar = () => {
      const min = fechadas.includes(id), nome = titulo.textContent.trim();
      area.classList.toggle('minimizada', min);
      b.setAttribute('aria-expanded', String(!min));
      b.title = (min ? 'Abrir ' : 'Minimizar ') + nome; b.setAttribute('aria-label', b.title);
    };
    aplicar();
    const alternar = () => {
      fechadas = fechadas.includes(id) ? fechadas.filter(x => x !== id) : fechadas.concat(id);
      guardar('areas_minimizadas', JSON.stringify(fechadas));
      aplicar();
    };
    b.addEventListener('click', alternar);
    titulo.addEventListener('click', () => { if (!document.body.classList.contains('foco')) alternar(); });
  });
})();
