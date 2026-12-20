// Renderizador 2.5D do templo (canvas, sem biblioteca, sem internet).
//
// So DESENHA: o modelo do templo e um estado VIRTUAL por aparelho
// ({cor, intensidade, alvo:{x,y}, pan, tilt}). Nao conhece DMX e nao manda
// nada. Usado pela mesa de luz (/templo), pelas miniaturas das cenas e pela
// calibracao (/calibrar).
//
// Coordenadas do modelo (metros): x da parede esquerda para a direita OLHANDO
// DA PLATEIA; y do fundo do palco para a plateia; z altura.
'use strict';

const TemploRender = (() => {
  const VISTAS = {
    palco: {nome: 'Palco', perspectiva: true, olho: (d) => [d.largura / 2, Math.min(d.profundidade, 12.5), 3.4], alvo: (d) => [d.largura / 2, 1.5, 2.3], fov: 50, esconder: ['teto', 'plateia']},
    geral: {nome: 'Templo', perspectiva: true, olho: (d) => [d.largura * 1.2, d.profundidade * 1.12, 15], alvo: (d) => [d.largura * 0.48, d.profundidade * 0.26, 0.5], fov: 46, esconder: ['teto']},
    superior: {nome: 'De cima', perspectiva: false, esconder: ['teto']},
  };
  const COR_EL = {palco: '#121318', parede: '#1b1e25', teto: '#c9ccd2', telao: '#d8dde6', pulpito: '#3a2e22', tela: '#d8dde6', porta: '#3a2f2a', plateia: '#2b2c30', outro: '#30343c'};

  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cruz = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

  function hexA(hex, a) {
    const h = String(hex || '#ffffff').replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h.slice(0, 6), 16) || 0;
    return 'rgba(' + (n >> 16 & 255) + ',' + (n >> 8 & 255) + ',' + (n & 255) + ',' + Math.max(0, Math.min(1, a)).toFixed(3) + ')';
  }
  const CORES = {vermelho: '#ff0000', laranja: '#ff5a00', ambar: '#ffa000', amarelo: '#ffdc00', verde: '#00ff28', ciano: '#00dcff',
    azul: '#0028ff', roxo: '#8c00ff', rosa: '#ff28a0', branco: '#ffffff'};
  const corDe = c => CORES[c] || c;

  // -- categorias de aparelho (pelo tipo do modelo, nunca pela quantidade) --------
  function papelDe(M, e) {
    const t = (M.tipos_de_equipamento || []).find(x => x.id === e.tipo) || {};
    if (t.categoria === 'camera') return 'camera';
    if (t.id === 'luz-templo') return 'templo';     // luzes do salao (liga/desliga), no forro
    if ((t.capacidades || []).includes('pan_tilt')) return 'movel';
    const id = (t.id + ' ' + (t.nome || '')).toLowerCase();
    if (/cortina/.test(id)) return 'cortina';
    if (/frente|canh/.test(id)) return 'frente';
    return 'fixa';
  }

  // Para onde aponta um aparelho sem alvo: o desenho precisa de um palpite.
  function miraPadrao(M, e, papel) {
    if (e.mira) return {x: +e.mira.x, y: +e.mira.y, z: 0};
    if (papel === 'cortina') return {x: +e.x, y: 0.15, z: 1.2, parede: true};
    if (papel === 'frente') return {x: +e.x * 0.6 + (M.dimensoes.largura / 2) * 0.4, y: 2.6, z: 1.4};
    return {x: +e.x, y: +e.y, z: 0};
  }

  // Direcao estimada de pan/tilt SEM calibracao (rotulada "estimada" na tela):
  // 540 graus de pan e 270 de tilt em 0..255, 128/128 reto para baixo.
  // Pelas 3 marcas do /calibrar (pan = a*x + b*y + c, idem tilt, x e y de 0 a
  // 1 no retangulo do palco): o ponto do chao para onde a cabeca aponta.
  function retanguloDoPalco(M) {
    const d = M.dimensoes || {}, p = (M.elementos || []).find((x) => x.tipo === 'palco');
    return p ? {x: +p.x, y: +p.y, w: +p.largura, h: +p.profundidade, z: (+p.z || 0) + (+p.altura || 0)} : {x: 0, y: 0, w: +d.largura || 1, h: Math.min(+d.profundidade || 1, 6), z: 0};
  }
  function alvoPelasMarcas(f, ret, pan, tilt) {
    const [a1, b1, c1] = f.pan, [a2, b2, c2] = f.tilt, det = a1 * b2 - b1 * a2;
    if (Math.abs(det) < 1e-9) return null;
    const u = pan - c1, v = tilt - c2, x = (u * b2 - b1 * v) / det, y = (a1 * v - u * a2) / det;
    if (!isFinite(x) || !isFinite(y)) return null;
    const lim = (k) => Math.max(-0.5, Math.min(1.5, k));
    return {x: ret.x + lim(x) * ret.w, y: ret.y + lim(y) * ret.h, z: ret.z, estimada: false};
  }
  // `ret` (retanguloDoPalco): o facho que cai sobre o palco para na altura dele.
  function alvoDePanTilt(e, pan, tilt, ret) {
    const cal = e.calibracao;
    let phi, theta;
    if (cal && cal.modelo === 'geometrico' && cal.pan && cal.tilt && cal.pan.por_grau && cal.tilt.por_grau) {
      phi = (pan - cal.pan.zero) / cal.pan.por_grau; theta = (tilt - cal.tilt.zero) / cal.tilt.por_grau;
    } else {
      phi = (pan - 128) * 540 / 255 - 90; theta = (tilt - 128) * 270 / 255;
    }
    if (Math.abs(theta) >= 80) theta = Math.sign(theta) * 80;
    if (theta < 0) { phi += 180; theta = -theta; }
    const onde = (z) => { const dist = Math.tan(theta * Math.PI / 180) * (+e.z - z); return {x: +e.x + dist * Math.cos(phi * Math.PI / 180), y: +e.y + dist * Math.sin(phi * Math.PI / 180)}; };
    let p = onde(0), z = 0;
    if (ret && ret.z > 0) {
      const q = onde(ret.z);
      if (q.x >= ret.x && q.x <= ret.x + ret.w && q.y >= ret.y && q.y <= ret.y + ret.h) { p = q; z = ret.z; }
    }
    return {x: p.x, y: p.y, z, estimada: !(cal && cal.modelo === 'geometrico')};
  }

  function criar(canvas, opcoes) {
    const op = Object.assign({vista: 'palco', interativo: true, rotulos: true, cadeiras: true}, opcoes || {});
    const R = {M: null, E: {}, marcasPalco: {}, luzesTemplo: {}, sel: new Set(), vista: op.vista, zoom: 1, panX: 0, panY: 0, destaque: null, marcas: [], movimentos: []};
    let cam = null, alvosNaTela = [], aparelhosNaTela = [];

    function medidas() {
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth || canvas.width, h = canvas.clientHeight || canvas.height;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
      return {w, h, dpr};
    }

    function montarCamera(w, h) {
      const d = R.M.dimensoes, v = VISTAS[R.vista] || VISTAS.palco;
      if (!v.perspectiva) {
        const m = 24, esc = Math.min((w - m * 2) / d.largura, (h - m * 2) / d.profundidade) * R.zoom;
        return {orto: true, esc, ox: (w - d.largura * esc) / 2 + R.panX, oy: m + R.panY, w, h};
      }
      const olho = v.olho(d), alvo = v.alvo(d);
      const f = norm(sub(alvo, olho)), r = norm(cruz([0, 0, 1], f)), u = cruz(f, r);
      const foc = h / (2 * Math.tan(v.fov * Math.PI / 360)) * R.zoom;
      return {orto: false, olho, f, r, u, foc, w, h};
    }

    function proj(x, y, z) {
      const c = cam;
      if (c.orto) return [c.ox + x * c.esc, c.oy + y * c.esc, 1e6 - z];
      const d = sub([x, y, z], c.olho), cz = dot(d, c.f);
      if (cz < 0.2) return null;
      return [c.w / 2 + dot(d, c.r) / cz * c.foc + R.panX, c.h / 2 - dot(d, c.u) / cz * c.foc + R.panY, cz];
    }

    function noChao(sx, sy, z) {
      const c = cam; z = z || 0;
      if (!c) return null;
      if (c.orto) return {x: (sx - c.ox) / c.esc, y: (sy - c.oy) / c.esc};
      const a = (sx - c.w / 2 - R.panX) / c.foc, b = -(sy - c.h / 2 - R.panY) / c.foc;
      const dir = [c.f[0] + c.r[0] * a + c.u[0] * b, c.f[1] + c.r[1] * a + c.u[1] * b, c.f[2] + c.r[2] * a + c.u[2] * b];
      if (Math.abs(dir[2]) < 1e-6) return null;
      const t = (z - c.olho[2]) / dir[2];
      if (t <= 0) return null;
      return {x: c.olho[0] + dir[0] * t, y: c.olho[1] + dir[1] * t};
    }

    // -- formas -----------------------------------------------------------------------
    function poligono(ctx, pts, fill, stroke, alfa) {
      const p = pts.map(q => proj(q[0], q[1], q[2]));
      if (p.some(q => !q)) return;
      ctx.beginPath(); p.forEach((q, i) => i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])); ctx.closePath();
      if (alfa != null) ctx.globalAlpha = alfa;
      if (fill) { ctx.fillStyle = fill; ctx.fill(); }
      if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
      ctx.globalAlpha = 1;
    }

    function clarear(hex, f) {
      const h = hex.replace('#', ''), n = parseInt(h, 16);
      const c = [n >> 16 & 255, n >> 8 & 255, n & 255].map(v => Math.max(0, Math.min(255, Math.round(v * f))));
      return 'rgb(' + c.join(',') + ')';
    }

    // Faces de uma caixa, com profundidade para ordenar (pintor).
    function facesDaCaixa(e) {
      const x = +e.x, y = +e.y, z = +e.z || 0, w = +e.largura || 0, p = +e.profundidade || 0, h = +e.altura || 0;
      const base = e.estrutura ? '#3d4350' : (COR_EL[e.tipo] || '#333');
      const P = (a, b, c) => [a, b, c];
      const faces = [
        {pts: [P(x, y, z + h), P(x + w, y, z + h), P(x + w, y + p, z + h), P(x, y + p, z + h)], luz: 1.25},     // topo
        {pts: [P(x, y + p, z), P(x + w, y + p, z), P(x + w, y + p, z + h), P(x, y + p, z + h)], luz: 1.0},    // frente (para a plateia)
        {pts: [P(x, y, z), P(x + w, y, z), P(x + w, y, z + h), P(x, y, z + h)], luz: 0.8},                    // fundo
        {pts: [P(x, y, z), P(x, y + p, z), P(x, y + p, z + h), P(x, y, z + h)], luz: 0.85},                   // esquerda
        {pts: [P(x + w, y, z), P(x + w, y + p, z), P(x + w, y + p, z + h), P(x + w, y, z + h)], luz: 0.9},    // direita
      ];
      if (h <= 0.001) faces.splice(1);
      return faces.map(f => {
        const cx = f.pts.reduce((s, q) => s + q[0], 0) / f.pts.length, cy = f.pts.reduce((s, q) => s + q[1], 0) / f.pts.length,
          cz = f.pts.reduce((s, q) => s + q[2], 0) / f.pts.length;
        const pp = proj(cx, cy, cz);
        return {e, pts: f.pts, cor: clarear(base, f.luz), prof: pp ? pp[2] : -1};
      });
    }

    function desenharCadeiras(ctx, e) {
      // Fileiras de cadeiras, para o bloco da plateia ser reconhecivel como nas fotos.
      const passoX = 0.55, passoY = 0.95, x0 = +e.x, y0 = +e.y, w = +e.largura, p = +e.profundidade;
      for (let yy = y0 + 0.3; yy < y0 + p - 0.2; yy += passoY) {
        for (let xx = x0 + 0.15; xx < x0 + w - 0.3; xx += passoX) {
          poligono(ctx, [[xx, yy, 0.45], [xx + 0.42, yy, 0.45], [xx + 0.42, yy + 0.42, 0.45], [xx, yy + 0.42, 0.45]], '#6d685f', null, 0.55);
          poligono(ctx, [[xx, yy + 0.42, 0.45], [xx + 0.42, yy + 0.42, 0.45], [xx + 0.42, yy + 0.42, 0.9], [xx, yy + 0.42, 0.9]], '#8a8478', null, 0.5);
        }
      }
    }

    function desenharCortina(ctx, e) {
      const x = +e.x, y = +e.y + (+e.profundidade || 0.1), z = +e.z || 0, w = +e.largura, h = +e.altura;
      poligono(ctx, [[x, y, z], [x + w, y, z], [x + w, y, z + h], [x, y, z + h]], '#0b0b0e', '#1b1c22');
      ctx.strokeStyle = 'rgba(255,255,255,.04)';
      for (let xx = x + 0.25; xx < x + w; xx += 0.35) {
        const a = proj(xx, y, z), b = proj(xx, y, z + h);
        if (a && b) { ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); }
      }
    }

    // -- luz ----------------------------------------------------------------------------
    function spotNoChao(ctx, cx, cy, cz, raio, cor, forca, parede) {
      const pts = [];
      for (let i = 0; i < 18; i++) {
        const a = i / 18 * Math.PI * 2;
        pts.push(parede ? proj(cx + Math.cos(a) * raio, cy, cz + Math.sin(a) * raio * 1.6) : proj(cx + Math.cos(a) * raio, cy + Math.sin(a) * raio, cz));
      }
      const centro = proj(cx, cy, cz);
      if (!centro || pts.some(p => !p)) return null;
      const rx = Math.max(...pts.map(p => Math.hypot(p[0] - centro[0], p[1] - centro[1])));
      const g = ctx.createRadialGradient(centro[0], centro[1], 0, centro[0], centro[1], rx);
      g.addColorStop(0, hexA(cor, 0.55 * forca)); g.addColorStop(0.55, hexA(cor, 0.28 * forca)); g.addColorStop(1, hexA(cor, 0));
      ctx.fillStyle = g;
      ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.fill();
      return {pts, centro};
    }

    function facho(ctx, de, spot, cor, forca, tracejado) {
      if (!de || !spot) return;
      const pts = spot.pts;
      // Os dois pontos da borda do spot mais "abertos" vistos da fonte: fazem o cone.
      let a = pts[0], b = pts[0], minA = Infinity, maxA = -Infinity;
      pts.forEach(p => { const ang = Math.atan2(p[1] - de[1], p[0] - de[0]); if (ang < minA) { minA = ang; a = p; } if (ang > maxA) { maxA = ang; b = p; } });
      if (maxA - minA > Math.PI) { a = pts[0]; b = pts[Math.floor(pts.length / 2)]; }
      const g = ctx.createLinearGradient(de[0], de[1], spot.centro[0], spot.centro[1]);
      g.addColorStop(0, hexA(cor, 0.34 * forca)); g.addColorStop(1, hexA(cor, 0.06 * forca));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.moveTo(de[0], de[1]); ctx.lineTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.closePath(); ctx.fill();
      if (tracejado) {
        ctx.save(); ctx.setLineDash([4, 4]); ctx.strokeStyle = hexA(cor, 0.7); ctx.beginPath(); ctx.moveTo(de[0], de[1]); ctx.lineTo(spot.centro[0], spot.centro[1]); ctx.stroke(); ctx.restore();
      }
    }

    function estadoDe(id) { return R.E[id] || null; }

    function desenhar(t) {
      if (!R.M) return;
      const {w, h, dpr} = medidas();
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cam = montarCamera(w, h);
      const d = R.M.dimensoes;
      ctx.fillStyle = '#05070b'; ctx.fillRect(0, 0, w, h);
      const v = VISTAS[R.vista] || VISTAS.palco;
      // chao (nave cinza, palco preto por cima vem dos elementos)
      poligono(ctx, [[0, 0, 0], [d.largura, 0, 0], [d.largura, d.profundidade, 0], [0, d.profundidade, 0]], '#1e2026', '#2a2d35');
      if (!cam.orto) {
        poligono(ctx, [[0, 0, 0], [d.largura, 0, 0], [d.largura, 0, d.altura], [0, 0, d.altura]], '#0c0d11', null);
        // grade leve no chao para dar profundidade
        ctx.strokeStyle = 'rgba(255,255,255,.035)';
        for (let y = 2; y < d.profundidade; y += 2) { const a = proj(0, y, 0), b = proj(d.largura, y, 0); if (a && b) { ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); } }
      } else {
        ctx.strokeStyle = 'rgba(255,255,255,.05)';
        for (let y = 1; y < d.profundidade; y += 1) { const a = proj(0, y, 0), b = proj(d.largura, y, 0); ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); }
      }
      // elementos: faces ordenadas por profundidade
      const elementos = (R.M.elementos || []).filter(e => !(v.esconder || []).includes(e.tipo) && !e.marca);
      let faces = [];
      elementos.forEach(e => {
        if (e.tipo === 'parede' && /cortina/i.test(e.id + e.nome)) return;
        if (e.tipo === 'parede' && !cam.orto && R.vista === 'palco') return;   // paredes laterais atrapalham a vista do palco
        faces = faces.concat(facesDaCaixa(e));
      });
      elementos.filter(e => e.tipo === 'parede' && /cortina/i.test(e.id + e.nome)).forEach(e => desenharCortina(ctx, e));
      faces.sort((a, b) => b.prof - a.prof).forEach(f => {
        const transl = f.e.tipo === 'parede' ? 0.35 : (/bateria|cabine/i.test(f.e.nome || '') ? 0.35 : 1);
        poligono(ctx, f.pts, f.cor, 'rgba(255,255,255,.06)', transl);
      });
      if (op.cadeiras) elementos.filter(e => e.tipo === 'plateia').forEach(e => desenharCadeiras(ctx, e));
      // telão: tela clara com brilho proprio
      elementos.filter(e => e.tipo === 'telao' || e.tipo === 'tela').forEach(e => {
        const y = +e.y + (+e.profundidade || 0.1);
        poligono(ctx, [[+e.x, y, +e.z], [+e.x + +e.largura, y, +e.z], [+e.x + +e.largura, y, +e.z + +e.altura], [+e.x, y, +e.z + +e.altura]], '#cfd6e3', '#9aa6ba', 0.9);
      });
      // marcas no chao
      (R.marcas || []).concat((R.M.elementos || []).filter(e => e.marca).map(e => ({x: +e.x + 0.15, y: +e.y + 0.15, nome: e.nome, medida: e.medida}))).forEach(m => {
        const p = proj(m.x, m.y, palcoZ({x: m.x, y: m.y}));
        if (!p) return;
        ctx.strokeStyle = m.medida ? '#2FD180' : '#FFB224'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(p[0] - 6, p[1]); ctx.lineTo(p[0] + 6, p[1]); ctx.moveTo(p[0], p[1] - 6); ctx.lineTo(p[0], p[1] + 6); ctx.stroke();
        if (op.rotulos) { ctx.fillStyle = '#c9cfda'; ctx.font = '10px system-ui,sans-serif'; ctx.fillText(String(m.nome || '').replace(/^Marca: /, ''), p[0] + 7, p[1] - 4); }
      });
      // movimentos (trajetorias do modelo)
      (R.movimentos || []).forEach(mv => {
        const pts = caminhoDoMovimento(mv, 40);
        if (pts.length < 2) return;
        ctx.save(); ctx.setLineDash([5, 4]); ctx.strokeStyle = mv.selecionado ? '#5B8CFF' : 'rgba(91,140,255,.45)'; ctx.lineWidth = 1.5;
        ctx.beginPath(); pts.forEach((q, i) => { const p = proj(q.x, q.y, palcoZ(q)); if (p) i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); }); ctx.stroke(); ctx.restore();
      });
      // luz: fachos e manchas (soma de luz)
      ctx.globalCompositeOperation = 'lighter';
      const equips = R.M.equipamentos || [];
      // luzes do templo acesas: poça quente no chão, embaixo delas
      equips.forEach(e => {
        if (papelDe(R.M, e) !== 'templo' || !R.luzesTemplo[e.luz_templo]) return;
        const z = palcoZ({x: +e.x, y: +e.y});
        spotNoChao(ctx, +e.x, +e.y, z, Math.max(1.6, (+e.z - z) * 0.42), corDe('#FFD27A'), 0.55, false);
      });
      equips.forEach(e => {
        const papel = papelDe(R.M, e), s = estadoDe(e.id);
        if (papel === 'camera' || papel === 'templo' || !s || s.desconhecido) return;
        const forca = s.intensidade == null ? (s.cor ? 1 : 0) : Math.max(0, Math.min(1, s.intensidade / 100));
        if (forca <= 0.01) return;
        const cor = corDe(s.cor || '#fff4e0');
        // 20/12/2026: a calibracao do salao (geometrica) vale antes das marcas
        // do palco; sem nenhuma, o facho e um palpite e sai tracejado.
        const geo = !!(e.calibracao && e.calibracao.modelo === 'geometrico'), temPT = papel === 'movel' && s.pan != null && s.tilt != null;
        let alvo = s.alvo ? {x: s.alvo.x, y: s.alvo.y, z: 0, estimada: papel === 'movel' && !geo && !R.marcasPalco[e.vinculo]} : null;
        if (!alvo && temPT && geo) alvo = alvoDePanTilt(e, s.pan, s.tilt, retanguloDoPalco(R.M));
        if (!alvo && temPT && R.marcasPalco[e.vinculo]) alvo = alvoPelasMarcas(R.marcasPalco[e.vinculo], retanguloDoPalco(R.M), s.pan, s.tilt);
        if (!alvo && temPT) alvo = alvoDePanTilt(e, s.pan, s.tilt, retanguloDoPalco(R.M));
        if (!alvo) alvo = miraPadrao(R.M, e, papel);
        const zChao = palcoZ(alvo);
        const de = proj(+e.x, +e.y, +e.z);
        const dist = Math.hypot(alvo.x - e.x, alvo.y - e.y, (alvo.z || zChao) - e.z);
        const raio = alvo.parede ? 0.9 : Math.max(0.45, dist * (papel === 'movel' ? 0.09 : 0.16));
        const spot = spotNoChao(ctx, alvo.x, alvo.y, alvo.parede ? alvo.z : zChao, raio, cor, forca, alvo.parede);
        facho(ctx, de, spot, cor, forca, alvo.estimada);
      });
      ctx.globalCompositeOperation = 'source-over';
      // aparelhos e pares
      aparelhosNaTela = []; alvosNaTela = [];
      const porPar = {};
      equips.forEach(e => { if (e.par) (porPar[e.par] = porPar[e.par] || []).push(e); });
      Object.entries(porPar).forEach(([par, lista]) => {
        if (lista.length < 2) return;
        const sel = lista.some(e => R.sel.has(e.id));
        const pts = lista.map(e => proj(+e.x, +e.y, +e.z)).filter(Boolean);
        if (pts.length < 2) return;
        ctx.save(); ctx.setLineDash([3, 5]); ctx.strokeStyle = sel ? 'rgba(91,140,255,.9)' : 'rgba(140,151,171,.28)'; ctx.lineWidth = sel ? 1.5 : 1;
        ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.stroke(); ctx.restore();
      });
      // Prumo (linha leve ate o chao) e haste ate a estrutura: mostram que a
      // luz esta pendurada e a que altura, nas vistas em perspectiva.
      if (!cam.orto) equips.forEach(e => {
        if (papelDe(R.M, e) === 'camera' || papelDe(R.M, e) === 'templo') return;
        const p = proj(+e.x, +e.y, +e.z), chao = proj(+e.x, +e.y, palcoZ({x: +e.x, y: +e.y})), topo = proj(+e.x, +e.y, +e.z + 0.25);
        if (!p) return;
        ctx.save();
        if (chao) { ctx.setLineDash([2, 6]); ctx.strokeStyle = 'rgba(140,151,171,.18)'; ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(chao[0], chao[1]); ctx.stroke(); }
        if (topo) { ctx.setLineDash([]); ctx.strokeStyle = '#4a5262'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(topo[0], topo[1]); ctx.stroke(); }
        ctx.restore();
      });
      equips.forEach(e => {
        const papel = papelDe(R.M, e), p = proj(+e.x, +e.y, +e.z);
        if (!p) return;
        const s = estadoDe(e.id), sel = R.sel.has(e.id), dest = R.destaque === e.id;
        const acesa = s && !s.desconhecido && (s.intensidade == null ? !!s.cor : s.intensidade > 0);
        const cor = acesa ? corDe(s.cor || '#fff4e0') : '#3a404c';
        const r = papel === 'movel' ? 7 : papel === 'camera' ? 6 : 5;
        ctx.save();
        if (papel === 'templo') {
          const on = !!R.luzesTemplo[e.luz_templo];
          ctx.fillStyle = on ? '#FFD27A' : '#1B202A'; ctx.strokeStyle = sel ? '#5B8CFF' : on ? '#FFE7B0' : '#4A556B'; ctx.lineWidth = sel ? 2.5 : 1;
          ctx.beginPath(); ctx.rect(p[0] - 7, p[1] - 7, 14, 14); ctx.fill(); ctx.stroke();
          ctx.fillStyle = on ? '#3A2A05' : '#8C97AB'; ctx.font = '700 9px system-ui,sans-serif'; ctx.textAlign = 'center'; ctx.fillText(rotuloCurto(e), p[0], p[1] + 3); ctx.textAlign = 'start';
        } else if (papel === 'camera') {
          ctx.fillStyle = '#9aa3b2'; ctx.fillRect(p[0] - 7, p[1] - 5, 11, 10); ctx.beginPath(); ctx.moveTo(p[0] + 4, p[1]); ctx.lineTo(p[0] + 9, p[1] - 4); ctx.lineTo(p[0] + 9, p[1] + 4); ctx.fill();
        } else {
          if (papel === 'movel') { ctx.strokeStyle = '#6b7385'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(p[0], p[1] - 2, r + 2, Math.PI, 0); ctx.stroke(); }
          ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, Math.PI * 2); ctx.fillStyle = cor; ctx.fill();
          ctx.lineWidth = sel ? 2.5 : 1.2; ctx.strokeStyle = sel ? '#5B8CFF' : (s && s.desconhecido ? '#5D677A' : '#0B0E14'); ctx.stroke();
          if (e.posicao_estimada && op.rotulos) { ctx.setLineDash([2, 2]); ctx.strokeStyle = 'rgba(255,178,36,.6)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(p[0], p[1], r + 4, 0, Math.PI * 2); ctx.stroke(); }
        }
        if (dest) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(p[0], p[1], r + 7, 0, Math.PI * 2); ctx.stroke(); }
        ctx.restore();
        if (op.rotulos && papel !== 'templo') {
          ctx.fillStyle = sel ? '#EEF1F6' : '#8C97AB'; ctx.font = (sel ? '600 ' : '') + '10px system-ui,sans-serif'; ctx.textAlign = 'center';
          ctx.fillText(rotuloCurto(e), p[0], p[1] - r - 6); ctx.textAlign = 'start';
        }
        aparelhosNaTela.push({id: e.id, x: p[0], y: p[1], r: r + 5});
        // alvo arrastavel do aparelho selecionado
        if (sel && papel === 'movel' && s && s.alvo) {
          const a = proj(s.alvo.x, s.alvo.y, palcoZ(s.alvo));
          if (a) {
            ctx.strokeStyle = s.referencia === false ? 'rgba(255,255,255,.5)' : '#fff'; ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.arc(a[0], a[1], 8, 0, Math.PI * 2); ctx.moveTo(a[0] - 12, a[1]); ctx.lineTo(a[0] + 12, a[1]); ctx.moveTo(a[0], a[1] - 12); ctx.lineTo(a[0], a[1] + 12); ctx.stroke();
            alvosNaTela.push({id: e.id, x: a[0], y: a[1], r: 12});
          }
        }
      });
      if (op.aposDesenhar) op.aposDesenhar(ctx, R, proj);
    }

    // O palco e elevado: um alvo sobre ele fica na altura do palco.
    function palcoZ(q) {
      const palco = (R.M.elementos || []).find(e => e.tipo === 'palco');
      if (!palco || q.z) return q.z || 0;
      const dentro = q.x >= +palco.x && q.x <= +palco.x + +palco.largura && q.y >= +palco.y && q.y <= +palco.y + +palco.profundidade;
      return dentro ? (+palco.z || 0) + (+palco.altura || 0) : 0;
    }

    function rotuloCurto(e) {
      const n = String(e.nome || e.id);
      const m = n.match(/(\d+)\s*$/);
      const papel = papelDe(R.M, e);
      if (papel === 'templo') return String(e.numero || (m ? m[1] : ''));    // numero, para nao confundir com as cabecas T1-T6
      const letra = {movel: 'T', cortina: 'C', frente: 'K', fixa: 'F', camera: 'Câm'}[papel] || '';
      return papel === 'camera' ? 'Câm' : letra + (m ? m[1] : '');
    }

    function acertar(sx, sy) {
      const a = alvosNaTela.find(q => Math.hypot(q.x - sx, q.y - sy) <= q.r);
      if (a) return {tipo: 'alvo', id: a.id};
      let melhor = null;
      aparelhosNaTela.forEach(q => { const dd = Math.hypot(q.x - sx, q.y - sy); if (dd <= q.r && (!melhor || dd < melhor.d)) melhor = {d: dd, id: q.id}; });
      if (melhor) return {tipo: 'aparelho', id: melhor.id};
      const chao = noChao(sx, sy, 0);
      if (chao && R.M && chao.x >= 0 && chao.y >= 0 && chao.x <= R.M.dimensoes.largura && chao.y <= R.M.dimensoes.profundidade) {
        const z = palcoZ({x: chao.x, y: chao.y});
        return {tipo: 'chao', ponto: z ? noChao(sx, sy, z) : chao};
      }
      return null;
    }

    // -- interacao: clique, arrasto, zoom ---------------------------------------------
    if (op.interativo) {
      let arrasto = null;
      canvas.addEventListener('pointerdown', ev => {
        const b = canvas.getBoundingClientRect(), sx = ev.clientX - b.left, sy = ev.clientY - b.top;
        const h = acertar(sx, sy);
        arrasto = {sx, sy, h, panX: R.panX, panY: R.panY, moveu: false, shift: ev.shiftKey || ev.metaKey || ev.ctrlKey};
        canvas.setPointerCapture(ev.pointerId);
      });
      canvas.addEventListener('pointermove', ev => {
        const b = canvas.getBoundingClientRect(), sx = ev.clientX - b.left, sy = ev.clientY - b.top;
        if (!arrasto) {
          const h = acertar(sx, sy);
          canvas.style.cursor = h && h.tipo !== 'chao' ? 'pointer' : (op.modoMira ? 'crosshair' : 'grab');
          return;
        }
        if (Math.hypot(sx - arrasto.sx, sy - arrasto.sy) > 3) arrasto.moveu = true;
        if (!arrasto.moveu) return;
        if (arrasto.h && arrasto.h.tipo === 'alvo' && op.aoMirar) {
          const z = palcoZ(noChao(sx, sy, 0) || {x: 0, y: 0});
          const pt = noChao(sx, sy, z);
          if (pt) op.aoMirar(arrasto.h.id, pt, false);
        } else if (arrasto.h && arrasto.h.tipo === 'aparelho' && op.aoMoverAparelho) {
          const e = R.M.equipamentos.find(x => x.id === arrasto.h.id);
          const pt = e && noChao(sx, sy, +e.z);
          if (pt) op.aoMoverAparelho(arrasto.h.id, pt, false);
        } else if (!arrasto.h || arrasto.h.tipo === 'chao') {
          R.panX = arrasto.panX + (sx - arrasto.sx); R.panY = arrasto.panY + (sy - arrasto.sy); desenhar();
        }
      });
      canvas.addEventListener('pointerup', ev => {
        if (!arrasto) return;
        const a = arrasto; arrasto = null;
        const b = canvas.getBoundingClientRect(), sx = ev.clientX - b.left, sy = ev.clientY - b.top;
        if (a.moveu) {
          if (a.h && a.h.tipo === 'alvo' && op.aoMirar) { const z = palcoZ(noChao(sx, sy, 0) || {x: 0, y: 0}); const pt = noChao(sx, sy, z); if (pt) op.aoMirar(a.h.id, pt, true); }
          if (a.h && a.h.tipo === 'aparelho' && op.aoMoverAparelho) { const e = R.M.equipamentos.find(x => x.id === a.h.id); const pt = e && noChao(sx, sy, +e.z); if (pt) op.aoMoverAparelho(a.h.id, pt, true); }
          return;
        }
        if (op.aoClicar) op.aoClicar(a.h, a.shift);
      });
      canvas.addEventListener('wheel', ev => {
        ev.preventDefault();
        const fator = ev.deltaY < 0 ? 1.1 : 1 / 1.1;
        R.zoom = Math.max(0.5, Math.min(4, R.zoom * fator));
        desenhar();
      }, {passive: false});
    }

    return {
      modelo(M) { R.M = M; return this; },
      estado(E) { R.E = E || {}; return this; },
      marcasDoPalco(m) { R.marcasPalco = m || {}; return this; },
      // {"T1": true, ...}: o que esta aceso nas luzes do templo (/api/luzes-templo)
      luzesDoTemplo(m) { R.luzesTemplo = m || {}; return this; },
      selecao(ids) { R.sel = new Set(ids || []); return this; },
      destacar(id) { R.destaque = id; return this; },
      marcas(lista) { R.marcas = lista || []; return this; },
      movimentos(lista) { R.movimentos = lista || []; return this; },
      vista(nome) { if (nome && VISTAS[nome]) { R.vista = nome; R.zoom = 1; R.panX = 0; R.panY = 0; } return R.vista; },
      zoom(f) { R.zoom = f == null ? 1 : Math.max(0.5, Math.min(4, R.zoom * f)); if (f == null) { R.panX = 0; R.panY = 0; } desenhar(); },
      desenhar,
      noChao,
      papel(e) { return papelDe(R.M, e); },
      opcoes: op,
    };
  }

  // -- movimentos do modelo: o caminho no chao (metros) ---------------------------
  function caminhoDoMovimento(mv, n) {
    const c = mv.centro || {x: 7, y: 2.5}, pts = [];
    n = n || 40;
    if (mv.tipo === 'circulo') {
      for (let i = 0; i <= n; i++) { const a = i / n * Math.PI * 2; pts.push({x: c.x + Math.cos(a) * (mv.raio_m || 1), y: c.y + Math.sin(a) * (mv.raio_m || 1) * (mv.achatar || 0.6)}); }
    } else if (mv.tipo === 'pendulo' || mv.tipo === 'varrer') {
      const l = (mv.largura_m || 4) / 2, ang = (mv.angulo || 0) * Math.PI / 180;
      pts.push({x: c.x - Math.cos(ang) * l, y: c.y - Math.sin(ang) * l}, {x: c.x + Math.cos(ang) * l, y: c.y + Math.sin(ang) * l});
    } else if (mv.tipo === 'percurso') {
      (mv.pontos || []).forEach(p => pts.push({x: +p.x, y: +p.y}));
    }
    return pts;
  }

  // Ponto do movimento no tempo t (segundos), para o aparelho de indice i.
  function pontoDoMovimento(mv, t, i) {
    const periodo = Math.max(0.5, +mv.segundos || 8);
    let f = (t / periodo + (mv.defasagem || 0) * (i || 0)) % 1;
    if (f < 0) f += 1;
    const c = mv.centro || {x: 7, y: 2.5};
    if (mv.tipo === 'circulo') {
      const a = f * Math.PI * 2 * (mv.inverter && i % 2 ? -1 : 1);
      return {x: c.x + Math.cos(a) * (mv.raio_m || 1), y: c.y + Math.sin(a) * (mv.raio_m || 1) * (mv.achatar || 0.6)};
    }
    if (mv.tipo === 'pendulo' || mv.tipo === 'varrer') {
      const l = (mv.largura_m || 4) / 2, ang = (mv.angulo || 0) * Math.PI / 180;
      const s = mv.tipo === 'pendulo' ? Math.sin(f * Math.PI * 2) : (f < 0.5 ? f * 4 - 1 : 3 - f * 4);
      return {x: c.x + Math.cos(ang) * l * s, y: c.y + Math.sin(ang) * l * s};
    }
    const pts = (mv.pontos || []).map(p => ({x: +p.x, y: +p.y}));
    if (pts.length < 2) return pts[0] || c;
    const u = f * (pts.length - 1), k = Math.min(pts.length - 2, Math.floor(u)), r = u - k;
    return {x: pts[k].x + (pts[k + 1].x - pts[k].x) * r, y: pts[k].y + (pts[k + 1].y - pts[k].y) * r};
  }

  // -- estado virtual no navegador (mesmas regras de ponte/luz_virtual.py) ---------
  function unidadeDe(e) { return e.vinculo ? 'vinculo:' + e.vinculo : (e.par ? 'par:' + e.par : 'eq:' + e.id); }
  function unidades(M) {
    const u = {};
    (M.equipamentos || []).forEach(e => { (u[unidadeDe(e)] = u[unidadeDe(e)] || []).push(e.id); });
    return u;
  }
  // Quem mais muda junto com este aparelho (o par, pelo vinculo ou pelo campo par).
  function companheiros(M, id) {
    const e = (M.equipamentos || []).find(x => x.id === id);
    if (!e) return [id];
    return unidades(M)[unidadeDe(e)];
  }

  return {criar, VISTAS, caminhoDoMovimento, pontoDoMovimento, alvoDePanTilt, alvoPelasMarcas, retanguloDoPalco, unidadeDe, unidades, companheiros, papelDe, corDe, hexA};
})();
