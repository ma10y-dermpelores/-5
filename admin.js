/* ==========================================================================
   АДМИН-ПАНЕЛЬ · ЛОГИКА

   СОДЕРЖАНИЕ
     1. Мелкие помощники и состояние
     2. Связь с сервером (api.php)
     3. Вход, выход, запуск
     4. Переключение разделов
     5. Новости: список
     6. Новости: редактор
     7. Сотрудники
     8. Профиль и смена пароля
   ========================================================================== */
(() => {
  'use strict';


  /* ========================================================================
     1. МЕЛКИЕ ПОМОЩНИКИ И СОСТОЯНИЕ
     ======================================================================== */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  const ROLE_NAME = { director: 'Директор', teacher: 'Учитель' };
  const DEFAULT_CATS = ['Новости', 'Объявления', 'Конкурсы'];

  /** Всё, что меняется по ходу работы, лежит в одном месте. */
  const state = {
    me: null,          // кто вошёл
    posts: [],         // посты, которые сервер разрешил видеть
    users: [],         // сотрудники (только для директора)
    filter: 'all',     // all | pub | draft
    editId: null,      // id редактируемого поста (null — новый)
    img: '',           // путь к фото редактируемого поста
    userDialogMode: 'create',
  };

  /** Экранирует текст, чтобы его можно было безопасно вставить в HTML. */
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /** Рисует аватар: фото, если есть, иначе инициалы. */
  function paintAvatar(el, user) {
    if (user.photo) {
      el.textContent = '';
      const img = document.createElement('img');
      img.alt = '';
      img.src = user.photo;
      el.append(img);
    } else {
      el.textContent = initials(user.name);
    }
  }
  const avatarHtml = (u) => u.photo
    ? `<span class="avatar"><img src="${esc(u.photo)}" alt=""></span>`
    : `<span class="avatar">${esc(initials(u.name))}</span>`;

  const today = () => new Date().toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });

  const initials = (name) => String(name).split(/\s+/).filter(Boolean).slice(0, 2)
    .map((w) => w[0].toUpperCase()).join('') || '?';

  /** Всплывающее уведомление. */
  function toast(text, bad = false) {
    const el = document.createElement('div');
    el.className = 'toast' + (bad ? ' bad' : '');
    el.textContent = text;
    $('#toasts').append(el);
    setTimeout(() => el.remove(), 3800);
  }


  /* ========================================================================
     2. СВЯЗЬ С СЕРВЕРОМ
     ======================================================================== */
  /**
   * Вызывает действие сервера. Возвращает ответ или бросает Error с понятным текстом.
   * body — объект (уйдёт как JSON) или FormData (для файлов).
   */
  async function api(action, body, method = 'POST') {
    const opts = { method, credentials: 'same-origin', headers: { 'X-Requested-With': 'fetch' } };
    if (method === 'POST') {
      if (body instanceof FormData) {
        opts.body = body;
      } else {
        opts.headers['Content-Type'] = 'application/json';
        opts.body = JSON.stringify(body || {});
      }
    }

    let res;
    try {
      res = await fetch('api.php?a=' + action, opts);
    } catch {
      throw new Error('Нет связи с сервером');
    }

    let data = {};
    let raw = '';
    let parsed = false;
    try { raw = await res.text(); data = JSON.parse(raw); parsed = true; } catch { /* ответ не JSON */ }
    if (res.ok && (!parsed || data === null || typeof data !== 'object' || Array.isArray(data))) {
      throw new Error('Сервер ответил не так, как ожидалось: ' + raw.replace(/<[^>]*>/g, ' ').trim().slice(0, 160));
    }

    if (!res.ok) {
      // Сессия закончилась, пока человек работал — возвращаем на экран входа
      if (res.status === 401 && state.me) { state.me = null; showLogin('Сессия закончилась. Войдите снова.'); }
      throw new Error(data.error || 'Сервер недоступен. Откройте сайт через Docker или PHP-хостинг');
    }
    return data;
  }

  /** Обёртка для кнопок: показывает ошибку уведомлением. */
  async function attempt(fn) {
    try { return await fn(); } catch (err) { toast(err.message, true); }
  }


  /* ========================================================================
     3. ВХОД, ВЫХОД, ЗАПУСК
     ======================================================================== */
  function showLogin(message = '') {
    $('#app').hidden = true;
    $('#login-screen').hidden = false;
    $('#login-error').textContent = message;
    $('#login-pass').value = '';
    $('#login-name').focus();
  }

  function showApp() {
    const me = state.me;
    $('#login-screen').hidden = true;
    $('#app').hidden = false;

    $('#who-name').textContent = me.name;
    $('#who-role').textContent = ROLE_NAME[me.role];
    paintAvatar($('#who-avatar'), me);
    paintAvatar($('#pf-avatar'), me);
    $('#pf-photo-remove').hidden = !me.photo;
    $$('[data-director]').forEach((el) => { el.hidden = me.role !== 'director'; });
    $('#default-pw').hidden = !me.default_pw;

    fillNameForm(me);
    $('#pf-login').textContent = me.login;
    $('#pf-role').textContent = ROLE_NAME[me.role];
    $('#posts-sub').textContent = me.role === 'director'
      ? 'Все посты школы: свои и учителей.'
      : 'Ваши посты. Опубликованные сразу появляются на сайте.';

    resetEditor();
    setView('posts');
    attempt(loadPosts);
  }

  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.submitter;
    btn.disabled = true;
    try {
      const res = await api('login', { login: $('#login-name').value, password: $('#login-pass').value });
      state.me = res.user;
      showApp();
    } catch (err) {
      $('#login-error').textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });

  $('#logout').addEventListener('click', async () => {
    await attempt(() => api('logout'));
    state.me = null;
    showLogin();
  });

  /** Проверяем, не вошли ли мы уже (сессия живёт, пока открыт браузер). */
  async function boot() {
    try {
      const res = await api('status', null, 'GET');
      if (res.auth) { state.me = res.user; showApp(); } else { showLogin(); }
    } catch (err) {
      showLogin(err.message);
    }
  }


  /* ========================================================================
     4. ПЕРЕКЛЮЧЕНИЕ РАЗДЕЛОВ
     ======================================================================== */
  function setView(name) {
    if (name === 'staff' && state.me.role !== 'director') name = 'posts';
    ['posts', 'staff', 'profile'].forEach((v) => { $('#view-' + v).hidden = v !== name; });
    $$('#menu button').forEach((b) => b.classList.toggle('is-active', b.dataset.view === name));
    if (name === 'staff') {
      // Ошибку показываем прямо в разделе, а не только всплывающей подсказкой
      loadUsers().catch((err) => {
        $('#staff').innerHTML = '<p class="error">Не удалось загрузить сотрудников: ' + esc(err.message) + '</p>';
      });
    }
  }

  $('#menu').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-view]');
    if (b) setView(b.dataset.view);
  });
  $('[data-go]').addEventListener('click', (e) => setView(e.currentTarget.dataset.go));


  /* ========================================================================
     5. НОВОСТИ: СПИСОК
     ======================================================================== */
  async function loadPosts() {
    state.posts = (await api('posts')).posts;
    renderFilters();
    renderPosts();
    renderCategories();
  }

  function renderFilters() {
    const count = (s) => state.posts.filter((p) => s === 'all' || p.status === s).length;
    const tabs = [['all', 'Все'], ['pub', 'Опубликованные'], ['draft', 'Черновики']];
    $('#filters').innerHTML = tabs.map(([key, label]) =>
      `<button type="button" data-filter="${key}" aria-pressed="${state.filter === key}">${label} · ${count(key)}</button>`
    ).join('');
  }

  function renderPosts() {
    const list = state.posts.filter((p) => state.filter === 'all' || p.status === state.filter);
    const isDirector = state.me.role === 'director';

    if (!list.length) {
      $('#posts').innerHTML = `<div class="empty">${
        state.posts.length ? 'В этой вкладке пока пусто.' : 'Постов пока нет. Напишите первый — форма справа.'}</div>`;
      return;
    }

    $('#posts').innerHTML = list.map((p) => {
      const pub = p.status === 'pub';
      return `
        <article class="post${p.id === state.editId ? ' is-editing' : ''}">
          <div class="post-thumb"${p.img ? ` style="background-image:url('${esc(p.img)}')"` : ''}></div>
          <div>
            <h3>${esc(p.title)}</h3>
            <div class="post-meta">
              <span class="badge ${pub ? 'ok' : ''}">${pub ? 'На сайте' : 'Черновик'}</span>
              <span>${esc(p.when)}</span>
              <span>${esc(p.cat)}</span>
              ${isDirector ? `<span>${esc(p.author_name)}</span>` : ''}
            </div>
            <div class="row">
              <button class="btn soft small" type="button" data-act="edit" data-id="${esc(p.id)}">Править</button>
              <button class="btn soft small" type="button" data-act="toggle" data-id="${esc(p.id)}">${pub ? 'Снять с сайта' : 'Опубликовать'}</button>
              <button class="btn danger small" type="button" data-act="delete" data-id="${esc(p.id)}">Удалить</button>
            </div>
          </div>
        </article>`;
    }).join('');
  }

  /** Подсказки рубрик в поле «Рубрика»: стандартные + уже использованные. */
  function renderCategories() {
    const cats = new Set([...DEFAULT_CATS, ...state.posts.map((p) => p.cat)]);
    $('#cats').innerHTML = [...cats].map((c) => `<option value="${esc(c)}">`).join('');
  }

  $('#filters').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-filter]');
    if (!b) return;
    state.filter = b.dataset.filter;
    renderFilters();
    renderPosts();
  });

  $('#posts').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const post = state.posts.find((p) => p.id === b.dataset.id);
    if (!post) return;

    if (b.dataset.act === 'edit') {
      fillEditor(post);
    } else if (b.dataset.act === 'toggle') {
      const status = post.status === 'pub' ? 'draft' : 'pub';
      attempt(async () => {
        await api('post_status', { id: post.id, status });
        toast(status === 'pub' ? 'Опубликовано' : 'Снято с сайта');
        await loadPosts();
      });
    } else if (b.dataset.act === 'delete') {
      if (!confirm(`Удалить пост «${post.title}»? Это нельзя отменить.`)) return;
      attempt(async () => {
        await api('post_delete', { id: post.id });
        toast('Удалено');
        if (state.editId === post.id) resetEditor();
        await loadPosts();
      });
    }
  });


  /* ========================================================================
     6. НОВОСТИ: РЕДАКТОР
     ======================================================================== */
  const F = {
    title: $('#f-title'), cat: $('#f-cat'), when: $('#f-when'),
    lead: $('#f-lead'), text: $('#f-text'),
  };

  function resetEditor() {
    state.editId = null;
    state.img = '';
    F.title.value = F.cat.value = F.lead.value = F.text.value = '';
    F.when.value = today();
    $('#editor-title').textContent = 'Новый пост';
    $('#save-pub').textContent = 'Опубликовать';
    $('#f-photo').value = '';
    showWritePane(true);
    updateLeadCount();
    updatePhoto();
    if (state.posts.length) renderPosts();
  }

  function fillEditor(p) {
    state.editId = p.id;
    state.img = p.img || '';
    F.title.value = p.title;
    F.cat.value = p.cat;
    F.when.value = p.when;
    F.lead.value = p.lead;
    F.text.value = p.text || '';
    $('#editor-title').textContent = 'Редактирование';
    $('#save-pub').textContent = p.status === 'pub' ? 'Обновить на сайте' : 'Опубликовать';
    showWritePane(true);
    updateLeadCount();
    updatePhoto();
    renderPosts();
    F.title.scrollIntoView({ behavior: 'smooth', block: 'center' });
    F.title.focus({ preventScroll: true });
  }

  function updateLeadCount() {
    $('#lead-count').textContent = `${F.lead.value.length} / 220`;
  }
  F.lead.addEventListener('input', updateLeadCount);

  /* --- Текст: кнопки форматирования и предпросмотр ----------------------- */

  /** Ставит «## » или «- » в начало выделенных строк (или снимает, если уже стоит). */
  $$('.tools button').forEach((btn) => btn.addEventListener('click', () => {
    const mark = btn.dataset.tool, ta = F.text;
    const start = ta.value.lastIndexOf('\n', ta.selectionStart - 1) + 1;
    let end = ta.value.indexOf('\n', ta.selectionEnd);
    if (end === -1) end = ta.value.length;

    const lines = ta.value.slice(start, end).split('\n');
    const allMarked = lines.every((l) => l.startsWith(mark));
    const changed = lines.map((l) => allMarked ? l.slice(mark.length) : (l.startsWith(mark) ? l : mark + l)).join('\n');

    ta.setRangeText(changed, start, end, 'select');
    ta.focus();
  }));

  /** Тот же разбор текста, что и на сервере (api.php → text_to_html). */
  function toHtml(text) {
    const out = [];
    let list = [];
    const flush = () => { if (list.length) out.push(`<ul>${list.join('')}</ul>`); list = []; };

    text.split(/\n\s*\n/).forEach((block) => {
      block.split('\n').forEach((raw) => {
        const line = raw.trim();
        if (!line) return;
        if (line.startsWith('- ')) { list.push(`<li>${esc(line.slice(2))}</li>`); return; }
        flush();
        out.push(line.startsWith('## ') ? `<h3>${esc(line.slice(3))}</h3>` : `<p>${esc(line)}</p>`);
      });
      flush();
    });
    return out.join('');
  }

  function showWritePane(write) {
    $('#write-pane').hidden = !write;
    $('#preview-pane').hidden = write;
    $('#mode-write').setAttribute('aria-pressed', String(write));
    $('#mode-preview').setAttribute('aria-pressed', String(!write));
    if (!write) {
      const pic = state.img ? `<p><img src="${esc(state.img)}" alt=""></p>` : '';
      $('#preview-pane').innerHTML = pic + (toHtml(F.text.value) || '<p class="muted">Текст пока пуст.</p>');
    }
  }
  $('#mode-write').addEventListener('click', () => showWritePane(true));
  $('#mode-preview').addEventListener('click', () => showWritePane(false));

  /* --- Фото ---------------------------------------------------------------- */

  function updatePhoto() {
    const has = Boolean(state.img);
    $('#photo-img').hidden = !has;
    if (has) $('#photo-img').src = state.img;
    $('#photo-info').textContent = has ? 'Фото добавлено' : 'Фото не выбрано';
    $('#photo-label').textContent = has ? 'Заменить' : 'Выбрать';
    $('#photo-remove').hidden = !has;
  }

  /** Уменьшает фото с телефона до 1600 px по длинной стороне — быстрее грузится. */
  function shrinkImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const im = new Image();
      im.onload = () => {
        URL.revokeObjectURL(url);
        const k = Math.min(1, 1600 / Math.max(im.width, im.height));
        const c = document.createElement('canvas');
        c.width = Math.round(im.width * k);
        c.height = Math.round(im.height * k);
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
        c.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Не удалось обработать фото')), 'image/jpeg', 0.85);
      };
      im.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Это не картинка')); };
      im.src = url;
    });
  }

  $('#f-photo').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    attempt(async () => {
      $('#photo-info').textContent = 'Загружаю…';
      try {
        const form = new FormData();
        form.append('file', await shrinkImage(file), 'photo.jpg');
        state.img = (await api('upload', form)).url;
      } finally {
        e.target.value = '';
        updatePhoto();
      }
    });
  });

  $('#photo-remove').addEventListener('click', () => { state.img = ''; updatePhoto(); });

  /* --- Сохранение --------------------------------------------------------- */

  function savePost(status) {
    if (!F.title.value.trim()) { toast('Введите заголовок', true); F.title.focus(); return; }
    attempt(async () => {
      await api('post_save', {
        id: state.editId, status, img: state.img,
        title: F.title.value, cat: F.cat.value, when: F.when.value,
        lead: F.lead.value, text: F.text.value,
      });
      toast(status === 'pub' ? 'Опубликовано' : 'Черновик сохранён');
      resetEditor();
      await loadPosts();
    });
  }
  $('#save-pub').addEventListener('click', () => savePost('pub'));
  $('#save-draft').addEventListener('click', () => savePost('draft'));
  $('#cancel-edit').addEventListener('click', resetEditor);
  $('#new-post').addEventListener('click', () => { resetEditor(); F.title.focus(); });
  $('#editor').addEventListener('submit', (e) => e.preventDefault());


  /* ========================================================================
     7. СОТРУДНИКИ (только директор)
     ======================================================================== */
  async function loadUsers() {
    state.users = (await api('users')).users;
    renderUsers();
  }

  function renderUsers() {
    $('#staff').innerHTML = state.users.map((u) => {
      const self = u.login === state.me.login;
      return `
        <article class="person${u.active ? '' : ' is-off'}">
          ${avatarHtml(u)}
          <div>
            <b>${esc(u.name)}</b>${self ? ' <span class="muted">(это вы)</span>' : ''}
            <div class="person-meta">
              <span>${esc(u.login)}</span>
              <span class="badge">${ROLE_NAME[u.role]}</span>
              <span class="badge ${u.active ? 'ok' : 'bad'}">${u.active ? 'Доступ открыт' : 'Доступ закрыт'}</span>
              <span>Постов: ${u.posts}</span>
            </div>
          </div>
          <div class="row">
            <button class="btn soft small" type="button" data-act="edit" data-login="${esc(u.login)}">Изменить</button>
            ${self ? '' : `
              <button class="btn soft small" type="button" data-act="toggle" data-login="${esc(u.login)}">${u.active ? 'Закрыть доступ' : 'Открыть доступ'}</button>
              <button class="btn danger small" type="button" data-act="delete" data-login="${esc(u.login)}">Удалить</button>`}
          </div>
        </article>`;
    }).join('');
  }

  $('#staff').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const user = state.users.find((u) => u.login === b.dataset.login);
    if (!user) return;

    if (b.dataset.act === 'edit') {
      openUserDialog(user);
    } else if (b.dataset.act === 'toggle') {
      attempt(async () => {
        await api('user_update', { login: user.login, active: !user.active });
        toast(user.active ? 'Доступ закрыт' : 'Доступ открыт');
        await loadUsers();
      });
    } else if (b.dataset.act === 'delete') {
      if (!confirm(`Удалить сотрудника «${user.name}»? Его посты останутся на сайте.`)) return;
      attempt(async () => {
        await api('user_delete', { login: user.login });
        toast('Сотрудник удалён');
        await loadUsers();
      });
    }
  });

  /* --- Окно «Сотрудник» ---------------------------------------------------- */
  const UD = {
    dialog: $('#user-dialog'), name: $('#ud-name'), login: $('#ud-login'),
    role: $('#ud-role'), pass: $('#ud-pass'), error: $('#ud-error'),
  };

  function openUserDialog(user = null) {
    const edit = Boolean(user);
    state.userDialogMode = edit ? 'update' : 'create';
    UD.error.textContent = '';

    $('#ud-title').textContent = edit ? 'Изменить сотрудника' : 'Новый сотрудник';
    UD.name.value = user?.name ?? '';
    UD.login.value = user?.login ?? '';
    UD.login.readOnly = edit;                      // логин не меняется
    UD.role.value = user?.role ?? 'teacher';
    UD.role.disabled = Boolean(user && user.login === state.me.login);
    UD.pass.value = '';
    UD.pass.required = !edit;
    $('#ud-pass-label').textContent = edit ? 'Новый пароль' : 'Пароль';
    $('#ud-pass-hint').textContent = edit
      ? 'Оставьте пустым, если пароль менять не нужно.'
      : 'Не короче 8 символов. Передайте его сотруднику — потом он сможет сменить его сам.';

    UD.dialog.showModal();
    (edit ? UD.name : UD.name).focus();
  }

  /** Читаемый пароль без похожих символов (нет 0/O, 1/l/I). */
  function makePassword() {
    const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
    const bytes = crypto.getRandomValues(new Uint8Array(10));
    return [...bytes].map((b) => abc[b % abc.length]).join('');
  }

  $('#add-user').addEventListener('click', () => openUserDialog());
  $('#ud-cancel').addEventListener('click', () => UD.dialog.close());
  $('#ud-gen').addEventListener('click', () => { UD.pass.value = makePassword(); UD.pass.type = 'text'; });

  $('#user-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#ud-save');
    btn.disabled = true;
    UD.error.textContent = '';
    try {
      const body = { name: UD.name.value, login: UD.login.value, role: UD.role.value, password: UD.pass.value };
      await api(state.userDialogMode === 'create' ? 'user_create' : 'user_update', body);
      UD.dialog.close();
      toast(state.userDialogMode === 'create' ? 'Сотрудник добавлен' : 'Изменения сохранены');
      await loadUsers();
    } catch (err) {
      UD.error.textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });


  /* ========================================================================
     8. ПРОФИЛЬ И СМЕНА ПАРОЛЯ
     ======================================================================== */
  $('#pass-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#pw-error');
    err.textContent = '';
    if ($('#pw-new').value !== $('#pw-new2').value) { err.textContent = 'Новые пароли не совпадают'; return; }

    try {
      await api('password', { old: $('#pw-old').value, new: $('#pw-new').value });
      e.target.reset();
      state.me.default_pw = false;
      $('#default-pw').hidden = true;
      toast('Пароль изменён');
    } catch (ex) {
      err.textContent = ex.message;
    }
  });


