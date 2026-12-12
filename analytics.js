/* ==========================================================================
   analytics.js — Google Analytics 4 с согласием посетителя

   Как работает:
     • Пока в GA_ID стоит заглушка (G-XXXXXXXXXX), скрипт ничего не делает:
       ни баннера, ни запросов к Google.
     • Когда задан настоящий идентификатор (переменная GA_ID в docker-compose
       или правка строки ниже), показывается баннер. Google Analytics
       загружается ТОЛЬКО после нажатия «Принять».
     • Выбор хранится в localStorage; изменить его можно по ссылке
       «Настройки cookie» в подвале (кнопка с атрибутом data-cookie-settings).
   ========================================================================== */
(function () {
  'use strict';

  var GA_ID = 'G-XXXXXXXXXX';          // ← сюда идентификатор из Google Analytics (Администратор → Потоки данных)
  var KEY = 'school5-cookie-consent';  // 'yes' | 'no'

  var configured = /^G-[A-Z0-9]{6,}$/.test(GA_ID) && GA_ID !== 'G-XXXXXXXXXX';

  function read() { try { return localStorage.getItem(KEY); } catch (_) { return null; } }
  function write(v) { try { localStorage.setItem(KEY, v); } catch (_) {} }

  var loaded = false;
  function loadGA() {
    if (loaded || !configured) return;
    loaded = true;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag('js', new Date());
    window.gtag('config', GA_ID, { anonymize_ip: true });
    var s = document.createElement('script');
    s.async = true;
    s.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(GA_ID);
    document.head.appendChild(s);
  }

  function banner() {
    if (document.getElementById('cc')) return;
    var box = document.createElement('div');
    box.className = 'cc';
    box.id = 'cc';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Согласие на cookie');
    box.innerHTML =
      '<p>Сайт использует Google Analytics, чтобы понимать, какие страницы читают чаще. ' +
      'Аналитика включится только с вашего согласия. ' +
      '<a href="privacy.html#cookies">Подробнее</a></p>' +
      '<div class="row"><button type="button" data-v="yes">Принять</button>' +
      '<button type="button" class="ghost" data-v="no">Отклонить</button></div>';
    box.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-v]');
      if (!b) return;
      write(b.getAttribute('data-v'));
      box.remove();
      if (b.getAttribute('data-v') === 'yes') loadGA();
    });
    document.body.appendChild(box);
  }

  function init() {
    // Кнопки «Настройки cookie» показываем только если аналитика вообще подключена
    document.querySelectorAll('[data-cookie-settings]').forEach(function (el) {
      if (!configured) { el.hidden = true; return; }
      el.addEventListener('click', function (e) { e.preventDefault(); banner(); });
    });

    if (!configured) return;
    var v = read();
    if (v === 'yes') loadGA();
    else if (v !== 'no') banner();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
