/* Midias ao vivo no tocador (20/12/2026). Roda na MESMA pagina do tocador do
   teatro (/apresentacao/tocador), no PC ligado a mesa, e liga junto com o
   botao "Ligar o tocador" (ou ?auto=1). Ate tres audios ao mesmo tempo, cada
   um com o seu volume.

   A Ponte diz o que deve estar tocando (GET /api/midias/tocador); esta pagina
   acerta o que toca aqui e relata (POST /api/midias/tocador).

   Regra de ouro (a do teatro): ao abrir ou recarregar, audio que ja tocou em
   algum lugar, ou pedido ha mais de janela_s segundos, NAO toca de novo: vai
   no relato como ignorado e sai da lista. So o que ninguem tocou ainda
   (o tocador abriu atrasado) comeca, do inicio. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const meuId = (() => {
    let v = localStorage.getItem('midias.tocador');
    if (!v) { v = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()); localStorage.setItem('midias.tocador', v); }
    return v;
  })();
  const locais = {};            // id -> {el, nome, fade}
  const ignorar = new Set();    // nunca comecar
  const pendentes = {terminou: new Set(), ignorados: new Set()};
  const erros = {};
  let primeiro = true, ativo = false, situacao = 'Desligado';

  // Volume 0-100 da Ponte -> ganho do navegador (curva quadrada: o meio da barra soa como meio).
  const ganho = (v, mudo) => (mudo ? 0 : Math.pow(Math.max(0, Math.min(100, Number(v) || 0)) / 100, 2));

  function comecar(a) {
    const el = new Audio();
    el.preload = 'auto';
    el.loop = !!a.loop;
    el.volume = ganho(a.volume, a.mudo);
    el.src = a.url;
    const l = {el, nome: a.nome, fade: null};
    locais[a.id] = l;
    el.addEventListener('ended', () => { if (!el.loop) { pendentes.terminou.add(a.id); fechar(a.id); } });
    el.addEventListener('error', () => { erros[a.id] = 'não carregou (' + ((el.error && el.error.code) || '?') + ')'; });
    el.play().then(() => { delete erros[a.id]; })
      .catch(() => { erros[a.id] = 'o navegador bloqueou o som: toque em Ligar o tocador'; });
  }

  function fechar(id) {
    const l = locais[id];
    if (!l) return;
    clearInterval(l.fade);
    try { l.el.pause(); l.el.removeAttribute('src'); l.el.load(); } catch (e) { /* ja parou */ }
    delete locais[id];
  }

  function esmaecer(id, segundos) {
    const l = locais[id];
    if (!l || l.fade) return;
    const passos = Math.max(1, Math.round((Number(segundos) || 0.8) * 20));
    const inicio = l.el.volume;
    let i = 0;
    l.fade = setInterval(() => {
      i += 1;
      l.el.volume = Math.max(0, inicio * (1 - i / passos));
      if (i >= passos) fechar(id);
    }, 50);
  }

  function acertar(audios) {
    const vistos = new Set();
    for (const a of audios) {
      vistos.add(a.id);
      const l = locais[a.id];
      if (primeiro && !l) {
        // Ao abrir: so comeca o que ninguem tocou e foi pedido ha pouco.
        if (a.confirmado || a.estado !== 'tocando' || Number(a.ha_s) > Number(window._janelaMidias || 20)) {
          ignorar.add(a.id); if (a.estado === 'tocando') pendentes.ignorados.add(a.id);
          continue;
        }
      }
      if (!l) {
        if (a.estado === 'tocando' && !ignorar.has(a.id) && !pendentes.terminou.has(a.id)) comecar(a);
        continue;
      }
      if (a.estado === 'parando') { esmaecer(a.id, a.fade_s); continue; }
      if (!l.fade) { l.el.volume = ganho(a.volume, a.mudo); l.el.loop = !!a.loop; }
    }
    // O que a Ponte esqueceu (parou e ja tirou da lista) para aqui tambem.
    for (const id of Object.keys(locais)) if (!vistos.has(id)) esmaecer(id, 0.8);
    primeiro = false;
  }

  async function relatar() {
    const tocando = [], pos = {}, dur = {};
    for (const [id, l] of Object.entries(locais)) {
      if (l.el.paused) continue;          // bloqueado ou sem carregar: o erro vai junto
      tocando.push(id);
      pos[id] = l.el.currentTime;
      dur[id] = isFinite(l.el.duration) ? l.el.duration : null;
    }
    const terminou = Array.from(pendentes.terminou), ignorados = Array.from(pendentes.ignorados);
    try {
      const r = await fetch('/api/midias/tocador', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Ponte-Operador': '1'},
        body: JSON.stringify({id: meuId, tocando, terminou, ignorados, erros, pos, dur})});
      if (r.ok) { terminou.forEach((x) => pendentes.terminou.delete(x)); ignorados.forEach((x) => pendentes.ignorados.delete(x)); }
    } catch (e) { /* tenta no proximo ciclo */ }
  }

  async function ciclo() {
    try {
      const r = await fetch('/api/midias/tocador?id=' + encodeURIComponent(meuId), {cache: 'no-store'});
      const d = await r.json();
      if (!r.ok) { situacao = d.erro || ('erro ' + r.status); return; }
      ativo = d.ativo;
      window._janelaMidias = d.janela_s;
      if (!ativo) {
        situacao = 'Outro PC toca as mídias do culto (' + ((d.tocador || {}).nome || '?') + ').';
        for (const id of Object.keys(locais)) esmaecer(id, 0.8);
        return;
      }
      acertar(d.audios || []);
      situacao = Object.keys(locais).length ? 'Tocando' : 'Pronto: nada tocando';
      await relatar();
    } catch (e) {
      situacao = 'Sem conexão com a Ponte. O que está tocando continua.';
    } finally {
      desenhar();
    }
  }

  const tempo = (s) => { if (s == null || !isFinite(s)) return '–:––'; s = Math.max(0, Math.floor(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

  function desenhar() {
    const caixa = $('midias-lista');
    if (!caixa) return;
    $('midias-situacao').textContent = situacao;
    caixa.textContent = '';
    for (const [id, l] of Object.entries(locais)) {
      const d = document.createElement('div');
      d.className = 'arquivo ok tocando';
      const n = document.createElement('span'); n.textContent = '♪ ' + l.nome;
      const s = document.createElement('span');
      s.textContent = (erros[id] ? erros[id] + ' · ' : '') + tempo(l.el.currentTime) + ' / ' + tempo(l.el.duration) +
        ' · ' + Math.round(Math.sqrt(l.el.volume) * 100) + '%' + (l.fade ? ' · parando' : '');
      d.append(n, s); caixa.append(d);
    }
  }

  $('ligar').addEventListener('click', () => {
    const sec = $('midias-culto'); if (sec) sec.hidden = false;
    const laco = async () => { await ciclo(); setTimeout(laco, 300); };
    laco();
    setInterval(desenhar, 500);
  });
})();