/** ФИО: поля Фамилия / Имя / Отчество. Если части не сохранены, делим имя по пробелам. */
  function fillNameForm(me) {
    let { last, first, middle } = me;
    if (!last && !first) {
      const w = String(me.name || '').split(/\s+/).filter(Boolean);
      [last, first, middle] = [w[0] || '', w[1] || '', w.slice(2).join(' ')];
    }
    $('#nm-last').value = last || '';
    $('#nm-first').value = first || '';
    $('#nm-middle').value = middle || '';
  }

  $('#name-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#nm-error');
    err.textContent = '';
    try {
      const { user } = await api('profile_update', {
        last: $('#nm-last').value, first: $('#nm-first').value, middle: $('#nm-middle').value,
      });
      state.me = user;
      $('#who-name').textContent = user.name;
      paintAvatar($('#who-avatar'), user);
      paintAvatar($('#pf-avatar'), user);
      fillNameForm(user);
      toast('Данные сохранены');
    } catch (ex) {
      err.textContent = ex.message;
    }
  });

/** Фото профиля: загружаем файл, затем сохраняем путь у сотрудника. */
  function applyPhoto(user) {
    state.me = user;
    paintAvatar($('#who-avatar'), user);
    paintAvatar($('#pf-avatar'), user);
    $('#pf-photo-remove').hidden = !user.photo;
  }

  $('#pf-photo').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    attempt(async () => {
      try {
        const form = new FormData();
        form.append('file', file);
        const { url } = await api('upload', form);
        applyPhoto((await api('profile_photo', { photo: url })).user);
        toast('Фото обновлено');
      } finally {
        e.target.value = '';
      }
    });
  });

  $('#pf-photo-remove').addEventListener('click', () => attempt(async () => {
    applyPhoto((await api('profile_photo', { photo: '' })).user);
    toast('Фото убрано');
  }));


  /* ========================================================================
     9. ОКОШКО ПРОФИЛЯ (клик по карточке сотрудника внизу колонки)
     ======================================================================== */
  const WP = { btn: $('#who-btn'), pop: $('#who-pop') };

  const plural = (n, one, few, many) => {
    const m = n % 100, d = n % 10;
    return (m > 10 && m < 15) ? many : d === 1 ? one : (d >= 2 && d <= 4) ? few : many;
  };

  /** Ставит окошко над карточкой; если сверху не помещается — под ней. */
  function placePop() {
    const r = WP.btn.getBoundingClientRect();
    const w = WP.pop.offsetWidth, h = WP.pop.offsetHeight, gap = 10, m = 12;
    const left = Math.min(Math.max(m, r.left), Math.max(m, innerWidth - w - m));
    let top = r.top - h - gap;
    if (top < m) top = Math.min(r.bottom + gap, innerHeight - h - m);
    WP.pop.style.left = left + 'px';
    WP.pop.style.top = Math.max(m, top) + 'px';
  }

  function closePop(returnFocus = false) {
    if (WP.pop.hidden) return;
    WP.pop.hidden = true;
    WP.btn.setAttribute('aria-expanded', 'false');
    if (returnFocus) WP.btn.focus();
  }

  async function openPop() {
    const me = state.me;
    if (!me) return;
    const isDirector = me.role === 'director';

    paintAvatar($('#wp-avatar'), me);
    $('#wp-name').textContent = me.name;
    $('#wp-role').textContent = ROLE_NAME[me.role];
    $('#wp-login').textContent = me.login;
    $('#wp-created').textContent = me.created || '—';
    $('#wp-alert').hidden = !me.default_pw;

    const pub = state.posts.filter((p) => p.status === 'pub').length;
    const draft = state.posts.length - pub;
    $('#wp-posts-l').textContent = isDirector ? 'Посты школы' : 'Мои посты';
    $('#wp-posts').textContent = state.posts.length
      ? `${pub} на сайте · ${draft} ${plural(draft, 'черновик', 'черновика', 'черновиков')}`
      : 'пока нет';
    $('#wp-staff').textContent = '…';

    WP.pop.hidden = false;
    WP.btn.setAttribute('aria-expanded', 'true');
    placePop();

    // Число сотрудников знает только сервер, и только директору
    if (isDirector) {
      try {
        state.users = (await api('users')).users;
        const on = state.users.filter((u) => u.active).length;
        $('#wp-staff').textContent = `${state.users.length}, доступ открыт у ${on}`;
      } catch {
        $('#wp-staff').textContent = '—';
      }
      if (!WP.pop.hidden) placePop();
    }
  }

  WP.btn.addEventListener('click', () => (WP.pop.hidden ? openPop() : closePop()));

  WP.pop.addEventListener('click', (e) => {
    const b = e.target.closest('[data-wp]');
    if (!b) return;
    const what = b.dataset.wp;
    closePop();
    if (what === 'logout') { $('#logout').click(); return; }
    if (what === 'staff') { setView('staff'); return; }
    setView('profile');                              // «profile» и «password»
    const target = what === 'password' ? $('#pass-form') : $('#view-profile');
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (what === 'password') setTimeout(() => $('#pw-old').focus({ preventScroll: true }), 250);
  });

  document.addEventListener('mousedown', (e) => {
    if (!WP.pop.hidden && !WP.pop.contains(e.target) && !WP.btn.contains(e.target)) closePop();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePop(true); });
  addEventListener('resize', () => closePop());


  /* ========================================================================
     ЗАПУСК
     ======================================================================== */
  boot();
})();
