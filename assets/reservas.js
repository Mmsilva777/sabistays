// Reservas diretas: casas, disponibilidade e preço vêm do Hostaway através do servidor da Sabi Stays.
// O pagamento e a confirmação são feitos no checkout seguro do Hostaway.
// Se o sistema ainda não estiver ligado (ou falhar), a secção fica escondida e o site mostra a lista de espera.
(function () {
  var sec = document.getElementById('reservar');
  if (!sec || !window.fetch) return;
  var API = (sec.getAttribute('data-api') || '').replace(/\/$/, '');
  var root = document.documentElement;
  var L = function () { var l = root.getAttribute('data-lang'); return l === 'en' || l === 'it' ? l : 'pt'; };
  var LOC = { pt: 'pt-PT', en: 'en-GB', it: 'it-IT' };
  var T = {
    pt: { desde: 'desde', noite: '/noite', hosp: 'hóspedes', quartos: 'quartos', wc: 'WC', ver: 'Ver datas e preço', entrada: 'Entrada', saida: 'Saída', escolhe: 'Escolhe o dia de entrada no calendário.', escolheS: 'Agora escolhe o dia de saída.', calc: 'A calcular o preço…', total: 'Total', noites: 'noites', reservar: 'Reservar e pagar', seguro: 'Pagamento seguro. Confirmação imediata por email.', semLink: 'Para reservar estas datas, escreve-nos para info@sabi-stays.com.', erro: 'Não foi possível ver o preço. Tenta outras datas.', fechar: 'Fechar', pessoas: 'Hóspedes', livre: 'livre', ocupado: 'ocupado', limpar: 'Limpar datas', minimo: 'Estadia mínima: ', comod: 'O que a casa tem', meses: ['janeiro','fevereiro','março','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'], dias: ['S','T','Q','Q','S','S','D'] },
    en: { desde: 'from', noite: '/night', hosp: 'guests', quartos: 'bedrooms', wc: 'bath', ver: 'See dates and price', entrada: 'Check-in', saida: 'Check-out', escolhe: 'Pick your check-in day on the calendar.', escolheS: 'Now pick your check-out day.', calc: 'Getting the price…', total: 'Total', noites: 'nights', reservar: 'Book and pay', seguro: 'Secure payment. Instant confirmation by email.', semLink: 'To book these dates, email us at info@sabi-stays.com.', erro: "Couldn't get a price. Try other dates.", fechar: 'Close', pessoas: 'Guests', livre: 'available', ocupado: 'booked', limpar: 'Clear dates', minimo: 'Minimum stay: ', comod: 'Amenities', meses: ['January','February','March','April','May','June','July','August','September','October','November','December'], dias: ['M','T','W','T','F','S','S'] },
    it: { desde: 'da', noite: '/notte', hosp: 'ospiti', quartos: 'camere', wc: 'bagni', ver: 'Vedi date e prezzo', entrada: 'Arrivo', saida: 'Partenza', escolhe: 'Scegli il giorno di arrivo sul calendario.', escolheS: 'Ora scegli il giorno di partenza.', calc: 'Calcolo del prezzo…', total: 'Totale', noites: 'notti', reservar: 'Prenota e paga', seguro: 'Pagamento sicuro. Conferma immediata via email.', semLink: 'Per prenotare queste date, scrivici a info@sabi-stays.com.', erro: 'Non è stato possibile calcolare il prezzo. Prova altre date.', fechar: 'Chiudi', pessoas: 'Ospiti', livre: 'libero', ocupado: 'occupato', limpar: 'Cancella date', minimo: 'Soggiorno minimo: ', comod: 'Servizi della casa', meses: ['gennaio','febbraio','marzo','aprile','maggio','giugno','luglio','agosto','settembre','ottobre','novembre','dicembre'], dias: ['L','M','M','G','V','S','D'] }
  };
  // Nomes das parcelas do preço que o Hostaway devolve em inglês.
  var PT_COMP = { 'base rate': 'Alojamento', 'cleaning fee': 'Limpeza', 'cleaning': 'Limpeza', 'tourist tax': 'Taxa turística', 'city tax': 'Taxa turística', 'vat': 'IVA', 'taxes': 'Impostos', 'discount': 'Desconto', 'weekly discount': 'Desconto semanal', 'monthly discount': 'Desconto mensal', 'pet fee': 'Animais', 'extra guest fee': 'Hóspede extra', 'security deposit': 'Caução' };
  var casas = [];
  var el = function (tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  var money = function (v, moeda) { return new Intl.NumberFormat(LOC[L()], { style: 'currency', currency: moeda || 'EUR', maximumFractionDigits: v % 1 ? 2 : 0 }).format(v); };
  var iso = function (d) { return d.toISOString().slice(0, 10); };
  var addD = function (s, n) { return iso(new Date(Date.parse(s + 'T12:00:00Z') + n * 864e5)); };

  function pedir(caminho, corpo) {
    return fetch(API + caminho, corpo ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) } : {})
      .then(function (r) { return r.json().then(function (d) { if (!r.ok) throw Object.assign(new Error(d.erro || r.status), d); return d; }); });
  }

  function cartoes() {
    var t = T[L()], lista = sec.querySelector('.casas');
    lista.innerHTML = '';
    casas.forEach(function (c) {
      var b = el('button', 'casa-cartao'); b.type = 'button';
      if (c.fotos[0]) { var img = el('img'); img.src = c.fotos[0].url; img.alt = c.fotos[0].legenda || c.nome; img.loading = 'lazy'; b.appendChild(img); }
      var info = el('span', 'casa-info');
      info.appendChild(el('b', null, c.nome));
      info.appendChild(el('small', null, [c.zona, c.hospedes ? c.hospedes + ' ' + t.hosp : '', c.quartos != null ? c.quartos + ' ' + t.quartos : ''].filter(Boolean).join(' · ')));
      if (c.precoBase) { var p = el('span', 'casa-preco'); p.appendChild(document.createTextNode(t.desde + ' ')); p.appendChild(el('strong', null, money(c.precoBase, c.moeda))); p.appendChild(document.createTextNode(t.noite)); info.appendChild(p); }
      info.appendChild(el('span', 'casa-ver', t.ver + ' →'));
      b.appendChild(info);
      b.addEventListener('click', function () { abrir(c); });
      lista.appendChild(b);
    });
  }

  // ----- detalhe com calendário -----
  var dlg, atual, dias = {}, ent = null, sai = null, mes0;

  function abrir(c) {
    atual = c; ent = sai = null; dias = {};
    var hoje = new Date(); mes0 = new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth(), 1));
    if (!dlg) {
      dlg = el('dialog', 'casa-dlg');
      dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close(); });
      document.body.appendChild(dlg);
    }
    desenhar();
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
    pedir('/publico/casas/' + c.id + '/calendario').then(function (r) {
      r.dias.forEach(function (d) { dias[d.d] = d; });
      desenharCal();
    }).catch(function () { desenharCal(); });
  }

  function desenhar() {
    var t = T[L()], c = atual;
    dlg.innerHTML = '';
    var fechar = el('button', 'dlg-fechar', '✕'); fechar.type = 'button'; fechar.setAttribute('aria-label', t.fechar);
    fechar.addEventListener('click', function () { dlg.close(); });
    dlg.appendChild(fechar);
    var gal = el('div', 'casa-fotos');
    c.fotos.forEach(function (f) { var i = el('img'); i.src = f.url; i.alt = f.legenda || c.nome; i.loading = 'lazy'; gal.appendChild(i); });
    if (c.fotos.length) dlg.appendChild(gal);
    var corpo = el('div', 'casa-corpo');
    var esq = el('div', 'casa-texto');
    esq.appendChild(el('h3', null, c.nome));
    esq.appendChild(el('p', 'casa-meta', [c.zona, c.hospedes ? c.hospedes + ' ' + t.hosp : '', c.quartos != null ? c.quartos + ' ' + t.quartos : '', c.wc != null ? c.wc + ' ' + t.wc : ''].filter(Boolean).join(' · ')));
    c.descricao.split(/\n+/).slice(0, 12).forEach(function (p) { if (p.trim()) esq.appendChild(el('p', null, p)); });
    if (c.comodidades.length) { esq.appendChild(el('h4', null, t.comod)); var ul = el('ul', 'casa-comod'); c.comodidades.forEach(function (a) { ul.appendChild(el('li', null, a)); }); esq.appendChild(ul); }
    corpo.appendChild(esq);
    var dir = el('div', 'casa-reservar');
    dir.innerHTML = '<div class="cal"></div><div class="cal-sel"></div><label class="cal-hosp"></label><div class="cal-preco" aria-live="polite"></div>';
    var lab = dir.querySelector('.cal-hosp');
    lab.appendChild(document.createTextNode(t.pessoas + ' '));
    var sel = el('select'); sel.id = 'cal-hospedes';
    for (var i = 1; i <= (c.hospedes || 8); i++) { var o = el('option', null, String(i)); o.value = i; if (i === Math.min(2, c.hospedes || 2)) o.selected = true; sel.appendChild(o); }
    sel.addEventListener('change', cotar);
    lab.appendChild(sel);
    corpo.appendChild(dir);
    dlg.appendChild(corpo);
    desenharCal();
  }

  function desenharCal() {
    if (!dlg || !atual) return;
    var t = T[L()], cal = dlg.querySelector('.cal'), hojeS = iso(new Date(Date.now() - 36e5));
    cal.innerHTML = '';
    var nav = el('div', 'cal-nav');
    var ant = el('button', null, '‹'), seg = el('button', null, '›'); ant.type = seg.type = 'button';
    ant.disabled = mes0 <= new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
    ant.addEventListener('click', function () { mes0 = new Date(Date.UTC(mes0.getUTCFullYear(), mes0.getUTCMonth() - 1, 1)); desenharCal(); });
    seg.addEventListener('click', function () { mes0 = new Date(Date.UTC(mes0.getUTCFullYear(), mes0.getUTCMonth() + 1, 1)); desenharCal(); });
    nav.appendChild(ant); nav.appendChild(seg); cal.appendChild(nav);
    var meses = el('div', 'cal-meses');
    for (var k = 0; k < 2; k++) {
      var m = new Date(Date.UTC(mes0.getUTCFullYear(), mes0.getUTCMonth() + k, 1));
      var bloco = el('div', 'cal-mes');
      bloco.appendChild(el('b', null, t.meses[m.getUTCMonth()] + ' ' + m.getUTCFullYear()));
      var g = el('div', 'cal-grelha');
      t.dias.forEach(function (d) { g.appendChild(el('span', 'cal-ds', d)); });
      var off = (m.getUTCDay() + 6) % 7;
      for (var j = 0; j < off; j++) g.appendChild(el('span'));
      var n = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 0)).getUTCDate();
      for (var d = 1; d <= n; d++) {
        var s = iso(new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth(), d)));
        var info = dias[s];
        var livre = info ? info.l === 1 : false;
        // Dia de saída pode ser um dia ocupado (a noite anterior é que conta).
        // Com a entrada escolhida, só se pode sair até ao primeiro dia ocupado (inclusive).
        var aEscolherSaida = ent && !sai && s > ent;
        var ok = aEscolherSaida ? livreAte(ent, s) : livre;
        var b = el('button', 'cal-d', String(d)); b.type = 'button'; b.dataset.d = s;
        if (s < hojeS || !ok) { b.disabled = true; b.classList.add(livre ? 'fora' : 'ocup'); }
        if (ent && s === ent) b.classList.add('ini');
        if (sai && s === sai) b.classList.add('fim');
        if (ent && sai && s > ent && s < sai) b.classList.add('meio');
        b.title = s + ' · ' + (livre ? t.livre : t.ocupado);
        b.addEventListener('click', clicar);
        g.appendChild(b);
      }
      bloco.appendChild(g); meses.appendChild(bloco);
    }
    cal.appendChild(meses);
    var sel = dlg.querySelector('.cal-sel');
    sel.innerHTML = '';
    var fmt = function (s) { return new Intl.DateTimeFormat(LOC[L()], { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(s + 'T12:00:00Z')); };
    sel.appendChild(el('span', null, t.entrada + ': ' + (ent ? fmt(ent) : '—')));
    sel.appendChild(el('span', null, t.saida + ': ' + (sai ? fmt(sai) : '—')));
    if (ent) { var lim = el('button', 'cal-limpar', t.limpar); lim.type = 'button'; lim.addEventListener('click', function () { ent = sai = null; desenharCal(); }); sel.appendChild(lim); }
    if (!sai) {
      var p = dlg.querySelector('.cal-preco'); p.innerHTML = '';
      var min = ent && dias[ent] && dias[ent].m ? dias[ent].m : atual.minNoites;
      p.appendChild(el('p', 'cal-ajuda', (ent ? t.escolheS : t.escolhe) + (min > 1 ? ' ' + t.minimo + min + ' ' + t.noites + '.' : '')));
    }
  }

  function livreAte(a, b) {
    for (var d = a; d < b; d = addD(d, 1)) if (!dias[d] || dias[d].l !== 1) return false;
    return true;
  }

  function clicar(e) {
    var s = e.currentTarget.dataset.d;
    if (!ent || sai || s <= ent) { ent = s; sai = null; }
    else if (livreAte(ent, s)) { sai = s; }
    else { ent = s; sai = null; }
    desenharCal();
    if (sai) cotar();
  }

  var pedidoN = 0;
  function cotar() {
    if (!ent || !sai) return;
    var t = T[L()], p = dlg.querySelector('.cal-preco'), n = ++pedidoN;
    p.innerHTML = ''; p.appendChild(el('p', 'cal-ajuda', t.calc));
    pedir('/publico/cotacao', { casa: atual.id, entrada: ent, saida: sai, hospedes: +document.getElementById('cal-hospedes').value })
      .then(function (r) {
        if (n !== pedidoN) return;
        var q = r.cotacao; p.innerHTML = '';
        var dl = el('dl', 'cal-conta');
        q.componentes.forEach(function (c) { dl.appendChild(el('dt', null, L() === 'pt' ? (PT_COMP[c.nome.toLowerCase()] || c.nome) : c.nome)); dl.appendChild(el('dd', null, money(c.valor, q.moeda))); });
        dl.appendChild(el('dt', 'tot', t.total + ' · ' + q.noites + ' ' + t.noites)); dl.appendChild(el('dd', 'tot', money(q.total, q.moeda)));
        p.appendChild(dl);
        if (q.reservar) {
          var a = el('a', 'btn sol', t.reservar); a.href = q.reservar;
          a.addEventListener('click', function () { if (window.gtag) gtag('event', 'begin_checkout', { value: q.total, currency: q.moeda }); });
          p.appendChild(a); p.appendChild(el('p', 'cal-ajuda', t.seguro));
        } else p.appendChild(el('p', 'cal-ajuda', t.semLink));
      })
      .catch(function (err) {
        if (n !== pedidoN) return;
        p.innerHTML = ''; p.appendChild(el('p', 'cal-ajuda erro', L() === 'pt' && err.erro ? err.erro.charAt(0).toUpperCase() + err.erro.slice(1) + '.' : T[L()].erro));
      });
  }

  // Mudar de língua: voltar a desenhar.
  new MutationObserver(function () { if (casas.length) { cartoes(); if (dlg && dlg.open) desenhar(); } }).observe(root, { attributes: true, attributeFilter: ['data-lang'] });

  if (!sec.hasAttribute('data-api')) return;
  pedir('/publico/casas').then(function (r) {
    casas = (r.casas || []).filter(function (c) { return c && c.nome; });
    if (!casas.length) return;
    sec.hidden = false;
    document.querySelectorAll('[data-com-reservas]').forEach(function (e) { e.hidden = false; });
    document.querySelectorAll('[data-sem-reservas]').forEach(function (e) { e.hidden = true; });
    cartoes();
  }).catch(function () { /* sem reservas: fica a lista de espera */ });
})();
