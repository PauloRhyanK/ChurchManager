/* Faixa "Tocando agora" do /operador (20/12/2026): o que toca ao mesmo tempo
   (o video do telao e ate tres audios no PC ligado a mesa), uma linha por
   midia: icone, nome, barra de volume, mudo e parar. So aparece quando algo
   toca. No celular fica presa no rodape da tela.

   Fala so com /api/midias/* (ponte/midias_rotas.py). Tambem entrega a secao
   "Audios" da aba Midia do operador: MidiasAoVivo.secaoAudios(redesenhar). */
(function () {
  'use strict';
  const SVG = (d) => '<svg viewBox="0 0 24 24" aria-hidden="true">' + d + '</svg>';
  const IC = {
    video: SVG('<rect x="3" y="5" width="13" height="14" rx="2"/><path d="M16 10l5-3v10l-5-3z"/>'),
    audio: SVG('<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>'),
    som: SVG('<path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>'),
    mudo: SVG('<path d="M11 5 6 9H2v6h4l5 4z"/><path d="m22 9-6 6M16 9l6 6"/>'),
    parar: SVG('<rect x="6" y="6" width="12" height="12" rx="1.5"/>'),
    aviso: SVG('<path d="M12 3 2 21h20z"/><path d="M12 10v5M12 18h.01"/>'),
    abrir: SVG('<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M8 21h8M12 18v3"/>'),
    tocar: SVG('<path d="M8 5v14l11-7z"/>'),
    repetir: SVG('<path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/>'),
  };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const ESTADO = {itens: [], tocador: {online: false}};
  const arrastando = new Set();       // ids com a barra na mao: o servidor nao mexe nela
  const enviar = {};                  // id -> timer do volume

  // -- a faixa ---------------------------------------------------------------------
  const faixa = document.createElement('section');
  faixa.className = 'tocando';
  faixa.id = 'tocando-agora';
  faixa.hidden = true;
  faixa.setAttribute('aria-label', 'Tocando agora');
  faixa.innerHTML = '<div class="tocando-cab"><span class="tocando-titulo">' + IC.audio + '<span>Tocando agora</span></span>' +
    '<span class="tocando-nota" id="tocando-nota" aria-live="polite"></span>' +
    '<button type="button" class="tc-bt" id="tocando-abrir" hidden title="O tocador do PC ligado à mesa não responde: abrir agora" aria-label="Abrir o tocador">' + IC.abrir + '</button>' +
    '<button type="button" class="tc-bt tc-perigo" id="tocando-tudo" title="Parar tudo o que está tocando (esmaece)" aria-label="Parar tudo">' + IC.parar + '<span>Tudo</span></button></div>' +
    '<div class="tocando-linhas" id="tocando-linhas"></div>';
  const barra = document.querySelector('header.barra');
  if (barra && barra.parentNode) barra.parentNode.insertBefore(faixa, barra.nextSibling);
  else document.body.prepend(faixa);
  const linhas = faixa.querySelector('#tocando-linhas');

  // Recado curto: na faixa quando ela aparece; senao num aviso solto no rodape.
  const solto = document.createElement('div');
  solto.className = 'tocando-solto';
  solto.hidden = true;
  solto.setAttribute('role', 'status');
  document.body.append(solto);
  let notaTimer = null;
  function nota(texto, ruim) {
    const el = faixa.hidden ? solto : faixa.querySelector('#tocando-nota');
    el.textContent = texto || '';
    el.classList.toggle('ruim', !!ruim);
    solto.hidden = !(faixa.hidden && texto);
    clearTimeout(notaTimer);
    if (texto) notaTimer = setTimeout(() => { el.textContent = ''; solto.hidden = true; }, 6000);
  }

  async function pedir(caminho, corpo) {
    try {
      const r = await fetch(caminho, {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Ponte-Operador': '1'},
        body: JSON.stringify(corpo || {})});
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { nota(j.erro || ('erro ' + r.status), true); return null; }
      if (j.itens) { ESTADO.itens = j.itens; ESTADO.tocador = j.tocador || ESTADO.tocador; desenhar(); }
      return j;
    } catch (e) { nota('sem resposta da Ponte', true); return null; }
  }

  function linhaNova(it) {
    const el = document.createElement('div');
    el.className = 'tc-linha';
    el.dataset.id = it.id;
    el.innerHTML = '<span class="tc-ic"></span><span class="tc-nome"></span><span class="tc-aviso" hidden tabindex="0">' + IC.aviso + '</span>' +
      '<input type="range" class="tc-vol" min="0" max="100" step="1" aria-label="Volume">' +
      '<span class="tc-pct"></span>' +
      '<button type="button" class="tc-bt tc-mudo"></button>' +
      '<button type="button" class="tc-bt tc-perigo tc-parar" title="Parar (esmaece)" aria-label="Parar">' + IC.parar + '</button>';
    const vol = el.querySelector('.tc-vol');
    const soltar = () => setTimeout(() => arrastando.delete(it.id), 400);
    vol.addEventListener('pointerdown', () => arrastando.add(it.id));
    vol.addEventListener('pointerup', soltar);
    vol.addEventListener('pointercancel', soltar);
    vol.addEventListener('blur', soltar);
    vol.addEventListener('input', () => {
      const id = el.dataset.id, v = Number(vol.value);
      el.querySelector('.tc-pct').textContent = v + '%';
      clearTimeout(enviar[id]);
      enviar[id] = setTimeout(() => pedir('/api/midias/' + encodeURIComponent(id) + '/ajustar', {volume: v}), 120);
    });
    el.querySelector('.tc-mudo').addEventListener('click', () => {
      const atual = ESTADO.itens.find((x) => x.id === el.dataset.id);
      if (atual) pedir('/api/midias/' + encodeURIComponent(atual.id) + '/ajustar', {mudo: !atual.mudo});
    });
    el.querySelector('.tc-parar').addEventListener('click', () => {
      el.classList.add('parando');
      pedir('/api/midias/' + encodeURIComponent(el.dataset.id) + '/parar');
    });
    return el;
  }

  function desenhar() {
    const itens = ESTADO.itens || [];
    faixa.hidden = !itens.length;
    document.body.classList.toggle('com-tocando', itens.length > 0);
    faixa.querySelector('#tocando-tudo').hidden = itens.length < 2;
    const semTocador = itens.some((x) => x.tipo === 'audio' && x.id !== 'telao') && !(ESTADO.tocador || {}).online;
    faixa.querySelector('#tocando-abrir').hidden = !semTocador;
    const vistos = new Set();
    for (const it of itens) {
      vistos.add(it.id);
      let el = linhas.querySelector('.tc-linha[data-id="' + CSS.escape(it.id) + '"]');
      if (!el) { el = linhaNova(it); linhas.append(el); }
      el.classList.toggle('mudo', !!it.mudo);
      el.classList.toggle('parando', it.estado === 'parando');
      const telao = it.id === 'telao';
      el.querySelector('.tc-ic').innerHTML = it.tipo === 'video' ? IC.video : IC.audio;
      el.querySelector('.tc-ic').title = telao ? 'No telão (Holyrics)' : 'Áudio no PC ligado à mesa';
      const nome = el.querySelector('.tc-nome');
      nome.innerHTML = esc(it.nome) + (it.loop ? '<span class="tc-loop" title="Repetindo">' + IC.repetir + '</span>' : '');
      nome.title = (telao ? 'Telão: ' : 'Áudio: ') + it.nome + (it.estado === 'parando' ? ' (parando)' : '');
      const aviso = it.erro || it.aviso;
      const av = el.querySelector('.tc-aviso');
      av.hidden = !aviso; av.title = aviso || ''; av.setAttribute('aria-label', aviso || '');
      const vol = el.querySelector('.tc-vol');
      if (!arrastando.has(it.id) && document.activeElement !== vol) {
        vol.value = it.volume;
        el.querySelector('.tc-pct').textContent = it.volume + '%';
      }
      vol.disabled = it.estado === 'parando';
      const mudo = el.querySelector('.tc-mudo');
      mudo.innerHTML = it.mudo ? IC.mudo : IC.som;
      mudo.title = it.mudo ? 'Sem som: tocar para ligar o som (o volume fica guardado)' : 'Tirar o som (o volume fica guardado)';
      mudo.setAttribute('aria-label', it.mudo ? 'Ligar o som' : 'Tirar o som');
      mudo.setAttribute('aria-pressed', it.mudo ? 'true' : 'false');
      mudo.disabled = it.estado === 'parando';
      el.querySelector('.tc-parar').disabled = it.estado === 'parando';
    }
    for (const el of Array.from(linhas.children)) if (!vistos.has(el.dataset.id)) el.remove();
    if (!faixa.hidden) document.body.style.setProperty('--altura-tocando', faixa.offsetHeight + 'px');
    prender();
  }

  // Celular: presa na parte VISIVEL da tela. Se a pagina transborda para o
  // lado, o navegador alarga a area da pagina e um "bottom: 0" cairia fora da
  // tela; o visualViewport diz onde esta o que a pessoa ve.
  const celular = window.matchMedia('(max-width: 700px)');
  function prender() {
    const vv = window.visualViewport;
    if (!celular.matches || !vv || faixa.hidden) {
      faixa.style.top = faixa.style.bottom = faixa.style.width = faixa.style.transform = '';
      return;
    }
    faixa.style.top = '0px';
    faixa.style.bottom = 'auto';
    faixa.style.width = vv.width + 'px';
    const y = vv.offsetTop + vv.height - faixa.offsetHeight;
    faixa.style.transform = 'translate(' + vv.offsetLeft + 'px,' + Math.max(0, y) + 'px)';
  }
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', prender);
    window.visualViewport.addEventListener('scroll', prender);
  }
  window.addEventListener('resize', prender);

  faixa.querySelector('#tocando-tudo').addEventListener('click', () => pedir('/api/midias/parar'));
  faixa.querySelector('#tocando-abrir').addEventListener('click', async () => {
    const j = await pedir('/api/midias/abrir-tocador');
    if (j) nota(j.texto || 'abrindo o tocador');
  });

  let lendo = false;
  async function ler() {
    if (lendo || document.hidden) return;
    lendo = true;
    try {
      const r = await fetch('/api/midias', {cache: 'no-store'});
      if (r.ok) { const j = await r.json(); ESTADO.itens = j.itens || []; ESTADO.tocador = j.tocador || {}; desenhar(); }
    } catch (e) { /* a faixa fica como estava */ }
    lendo = false;
  }
  ler();
  setInterval(ler, 1200);
  document.addEventListener('visibilitychange', ler);

  // -- aba Midia: os audios do PC ---------------------------------------------------
  let ACERVO = null, acervoEm = 0, acervoLendo = false;
  async function lerAcervo(redesenhar) {
    if (acervoLendo) return;
    acervoLendo = true;
    try {
      const r = await fetch('/api/midias/acervo', {cache: 'no-store'});
      const j = await r.json();
      ACERVO = r.ok ? j : {erro: j.erro || 'não deu para ler os áudios', audios: []};
    } catch (e) { ACERVO = {erro: 'sem resposta da Ponte', audios: []}; }
    acervoEm = Date.now(); acervoLendo = false;
    if (redesenhar) redesenhar();
  }

  function secaoAudios(redesenhar) {
    if (ACERVO === null || Date.now() - acervoEm > 20000) lerAcervo(redesenhar);
    if (ACERVO === null) return '';
    const audios = ACERVO.audios || [];
    if (!audios.length) {
      return '<div class="titulo-area secao-hoje">Áudios</div><p class="nota">Nenhum áudio neste PC. Envie MP3 ou WAV em ' +
        '<a href="/conteudo">Conteúdo</a> › Mídia.</p>';
    }
    return '<div class="titulo-area secao-hoje">Áudios · ' + audios.length + '</div><ul class="lista">' + audios.map((a) =>
      '<li class="item"><span class="ic-tipo">' + IC.audio + '</span><span class="nome" title="' + esc(a.ref) + '">' + esc(a.nome) + '</span>' +
      (a.ref.includes('/') ? '<span class="det">' + esc(a.ref.split('/')[0]) + '</span>' : '') +
      '<button type="button" class="bt peq forte bt-ic" data-midia-tocar="' + esc(a.ref) + '" title="Tocar no PC ligado à mesa, junto com o que já toca" aria-label="Tocar ' + esc(a.nome) + '">' + IC.tocar + '</button></li>'
    ).join('') + '</ul>';
  }

  document.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-midia-tocar]');
    if (!b) return;
    ev.preventDefault();
    ev.stopPropagation();
    b.disabled = true;
    pedir('/api/midias/tocar', {ref: b.dataset.midiaTocar}).then((j) => {
      b.disabled = false;
      if (j) nota('tocando: ' + (j.itens.find((x) => x.id === j.id) || {}).nome);
      ler();
    });
  }, true);

  window.MidiasAoVivo = {secaoAudios, ler};
})();
