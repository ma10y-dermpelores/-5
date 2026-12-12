/* ==========================================================================
   motion.js — плавность сайта (работает вместе с motion.css)
   Подключается в <head> БЕЗ defer: так блоки прячутся до первой отрисовки
   и не «мигают». Файл маленький, страницу не тормозит.

   Что делает:
     1. Плавно проявляет блоки при прокрутке (в том числе новости и отзывы,
        которые рисует другой скрипт уже после загрузки).
     2. Шапка: тень при прокрутке, полоса прогресса, подсветка текущего раздела.
     3. Плавная прокрутка к якорям с мягким разгоном и торможением.
     4. Плавный переход «Главная ↔ Новости» и между страницами сайта.
     5. Плавное включение режима для слабовидящих.
   Если у человека включено «уменьшить движение», ничего из этого не работает.
   ========================================================================== */
(function () {
  'use strict';

  var root = document.documentElement;
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;


  /* ---------- Переходы между страницами: запасной вариант ----------
     Нужен только браузерам без View Transitions (например, Firefox). */
  var hasPageTransitions = 'onpagereveal' in window;


  /* ---------- Переключение «Главная ↔ Новости» ----------
     index.html вызывает window.moViewSwap(функция). Если плавные переходы
     не поддерживаются, функция просто выполняется сразу. */
  window.moViewSwap = function (fn) {
    if (reduce || !document.startViewTransition) { fn(); return; }
    root.classList.add('mo-vt');
    root.style.scrollBehavior = 'auto';           // во время перехода страница не должна «ехать»
    var done = function () {
      root.classList.remove('mo-vt');
      root.style.scrollBehavior = '';
    };
    try {
      var t = document.startViewTransition(function () { fn(); });
      t.finished.then(done, done);
    } catch (e) { done(); fn(); }
  };

  if (reduce) {
    initHeader(false);                            // тень у шапки — без анимаций
    return;
  }

  root.classList.add('mo');
  if (!hasPageTransitions) root.classList.add('mo-fb');


  /* ======================================================================
     1. ПОЯВЛЕНИЕ БЛОКОВ ПРИ ПРОКРУТКЕ
     ====================================================================== */
  // Какие блоки анимируем. Всё, чего здесь нет, просто лежит на месте.
  var TARGETS = [
    '.banner img',                       // главный баннер (вариант «zoom»)
    '.tb-row .lead', '.tb-row .btns', '.facts > div',
    '.head', '.tile', '.tl', '.ev', '.quote',
    '#latest .card', '.rv', '.rv-empty', '.rv-src', '#links .chips',
    '.alist .art', '.filters', '.nmore', '.empty',
    '.nhero .crumbs', '.nhero .eyebrow', '.nhero h1', '.nhero p',
    '.cgrid > *', '.cpage > *', '.mapframe',
    '.page-body .wrap > p', '.prose > *',
    '.nf > *',
    '.hhero .wrap > *', '.hchips', '.hs', '.hquote', '.hrz-back', '.hp',
    '#contacts footer'
  ].join(',');

  var queue = [];          // блоки, найденные до того, как можно начинать
  var started = false;     // false, пока виден экран загрузки
  var io = null;

  function onIntersect(entries) {
    var visible = entries.filter(function (e) { return e.isIntersecting; });
    if (!visible.length) return;
    // Сверху вниз, слева направо: так задержки идут «лесенкой»
    visible.sort(function (a, b) {
      return (a.boundingClientRect.top - b.boundingClientRect.top) ||
             (a.boundingClientRect.left - b.boundingClientRect.left);
    });
    visible.forEach(function (e, n) {
      io.unobserve(e.target);
      e.target.style.setProperty('--i', Math.min(n, 7));
      e.target.classList.add('mo-in');
    });
  }

  function mark(el) {
    if (el.__mo) return;
    el.__mo = true;
    el.setAttribute('data-mo', el.matches('.banner img') ? 'zoom' : '');
    if (started && io) io.observe(el); else queue.push(el);
  }

  function scan(node) {
    if (node.nodeType !== 1) return;
    if (node.matches(TARGETS)) mark(node);
    var found = node.querySelectorAll(TARGETS);
    for (var i = 0; i < found.length; i++) mark(found[i]);
  }

  function revealAllNow() {
    var rest = document.querySelectorAll('[data-mo]:not(.mo-in)');
    for (var i = 0; i < rest.length; i++) rest[i].classList.add('mo-in');
  }

  function start() {
    if (started) return;
    started = true;
    if (!('IntersectionObserver' in window)) { queue.forEach(function (el) { el.classList.add('mo-in'); }); queue = []; return; }
    io = new IntersectionObserver(onIntersect, { threshold: 0.01, rootMargin: '0px 0px -7% 0px' });
    queue.forEach(function (el) { io.observe(el); });
    queue = [];
  }

  // Следим за появлением новых элементов ещё во время разбора страницы
  // (чтобы они были спрятаны до первой отрисовки) и после — для новостей и отзывов.
  var mo = new MutationObserver(function (list) {
    for (var i = 0; i < list.length; i++) {
      var added = list[i].addedNodes;
      for (var j = 0; j < added.length; j++) scan(added[j]);
    }
  });
  mo.observe(root, { childList: true, subtree: true });

  document.addEventListener('DOMContentLoaded', function () {
    scan(document.body);

    // Экран загрузки на index.html: ждём, пока он начнёт исчезать
    var pl = document.getElementById('preloader');
    if (pl && !pl.classList.contains('done')) {
      var go = function () { setTimeout(start, 200); };
      var watch = new MutationObserver(function () {
        if (pl.classList.contains('done') || !document.body.contains(pl)) { watch.disconnect(); go(); }
      });
      watch.observe(pl, { attributes: true, attributeFilter: ['class'] });
      watch.observe(document.body, { childList: true });
      setTimeout(start, 7000);                   // аварийно
    } else {
      start();
    }

    initHeader(true);
    initSmoothAnchors();
    initPageLeave();
    initThemeFade();

    // Страховка: через 6 секунд показываем всё, что ещё не проявилось
    setTimeout(revealAllNow, 6000);
  });


  /* ======================================================================
     2. ШАПКА: тень, полоса прогресса, подсветка раздела
     ====================================================================== */
  function initHeader(animated) {
    function init() {
      var header = document.querySelector('header');
      var bar = null;
      if (animated) {
        bar = document.createElement('div');
        bar.className = 'mo-progress';
        bar.setAttribute('aria-hidden', 'true');
        document.body.appendChild(bar);
      }

      // Разделы главной, за которыми следит меню
      var spyLinks = [];
      document.querySelectorAll('header nav a[href^="#"]').forEach(function (a) {
        var id = a.getAttribute('href').slice(1);
        if (!id || id === 'top' || id === 'news') return;
        var sec = document.getElementById(id);
        if (sec) spyLinks.push({ a: a, sec: sec });
      });

      var ticking = false;
      function update() {
        ticking = false;
        var y = window.pageYOffset;
        if (header) header.classList.toggle('is-scrolled', y > 8);

        if (bar) {
          var max = document.documentElement.scrollHeight - window.innerHeight;
          bar.style.setProperty('--mo-p', max > 0 ? Math.min(1, y / max).toFixed(4) : 0);
        }

        if (spyLinks.length) {
          var home = document.getElementById('home');
          var line = window.innerHeight * 0.35;      // «линия чтения» на 35% экрана
          var current = null;
          if (!home || !home.hidden) {
            spyLinks.forEach(function (s) {
              var r = s.sec.getBoundingClientRect();
              if (r.top <= line && r.bottom > line) current = s;
            });
          }
          spyLinks.forEach(function (s) { s.a.classList.toggle('spy', s === current); });
          root.classList.toggle('spy-on', !!current);
        }
      }
      function onScroll() { if (!ticking) { ticking = true; requestAnimationFrame(update); } }

      addEventListener('scroll', onScroll, { passive: true });
      addEventListener('resize', onScroll, { passive: true });
      addEventListener('hashchange', onScroll);
      update();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
    else init();
  }


  /* ======================================================================
     3. ПЛАВНАЯ ПРОКРУТКА К ЯКОРЯМ
     Перехватываем клики по ссылкам «#раздел» на главной и едем к разделу
     с плавным разгоном и торможением. Колесо мыши, касание или клавиша
     сразу прерывают движение.
     ====================================================================== */
  var anim = null;

  function cancelScroll() {
    if (anim) { cancelAnimationFrame(anim); anim = null; root.style.scrollBehavior = ''; }
  }

  function easeInOutCubic(t) { return t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }

  function scrollToY(y, done) {
    cancelScroll();
    var start = window.pageYOffset;
    var dist = Math.max(0, y) - start;
    if (Math.abs(dist) < 2) { if (done) done(); return; }

    var dur = Math.min(1500, Math.max(700, Math.abs(dist) * 0.5));
    var t0 = performance.now();
    root.style.scrollBehavior = 'auto';            // иначе браузерная плавность спорит с нашей

    (function step(now) {
      var p = Math.min(1, (now - t0) / dur);
      window.scrollTo(0, start + dist * easeInOutCubic(p));
      if (p < 1) { anim = requestAnimationFrame(step); }
      else { anim = null; root.style.scrollBehavior = ''; if (done) done(); }
    })(t0);
  }

  function initSmoothAnchors() {
    ['wheel', 'touchstart', 'keydown', 'mousedown'].forEach(function (ev) {
      addEventListener(ev, cancelScroll, { passive: true });
    });

    document.addEventListener('click', function (e) {
      if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      var a = e.target.closest && e.target.closest('a[href]');
      if (!a || a.target === '_blank' || a.hasAttribute('download')) return;

      var url;
      try { url = new URL(a.href, location.href); } catch (_) { return; }
      if (url.origin !== location.origin || url.pathname !== location.pathname || !url.hash) return;
      if (/^#news(-|$)/.test(url.hash)) return;     // новости обрабатывает сам index.html

      var home = document.getElementById('home');
      if (home && home.hidden) return;              // открыты новости: пусть работает обычный переход

      var y = 0, el = null;
      if (url.hash !== '#top') {
        var id = url.hash.slice(1);
        try { id = decodeURIComponent(id); } catch (_) {}
        el = document.getElementById(id);
        if (!el) return;
        var margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
        y = el.getBoundingClientRect().top + window.pageYOffset - margin;
      }

      e.preventDefault();
      scrollToY(y, function () {
        // Когда доехали, фиксируем адрес: index.html обновит заголовок вкладки и меню
        if (location.hash !== url.hash) location.hash = url.hash;
      });
    });
  }


  /* ======================================================================
     4. УХОД СО СТРАНИЦЫ (запасной вариант для Firefox и подобных)
     ====================================================================== */
  function initPageLeave() {
    if (hasPageTransitions) return;

    addEventListener('pageshow', function (e) {
      if (e.persisted) root.classList.remove('mo-leave');   // вернулись кнопкой «Назад»
    });

    document.addEventListener('click', function (e) {
      if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      var a = e.target.closest && e.target.closest('a[href]');
      if (!a || a.target === '_blank' || a.hasAttribute('download')) return;

      var url;
      try { url = new URL(a.href, location.href); } catch (_) { return; }
      if (url.origin !== location.origin || !/^https?:$/.test(url.protocol)) return;
      if (url.pathname === location.pathname) return;       // тот же документ — не уходим

      e.preventDefault();
      root.classList.add('mo-leave');
      setTimeout(function () { location.href = a.href; }, 260);
    });
  }


  /* ======================================================================
     5. ПЛАВНЫЙ РЕЖИМ ДЛЯ СЛАБОВИДЯЩИХ
     На 0,7 с включаем плавную смену цветов, потом выключаем — чтобы
     обычные hover-эффекты не страдали.
     ====================================================================== */
  function initThemeFade() {
    var btn = document.getElementById('lv');
    if (!btn) return;
    var timer;
    btn.addEventListener('click', function () {
      root.classList.add('mo-theme');
      clearTimeout(timer);
      timer = setTimeout(function () { root.classList.remove('mo-theme'); }, 700);
    }, true);
  }
})();
