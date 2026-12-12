/* ==========================================================================
   АДМИН-ПАНЕЛЬ · РАЗДЕЛ «ИСТОРИЯ ШКОЛЫ»

   Отдельный файл, чтобы не трогать admin.js. Он сам:
     · показывает пункт меню только директору;
     · переключает экраны (прячет остальные и возвращает их, когда нажали
       другой пункт меню);
     · общается с api.php: history, history_meta, history_save,
       history_move, history_delete и upload (загрузка фото).

   Данные хранятся в data/private/history.json, а для сайта api.php
   каждый раз пересобирает data/history.json (только видимые разделы).
   ========================================================================== */
(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const view = $('#view-history');
  const openBtn = $('#h-open');
  const menuExtra = $('#menu-extra');
  const app = $('#app');
  if (!view || !openBtn || !menuExtra || !app) return;

  const state = { data: null, photo: '' };

  /* ---------- Мелочи ---------- */

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function toast(text, bad = false) {
    const box = $('#toasts');
    if (!box) return;
    const el = document.createElement('div');
    el.className = 'toast' + (bad ? ' bad' : '');
    el.textContent = text;
    box.appendChild(el);
    setTimeout(() => el.remove(), 3800);
  }

  async function api(action, data) {
    const res = await fetch('api.php?a=' + encodeURIComponent(action), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
      body: JSON.stringify(data || {}),
    });
    let json = {};
    try { json = await res.json(); } catch (e) { /* пустой ответ */ }
    if (!res.ok) throw new Error(json.error || 'Ошибка сервера (' + res.status + ')');
    return json;
  }

  async function uploadPhoto(file) {
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch('api.php?a=upload', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'X-Requested-With': 'fetch' },   // Content-Type браузер поставит сам
      body: fd,
    });
    let json = {};
    try { json = await res.json(); } catch (e) { /* пустой ответ */ }
    if (!res.ok) throw new Error(json.error || 'Не удалось загрузить фото');
    return json.url;
  }

  /* Тот же разбор текста, что в api.php (text_to_html) — для предпросмотра */
  function textToHtml(text) {
    const out = [];
    let list = [];
    const flush = () => { if (list.length) out.push('<ul>' + list.join('') + '</ul>'); list = []; };
    String(text).split(/\n\s*\n/).forEach((block) => {
      block.split('\n').forEach((raw) => {
        const line = raw.trim();
        if (!line) return;
        if (line.startsWith('- ')) { list.push('<li>' + esc(line.slice(2)) + '</li>'); return; }
        flush();
        out.push(line.startsWith('## ') ? '<h3>' + esc(line.slice(3)) + '</h3>' : '<p>' + esc(line) + '</p>');
      });
      flush();
    });
    return out.join('');
  }

  /* ---------- Показ и скрытие экрана ---------- */

  function show() {
    document.querySelectorAll('.content > section').forEach((s) => { s.hidden = s !== view; });
    document.querySelectorAll('#menu button').forEach((b) => b.classList.remove('is-active'));
    openBtn.classList.add('is-active');
    load();
  }

  function hide() {
    view.hidden = true;
    openBtn.classList.remove('is-active');
  }

  openBtn.addEventListener('click', show);

  // Нажали любой другой пункт меню (или ссылку «Сменить пароль») — наш экран уходит,
  // а нужный показывает admin.js.
  document.addEventListener('click', (e) => {
    if (e.target.closest('#menu button, [data-go]')) hide();
  });

  /* ---------- Пункт меню только для директора ---------- */

  async function refreshAccess() {
    try {
      const res = await fetch('api.php?a=status', { credentials: 'same-origin' });
      const j = await res.json();
      const ok = !!(j.auth && j.user && j.user.role === 'director');
      menuExtra.hidden = !ok;
      if (!ok) hide();
    } catch (e) { /* сеть недоступна — пункт остаётся скрытым */ }
  }

  new MutationObserver(() => {
    if (app.hidden) hide();          // вышли из панели
    else refreshAccess();            // вошли
  }).observe(app, { attributes: true, attributeFilter: ['hidden'] });
  if (!app.hidden) refreshAccess();

  /* ---------- Загрузка и список ---------- */

  async function load() {
    try {
      const j = await api('history');
      state.data = j.history;
      renderMeta();
      renderList();
      if (!$('#h-id').value && !$('#h-ttl').value) resetEditor();
    } catch (e) {
      toast(e.message, true);
    }
  }

  function renderMeta() {
    const m = state.data.meta;
    $('#hm-title').value = m.title || '';
    $('#hm-intro').value = m.intro || '';
    $('#hm-quote').value = m.quote || '';
    $('#hm-note').value = m.quote_note || '';
  }

  function renderList() {
    const box = $('#h-list');
    const list = state.data.sections;
    if (!list.length) {
      box.innerHTML = '<div class="empty">Разделов пока нет. Нажмите «Новый раздел».</div>';
      return;
    }
    const editingId = $('#h-id').value;
    box.innerHTML = list.map((s, i) => {
      const thumb = s.img
        ? '<div class="post-thumb" style="background-image:url(\'' + esc(s.img) + '\')"></div>'
        : '<div class="post-thumb is-empty">без фото</div>';
      return '<div class="post' + (s.show ? '' : ' is-hidden') + (s.id === editingId ? ' is-editing' : '') + '" data-id="' + esc(s.id) + '">' +
        thumb +
        '<div>' +
          '<h3>' + esc(s.title) + '</h3>' +
          '<div class="post-meta">' +
            (s.group === 'pages' ? '<span class="badge">Раздел школы</span>' : '') +
            (s.year ? '<span>' + esc(s.year) + '</span>' : '') +
            (s.show ? '' : '<span class="badge bad">Скрыт с сайта</span>') +
          '</div>' +
          '<div class="row">' +
            '<button class="btn soft small" type="button" data-act="up" title="Выше"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
            '<button class="btn soft small" type="button" data-act="down" title="Ниже"' + (i === list.length - 1 ? ' disabled' : '') + '>↓</button>' +
            '<button class="btn soft small" type="button" data-act="edit">Изменить</button>' +
            '<button class="btn danger small" type="button" data-act="del">Удалить</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  $('#h-list').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const id = btn.closest('.post').dataset.id;
    const sec = state.data.sections.find((s) => s.id === id);
    if (!sec) return;

    try {
      if (btn.dataset.act === 'edit') {
        fillEditor(sec);
        $('#h-editor').scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (btn.dataset.act === 'up' || btn.dataset.act === 'down') {
        await api('history_move', { id, dir: btn.dataset.act === 'up' ? -1 : 1 });
        await load();
      } else if (btn.dataset.act === 'del') {
        if (!confirm('Удалить раздел «' + sec.title + '»? Это нельзя отменить.')) return;
        await api('history_delete', { id });
        if ($('#h-id').value === id) resetEditor();
        toast('Раздел удалён');
        await load();
      }
    } catch (err) {
      toast(err.message, true);
    }
  });

  /* ---------- Шапка страницы ---------- */

  $('#h-meta-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('history_meta', {
        title: $('#hm-title').value,
        intro: $('#hm-intro').value,
        quote: $('#hm-quote').value,
        quote_note: $('#hm-note').value,
      });
      toast('Шапка страницы сохранена');
      await load();
    } catch (err) {
      toast(err.message, true);
    }
  });

  /* ---------- Редактор раздела ---------- */

  function setPhoto(path) {
    state.photo = path || '';
    const img = $('#h-photo-img');
    img.hidden = !state.photo;
    if (state.photo) img.src = state.photo + '?' + Date.now();
    $('#h-photo-info').textContent = state.photo ? 'Фото выбрано' : 'Фото не выбрано';
    $('#h-photo-label').textContent = state.photo ? 'Заменить' : 'Выбрать';
    $('#h-photo-remove').hidden = !state.photo;
  }

  function setMode(preview) {
    $('#h-mode-write').setAttribute('aria-pressed', String(!preview));
    $('#h-mode-preview').setAttribute('aria-pressed', String(preview));
    $('#h-write').hidden = preview;
    $('#h-preview').hidden = !preview;
    if (preview) $('#h-preview').innerHTML = textToHtml($('#h-text').value) || '<p class="muted">Текст пока пуст.</p>';
  }

  function resetEditor() {
    $('#h-id').value = '';
    $('#h-year').value = '';
    $('#h-group').value = 'history';
    $('#h-link').value = '';
    $('#h-ttl').value = '';
    $('#h-text').value = '';
    $('#h-show').checked = true;
    $('#h-editor-title').textContent = 'Новый раздел';
    setPhoto('');
    setMode(false);
    if (state.data) renderList();
  }

  function fillEditor(sec) {
    $('#h-id').value = sec.id;
    $('#h-year').value = sec.year || '';
    $('#h-group').value = sec.group === 'pages' ? 'pages' : 'history';
    $('#h-link').value = sec.link || '';
    $('#h-ttl').value = sec.title || '';
    $('#h-text').value = sec.text || '';
    $('#h-show').checked = !!sec.show;
    $('#h-editor-title').textContent = 'Изменение раздела';
    setPhoto(sec.img);
    setMode(false);
    renderList();
  }

  $('#h-new').addEventListener('click', () => {
    resetEditor();
    $('#h-editor').scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('#h-ttl').focus({ preventScroll: true });
  });
  $('#h-cancel').addEventListener('click', resetEditor);

  $('#h-mode-write').addEventListener('click', () => setMode(false));
  $('#h-mode-preview').addEventListener('click', () => setMode(true));

  // Кнопки «Подзаголовок» и «Список» ставят пометку в начало текущей строки
  document.querySelectorAll('[data-htool]').forEach((b) => b.addEventListener('click', () => {
    const ta = $('#h-text');
    const mark = b.dataset.htool;
    const start = ta.value.lastIndexOf('\n', ta.selectionStart - 1) + 1;
    ta.value = ta.value.slice(0, start) + mark + ta.value.slice(start);
    ta.focus();
    ta.selectionStart = ta.selectionEnd = ta.selectionStart + mark.length;
  }));

  $('#h-photo-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    $('#h-photo-info').textContent = 'Загружаю…';
    try {
      setPhoto(await uploadPhoto(file));
    } catch (err) {
      setPhoto(state.photo);
      toast(err.message, true);
    }
  });
  $('#h-photo-remove').addEventListener('click', () => setPhoto(''));

  $('#h-editor').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('history_save', {
        id: $('#h-id').value,
        year: $('#h-year').value,
        title: $('#h-ttl').value,
        text: $('#h-text').value,
        img: state.photo,
        show: $('#h-show').checked,
        group: $('#h-group').value,
        link: $('#h-link').value,
      });
      toast('Раздел сохранён');
      resetEditor();
      await load();
    } catch (err) {
      toast(err.message, true);
    }
  });
})();
