<?php
/**
 * Сервер админ-панели школы №5.
 *
 * Что умеет:
 *   · вход по логину и паролю, роли «Директор» и «Учитель»;
 *   · директор добавляет, отключает и удаляет сотрудников;
 *   · посты: создать, изменить, опубликовать, снять с публикации, удалить;
 *   · загрузка фотографий;
 *   · страница «История школы» (только директор): разделы, порядок, фото.
 *
 * Где лежат данные (всё в папке data/, которая вынесена в Docker-том):
 *   data/posts.json          — ТОЛЬКО опубликованные посты, их читает сайт
 *   data/history.json        — страница «История»: видимые разделы, их читает сайт
 *   data/private/history.json — все разделы «Истории», включая скрытые
 *   data/uploads/            — фотографии
 *   data/private/users.json  — сотрудники и хэши паролей (закрыто от интернета)
 *   data/private/posts.json  — все посты, включая черновики (закрыто от интернета)
 *
 * Первый запуск: создаётся директор с логином «director».
 * Пароль берётся из ADMIN_PASSWORD (по умолчанию gagarin5) — смените его в профиле.
 * Забыли пароль директора? Удалите data/private/users.json — аккаунт создастся заново.
 */
declare(strict_types=1);

date_default_timezone_set('Europe/Moscow');

/* ==========================================================================
   Запасные версии функций mbstring.
   В PHP, поставленном на Windows без настройки (php.ini), это расширение
   выключено, и без этих функций вход в админку падал бы с ошибкой 500.
   ========================================================================== */
if (!function_exists('mb_strlen')) {
    function mb_strlen(string $s): int
    {
        $n = preg_match_all('/./su', $s);
        return $n === false ? strlen($s) : $n;
    }
}
if (!function_exists('mb_substr')) {
    function mb_substr(string $s, int $start, ?int $length = null): string
    {
        $chars = preg_split('//u', $s, -1, PREG_SPLIT_NO_EMPTY);
        if ($chars === false) $chars = str_split($s);
        return implode('', array_slice($chars, $start, $length));
    }
}
if (!function_exists('mb_strtolower')) {
    function mb_strtolower(string $s): string
    {
        // Латиница — стандартным способом, кириллица — по таблице
        return strtr(strtolower($s), [
            'А'=>'а','Б'=>'б','В'=>'в','Г'=>'г','Д'=>'д','Е'=>'е','Ё'=>'ё','Ж'=>'ж','З'=>'з','И'=>'и','Й'=>'й',
            'К'=>'к','Л'=>'л','М'=>'м','Н'=>'н','О'=>'о','П'=>'п','Р'=>'р','С'=>'с','Т'=>'т','У'=>'у','Ф'=>'ф',
            'Х'=>'х','Ц'=>'ц','Ч'=>'ч','Ш'=>'ш','Щ'=>'щ','Ъ'=>'ъ','Ы'=>'ы','Ь'=>'ь','Э'=>'э','Ю'=>'ю','Я'=>'я',
        ]);
    }
}

/* ==========================================================================
   Настройки
   ========================================================================== */
const MIN_PASSWORD   = 8;                  // минимальная длина пароля
const MAX_UPLOAD     = 5 * 1024 * 1024;    // максимальный размер фото, байт
const LOGIN_ATTEMPTS = 8;                  // сколько неверных паролей подряд…
const LOGIN_WINDOW   = 600;                // …за сколько секунд (потом блок)
const ROLES          = ['director', 'teacher'];

$DATA    = __DIR__ . '/data';
$PRIVATE = $DATA . '/private';
$UPLOADS = $DATA . '/uploads';

/* ==========================================================================
   Сессия и заголовки
   ========================================================================== */
ini_set('session.gc_maxlifetime', '28800'); // 8 часов
session_set_cookie_params([
    'httponly' => true,
    'samesite' => 'Strict',
    'secure'   => !empty($_SERVER['HTTPS']) || strtolower($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https',
]);
ini_set('session.use_strict_mode', '1');
ini_set('session.use_only_cookies', '1');
ini_set('display_errors', '0');   // предупреждения PHP не должны попадать в ответ и ломать JSON
ini_set('log_errors', '1');
session_start();
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

/** Ошибка, текст которой безопасно показать пользователю. */
class ApiError extends Exception
{
    public function __construct(string $message, int $status = 400)
    {
        parent::__construct($message, $status);
    }
}

/* ==========================================================================
   Точка входа
   ========================================================================== */
try {
    $action = (string)($_GET['a'] ?? '');

    // Всё, кроме проверки статуса, — только POST из нашей админки.
    // Заголовок X-Requested-With не отправит чужая HTML-форма.
    if ($action !== 'status') {
        $isOurFetch = ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') === 'fetch';
        if ($_SERVER['REQUEST_METHOD'] !== 'POST' || !$isOurFetch) {
            throw new ApiError('Неверный запрос', 400);
        }
    }

    $input = json_decode(file_get_contents('php://input') ?: '', true);
    $input = is_array($input) ? $input : [];

    // Все операции идут под замком: два человека не испортят файлы друг другу
    $result = locked(fn() => dispatch($action, $input));
    echo json_encode($result, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
} catch (ApiError $e) {
    http_response_code($e->getCode() ?: 400);
    echo json_encode(['error' => $e->getMessage()], JSON_UNESCAPED_UNICODE);
} catch (Throwable $e) {
    error_log('[school-api] ' . $e->getMessage());
    http_response_code(500);
    echo json_encode(['error' => 'Внутренняя ошибка сервера'], JSON_UNESCAPED_UNICODE);
}

/* ==========================================================================
   Маршрутизация действий
   ========================================================================== */
function dispatch(string $action, array $in): array
{
    // Действия без входа
    if ($action === 'status') {
        $me = current_user(false);
        return ['auth' => $me !== null, 'user' => $me ? public_user($me) : null];
    }
    if ($action === 'login')  return do_login($in);
    if ($action === 'logout') { session_destroy(); return ['ok' => true]; }

    // Дальше — только для вошедших
    $me = current_user(true);

    return match ($action) {
        'posts'           => posts_list($me),
        'post_save'       => post_save($me, $in),
        'post_status'     => post_status($me, $in),
        'post_delete'     => post_delete($me, $in),
        'upload'          => upload_image(),
        'history'         => require_director($me) ?? history_get(),
        'history_meta'    => require_director($me) ?? history_meta($in),
        'history_save'    => require_director($me) ?? history_save($in),
        'history_move'    => require_director($me) ?? history_move($in),
        'history_delete'  => require_director($me) ?? history_delete($in),
        'password'        => password_change($me, $in),
        'profile_photo'   => profile_photo($me, $in),
        'profile_update'  => profile_update($me, $in),
        'users'           => require_director($me) ?? users_list(),
        'user_create'     => require_director($me) ?? user_create($in),
        'user_update'     => require_director($me) ?? user_update($me, $in),
        'user_delete'     => require_director($me) ?? user_delete($me, $in),
        default           => throw new ApiError('Неизвестное действие', 404),
    };
}

function require_director(array $me): null
{
    if ($me['role'] !== 'director') throw new ApiError('Это действие доступно только директору', 403);
    return null;
}

/* ==========================================================================
   Вспомогательное: файлы и текст
   ========================================================================== */

/** Выполняет $fn, пока держит блокировку (чтобы запросы шли по очереди). */
function locked(callable $fn): array
{
    global $PRIVATE;
    ensure_dir($PRIVATE);
    $h = fopen($PRIVATE . '/.lock', 'c');
    if (!$h) throw new ApiError('Нет прав на запись в папку data', 500);
    flock($h, LOCK_EX);
    try {
        return $fn();
    } finally {
        flock($h, LOCK_UN);
        fclose($h);
    }
}

function ensure_dir(string $dir): void
{
    if (!is_dir($dir) && !mkdir($dir, 0775, true) && !is_dir($dir)) {
        throw new ApiError('Нет прав на запись в папку data', 500);
    }
}

function read_json(string $file, array $default = []): array
{
    if (!is_file($file)) return $default;
    $data = json_decode((string)file_get_contents($file), true);
    return is_array($data) ? $data : $default;
}

/** Запись «всё или ничего»: сначала во временный файл, потом переименование. */
function write_json(string $file, array $data): void
{
    ensure_dir(dirname($file));
    $tmp = $file . '.tmp';
    $json = json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT);
    if (file_put_contents($tmp, $json, LOCK_EX) === false || !rename($tmp, $file)) {
        throw new ApiError('Нет прав на запись в папку data', 500);
    }
}

function e(string $s): string
{
    return htmlspecialchars($s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

/** Обычный текст без тегов, обрезанный до $max символов. */
function clean(mixed $s, int $max): string
{
    return mb_substr(trim(strip_tags((string)$s)), 0, $max);
}

/* ==========================================================================
   Сотрудники
   ========================================================================== */

function users(): array
{
    global $PRIVATE;
    $file = $PRIVATE . '/users.json';
    if (!is_file($file)) {
        // Первый запуск: создаём директора
        // Пароль по умолчанию больше не существует: берём ADMIN_PASSWORD или создаём случайный
        $pass = getenv('ADMIN_PASSWORD') ?: '';
        if ($pass === '' || is_weak_password($pass, 'director')) {
            $pass = bin2hex(random_bytes(8));
            error_log('[school-api] Первый запуск. Временный пароль директора (логин director): ' . $pass);
        }
        $list = [[
            'login'      => 'director',
            'name'       => 'Директор',
            'role'       => 'director',
            'active'     => true,
            'hash'       => password_hash($pass, PASSWORD_DEFAULT),
            'default_pw' => true,   // пока не сменят — админка напоминает
            'created'    => date('d.m.Y'),
        ]];
        write_json($file, $list);
        return $list;
    }
    return read_json($file);
}

function save_users(array $list): void
{
    global $PRIVATE;
    write_json($PRIVATE . '/users.json', array_values($list));
}

function find_user(array $list, string $login): ?int
{
    foreach ($list as $i => $u) if ($u['login'] === $login) return $i;
    return null;
}

/** Данные сотрудника для браузера — без хэша пароля. */
function public_user(array $u): array
{
    return [
        'login'      => $u['login'],
        'name'       => $u['name'],
        'role'       => $u['role'],
        'active'     => (bool)($u['active'] ?? false),
        'default_pw' => !empty($u['default_pw']),
        'created'    => $u['created'] ?? '',
        'photo'      => valid_img((string)($u['photo'] ?? '')),
        'last'       => (string)($u['last'] ?? ''),
        'first'      => (string)($u['first'] ?? ''),
        'middle'     => (string)($u['middle'] ?? ''),
    ];
}

/** Кто сейчас вошёл. Отключённый сотрудник теряет доступ сразу же. */
function current_user(bool $required): ?array
{
    $login = $_SESSION['login'] ?? null;
    if ($login) {
        foreach (users() as $u) {
            if ($u['login'] === $login && $u['active']) return $u;
        }
        unset($_SESSION['login']);
    }
    if ($required) throw new ApiError('Нужно войти', 401);
    return null;
}

/** Слишком простые пароли, а также пароль, совпадающий с логином. */
function is_weak_password(string $pass, string $login = ''): bool
{
    $bad = ['gagarin5', 'password', 'qwerty123', '12345678', '123456789', '1234567890', 'admin123', 'school123'];
    return in_array(strtolower($pass), $bad, true) || ($login !== '' && strtolower($pass) === strtolower($login));
}

function check_password_rules(string $pass, string $login = ''): void
{
    if (is_weak_password($pass, $login)) {
        throw new ApiError('Слишком простой пароль. Придумайте другой');
    }
    if (mb_strlen($pass) < MIN_PASSWORD) {
        throw new ApiError('Пароль должен быть не короче ' . MIN_PASSWORD . ' символов');
    }
}

function clean_login(mixed $s): string
{
    $login = mb_strtolower(trim((string)$s));
    if (!preg_match('/^[a-z0-9._-]{3,32}$/', $login)) {
        throw new ApiError('Логин: 3–32 символа, латиница, цифры, точка, дефис или подчёркивание');
    }
    return $login;
}

/* --- Вход ---------------------------------------------------------------- */

function do_login(array $in): array
{
    global $PRIVATE;
    $file = $PRIVATE . '/attempts.json';
    $ip   = hash('sha256', $_SERVER['REMOTE_ADDR'] ?? '');
    $now  = time();

    // Сколько неудачных попыток с этого адреса за последние 10 минут
    $all  = read_json($file);
    $mine = array_values(array_filter($all[$ip] ?? [], fn($t) => $t > $now - LOGIN_WINDOW));
    if (count($mine) >= LOGIN_ATTEMPTS) {
        throw new ApiError('Слишком много неверных попыток. Подождите несколько минут', 429);
    }

    $login = mb_strtolower(trim((string)($in['login'] ?? '')));
    $pass  = (string)($in['password'] ?? '');
    $list  = users();
    $i     = find_user($list, $login);

    // Проверяем пароль даже для несуществующего логина — чтобы не выдать, что он не найден
    $hash = $i !== null ? $list[$i]['hash'] : '$2y$10$usesomesillystringforsaltuOqk0y1J3qgJb1N5Zb8y8uQe3d6u2';
    if (!password_verify($pass, $hash) || $i === null) {
        $mine[] = $now;
        $all[$ip] = $mine;
        // Чистим старые записи, чтобы файл не рос
        foreach ($all as $k => $times) {
            $all[$k] = array_values(array_filter((array)$times, fn($t) => $t > $now - LOGIN_WINDOW));
            if (!$all[$k]) unset($all[$k]);
        }
        write_json($file, $all);
        usleep(400000);   // замедляем перебор паролей
        throw new ApiError('Неверный логин или пароль', 401);
    }
    if (!$list[$i]['active']) {
        throw new ApiError('Доступ для этой учётной записи отключён. Обратитесь к директору', 403);
    }

    unset($all[$ip]);
    write_json($file, $all);
    session_regenerate_id(true);
    $_SESSION['login'] = $login;
    return ['ok' => true, 'user' => public_user($list[$i])];
}

/* --- Управление сотрудниками (только директор) --------------------------- */

function users_list(): array
{
    $posts = load_posts();
    $out = [];
    foreach (users() as $u) {
        $row = public_user($u);
        $row['posts'] = count(array_filter($posts, fn($p) => ($p['author'] ?? '') === $u['login']));
        $out[] = $row;
    }
    return ['users' => $out];
}

function user_create(array $in): array
{
    $login = clean_login($in['login'] ?? '');
    $name  = clean($in['name'] ?? '', 80);
    $role  = in_array($in['role'] ?? '', ROLES, true) ? $in['role'] : 'teacher';
    $pass  = (string)($in['password'] ?? '');

    if ($name === '') throw new ApiError('Укажите имя сотрудника');
    check_password_rules($pass, $login);

    $list = users();
    if (find_user($list, $login) !== null) throw new ApiError('Такой логин уже занят');

    $list[] = [
        'login'      => $login,
        'name'       => $name,
        'role'       => $role,
        'active'     => true,
        'hash'       => password_hash($pass, PASSWORD_DEFAULT),
        'default_pw' => false,
        'created'    => date('d.m.Y'),
    ];
    save_users($list);
    return ['ok' => true];
}

function user_update(array $me, array $in): array
{
    $login = (string)($in['login'] ?? '');
    $list  = users();
    $i     = find_user($list, $login);
    if ($i === null) throw new ApiError('Сотрудник не найден', 404);

    $self = $login === $me['login'];

    if (isset($in['name'])) {
        $name = clean($in['name'], 80);
        if ($name === '') throw new ApiError('Укажите имя сотрудника');
        $list[$i]['name'] = $name;
        unset($list[$i]['last'], $list[$i]['first'], $list[$i]['middle']);  // ФИО по частям устарело
    }
    // Себе нельзя менять роль и закрывать доступ — иначе в системе не останется директора
    if (isset($in['role']) && in_array($in['role'], ROLES, true)) {
        if ($self && $in['role'] !== $me['role']) throw new ApiError('Свою роль изменить нельзя');
        $list[$i]['role'] = $in['role'];
    }
    if (isset($in['active'])) {
        if ($self && !$in['active']) throw new ApiError('Нельзя отключить самого себя');
        $list[$i]['active'] = (bool)$in['active'];
    }
    if (!empty($in['password'])) {
        check_password_rules((string)$in['password'], $login);
        $list[$i]['hash'] = password_hash((string)$in['password'], PASSWORD_DEFAULT);
        $list[$i]['default_pw'] = false;
    }
    save_users($list);
    return ['ok' => true];
}

function user_delete(array $me, array $in): array
{
    $login = (string)($in['login'] ?? '');
    if ($login === $me['login']) throw new ApiError('Нельзя удалить самого себя');
    $list = users();
    $i = find_user($list, $login);
    if ($i === null) throw new ApiError('Сотрудник не найден', 404);
    array_splice($list, $i, 1);
    save_users($list);
    return ['ok' => true];
}

/* --- Свой пароль --------------------------------------------------------- */

function password_change(array $me, array $in): array
{
    if (!password_verify((string)($in['old'] ?? ''), $me['hash'])) {
        throw new ApiError('Текущий пароль указан неверно');
    }
    check_password_rules((string)($in['new'] ?? ''), $me['login']);

    $list = users();
    $i = find_user($list, $me['login']);
    $list[$i]['hash'] = password_hash((string)$in['new'], PASSWORD_DEFAULT);
    $list[$i]['default_pw'] = false;
    save_users($list);
    return ['ok' => true];
}

/** Меняет ФИО в своём профиле. */
function profile_update(array $me, array $in): array
{
    $last   = clean($in['last'] ?? '', 40);
    $first  = clean($in['first'] ?? '', 40);
    $middle = clean($in['middle'] ?? '', 40);
    if ($first === '') throw new ApiError('Укажите имя');
    if ($last === '')  throw new ApiError('Укажите фамилию');

    $list = users();
    $i = find_user($list, $me['login']);
    if ($i === null) throw new ApiError('Сотрудник не найден', 404);

    $list[$i]['last']   = $last;
    $list[$i]['first']  = $first;
    $list[$i]['middle'] = $middle;
    $list[$i]['name']   = trim("$last $first $middle");
    save_users($list);
    return ['ok' => true, 'user' => public_user($list[$i])];
}

/** Ставит или убирает фото профиля. photo — путь после загрузки ('upload') или пустая строка. */
function profile_photo(array $me, array $in): array
{
    $new = (string)($in['photo'] ?? '');
    if ($new !== '' && valid_img($new) === '') throw new ApiError('Некорректное фото');
    if ($new !== '' && !is_file(__DIR__ . '/' . $new)) throw new ApiError('Фото не найдено, загрузите его заново');

    $list = users();
    $i = find_user($list, $me['login']);
    if ($i === null) throw new ApiError('Сотрудник не найден', 404);

    $old = valid_img((string)($list[$i]['photo'] ?? ''));
    $list[$i]['photo'] = $new;
    save_users($list);

    // Старый файл удаляем, если им больше никто не пользуется (ни сотрудники, ни посты)
    if ($old !== '' && $old !== $new) {
        $used = false;
        foreach ($list as $u) if (($u['photo'] ?? '') === $old) $used = true;
        foreach (load_posts() as $p) if (($p['img'] ?? '') === $old) $used = true;
        if (history_uses_image($old)) $used = true;
        if (!$used) @unlink(__DIR__ . '/' . $old);
    }
    return ['ok' => true, 'user' => public_user($list[$i])];
}

/* ==========================================================================
   Посты
   Поля поста: id, title, cat, when, lead, text, img, body, status, author, updated
     text   — то, что набрал автор (с «## » и «- »)
     body   — готовый безопасный HTML для сайта, собирается здесь из text
     status — 'pub' (опубликован) или 'draft' (черновик)
   ========================================================================== */

function load_posts(): array
{
    global $PRIVATE, $DATA;
    $file = $PRIVATE . '/posts.json';
    if (is_file($file)) return read_json($file);

    // Первый запуск: подхватываем уже опубликованные посты из старого data/posts.json
    $posts = [];
    foreach (read_json($DATA . '/posts.json') as $p) {
        if (!is_array($p) || empty($p['id']) || empty($p['title'])) continue;
        $body = (string)($p['body'] ?? '');
        $text = (string)($p['text'] ?? '');
        if ($text === '' && $body !== '') {
            $text = trim(strip_tags(str_replace(['</p>', '</h3>', '</li>'], "\n\n", $body)));
        }
        $posts[] = [
            'id'      => preg_replace('/[^\w-]/', '', (string)$p['id']),
            'title'   => clean($p['title'], 200),
            'cat'     => clean($p['cat'] ?? 'Новости', 60),
            'when'    => clean($p['when'] ?? '', 40),
            'lead'    => clean($p['lead'] ?? '', 220),
            'text'    => $text,
            'img'     => valid_img((string)($p['img'] ?? '')),
            'body'    => $body !== '' ? $body : text_to_html($text),
            'status'  => 'pub',
            'author'  => 'director',
            'updated' => date('d.m.Y H:i'),
        ];
    }
    return $posts;
}

/** Сохраняет все посты и пересобирает публичный файл для сайта. */
function save_posts(array $posts): void
{
    global $PRIVATE, $DATA;
    $posts = array_values($posts);
    write_json($PRIVATE . '/posts.json', $posts);

    $public = [];
    foreach ($posts as $p) {
        if ($p['status'] !== 'pub') continue;
        $public[] = [
            'id'    => $p['id'],
            'title' => $p['title'],
            'cat'   => $p['cat'],
            'when'  => $p['when'],
            'lead'  => $p['lead'],
            'body'  => $p['body'],
            'img'   => $p['img'],
        ];
    }
    write_json($DATA . '/posts.json', $public);
}

function find_post(array $posts, string $id): ?int
{
    foreach ($posts as $i => $p) if ($p['id'] === $id) return $i;
    return null;
}

/** Учитель правит только свои посты, директор — любые. */
function assert_can_edit(array $me, array $post): void
{
    if ($me['role'] !== 'director' && $post['author'] !== $me['login']) {
        throw new ApiError('Это пост другого сотрудника', 403);
    }
}

/** Путь к фото принимаем только в нашем формате — никаких чужих адресов. */
function valid_img(string $path): string
{
    return preg_match('#^data/uploads/[\w-]+\.(jpg|png|webp|gif)$#', $path) ? $path : '';
}

/** Текст автора → HTML. «## » — подзаголовок, «- » — пункт списка, пустая строка — новый абзац. */
function text_to_html(string $text): string
{
    $out = [];
    $list = [];
    $flush = function () use (&$out, &$list) {
        if ($list) $out[] = '<ul>' . implode('', $list) . '</ul>';
        $list = [];
    };
    foreach (preg_split('/\R\s*\R/u', $text) as $block) {
        foreach (preg_split('/\R/u', $block) as $line) {
            $line = trim($line);
            if ($line === '') continue;
            if (str_starts_with($line, '- ')) {
                $list[] = '<li>' . e(substr($line, 2)) . '</li>';
            } else {
                $flush();
                $out[] = str_starts_with($line, '## ')
                    ? '<h3>' . e(substr($line, 3)) . '</h3>'
                    : '<p>' . e($line) . '</p>';
            }
        }
        $flush();
    }
    return implode('', $out);
}

function build_body(string $text, string $img): string
{
    $pic = $img ? '<p><img src="' . e($img) . '" alt="" style="max-width:100%;border-radius:14px"></p>' : '';
    return $pic . text_to_html($text);
}

/** Для списка в админке: добавляем имя автора. */
function with_author_name(array $posts): array
{
    $names = [];
    foreach (users() as $u) $names[$u['login']] = $u['name'];
    foreach ($posts as &$p) $p['author_name'] = $names[$p['author']] ?? $p['author'];
    return $posts;
}

function posts_list(array $me): array
{
    $posts = load_posts();
    if ($me['role'] !== 'director') {
        $posts = array_filter($posts, fn($p) => $p['author'] === $me['login']);
    }
    return ['posts' => with_author_name(array_values($posts))];
}

function post_save(array $me, array $in): array
{
    $title = clean($in['title'] ?? '', 200);
    if ($title === '') throw new ApiError('Введите заголовок');

    $text   = mb_substr(str_replace("\r", '', (string)($in['text'] ?? '')), 0, 30000);
    $img    = valid_img((string)($in['img'] ?? ''));
    $status = ($in['status'] ?? '') === 'pub' ? 'pub' : 'draft';

    $posts = load_posts();
    $id    = preg_replace('/[^\w-]/', '', (string)($in['id'] ?? ''));
    $i     = $id !== '' ? find_post($posts, $id) : null;
    $old   = $i !== null ? $posts[$i] : null;

    if ($old) assert_can_edit($me, $old);
    else $id = 'p' . date('ymdHis') . bin2hex(random_bytes(2));

    $post = [
        'id'      => $id,
        'title'   => $title,
        'cat'     => clean($in['cat'] ?? '', 60) ?: 'Новости',
        'when'    => clean($in['when'] ?? '', 40) ?: date('d.m.Y'),
        'lead'    => clean($in['lead'] ?? '', 220),
        'text'    => $text,
        'img'     => $img,
        'body'    => build_body($text, $img),
        'status'  => $status,
        'author'  => $old['author'] ?? $me['login'],
        'updated' => date('d.m.Y H:i'),
    ];

    if ($i !== null) $posts[$i] = $post;
    else array_unshift($posts, $post);
    save_posts($posts);

    if ($old && $old['img'] !== '' && $old['img'] !== $img) drop_image_if_unused($old['img'], $posts);
    return ['ok' => true, 'id' => $id];
}

function post_status(array $me, array $in): array
{
    $posts = load_posts();
    $i = find_post($posts, (string)($in['id'] ?? ''));
    if ($i === null) throw new ApiError('Пост не найден', 404);
    assert_can_edit($me, $posts[$i]);

    $posts[$i]['status']  = ($in['status'] ?? '') === 'pub' ? 'pub' : 'draft';
    $posts[$i]['updated'] = date('d.m.Y H:i');
    save_posts($posts);
    return ['ok' => true];
}

function post_delete(array $me, array $in): array
{
    $posts = load_posts();
    $i = find_post($posts, (string)($in['id'] ?? ''));
    if ($i === null) throw new ApiError('Пост не найден', 404);
    assert_can_edit($me, $posts[$i]);

    $img = $posts[$i]['img'];
    array_splice($posts, $i, 1);
    save_posts($posts);
    if ($img !== '') drop_image_if_unused($img, $posts);
    return ['ok' => true];
}

/* ==========================================================================
   История школы (страница istoriya.html)
   Данные: { meta: {title, intro, quote, quote_note},
             sections: [ {id, year, title, text, img, show} ] }
     text — то, что набрал директор (с «## » и «- »); для сайта из него
            собирается безопасный HTML (поле body в публичном файле).
     show — false: раздел скрыт с сайта, но остаётся в админке.
   Порядок разделов в массиве = порядок на сайте.
   ========================================================================== */

function load_history(): array
{
    global $PRIVATE, $DATA;
    $file = $PRIVATE . '/history.json';
    // Пока директор ничего не менял, берём исходный data/history.json
    $d = is_file($file) ? read_json($file) : read_json($DATA . '/history.json');

    $m = is_array($d['meta'] ?? null) ? $d['meta'] : [];
    $meta = [
        'title'      => clean($m['title'] ?? '', 120) ?: 'История школы',
        'intro'      => clean($m['intro'] ?? '', 2000),
        'quote'      => clean($m['quote'] ?? '', 160),
        'quote_note' => clean($m['quote_note'] ?? '', 200),
    ];

    $sections = [];
    foreach (is_array($d['sections'] ?? null) ? $d['sections'] : [] as $s) {
        if (!is_array($s) || empty($s['id']) || empty($s['title'])) continue;
        $text = (string)($s['text'] ?? '');
        if ($text === '' && !empty($s['body'])) {
            $text = trim(strip_tags(str_replace(['</p>', '</h3>', '</li>'], "\n\n", (string)$s['body'])));
        }
        $sections[] = [
            'id'    => preg_replace('/[^\w-]/', '', (string)$s['id']),
            'year'  => clean($s['year'] ?? '', 30),
            'title' => clean($s['title'], 200),
            'text'  => $text,
            'img'   => valid_img((string)($s['img'] ?? '')),
            'show'  => ($s['show'] ?? true) !== false,
            'group' => ($s['group'] ?? '') === 'pages' ? 'pages' : 'history',   // history — таймлайн, pages — «Разделы школы»
            'link'  => valid_link((string)($s['link'] ?? '')),
        ];
    }
    return ['meta' => $meta, 'sections' => $sections];
}

/** Сохраняет все разделы и пересобирает публичный файл для сайта. */
function save_history(array $h): void
{
    global $PRIVATE, $DATA;
    $h['sections'] = array_values($h['sections']);
    write_json($PRIVATE . '/history.json', $h);

    $public = [];
    foreach ($h['sections'] as $s) {
        if (!$s['show']) continue;
        $public[] = [
            'id'    => $s['id'],
            'year'  => $s['year'],
            'title' => $s['title'],
            'body'  => text_to_html($s['text']),
            'img'   => $s['img'],
            'group' => $s['group'],
            'link'  => $s['link'],
        ];
    }
    write_json($DATA . '/history.json', ['meta' => $h['meta'], 'sections' => $public]);
}

/** Ссылку принимаем только http(s) — никаких javascript: и прочего. */
function valid_link(string $url): string
{
    $url = trim($url);
    return preg_match('#^https?://[^\s"<>]{1,300}$#i', $url) ? $url : '';
}

function find_section(array $h, string $id): ?int
{
    foreach ($h['sections'] as $i => $s) if ($s['id'] === $id) return $i;
    return null;
}

/** Используется ли фото в разделах «Истории» (чтобы не удалить нужный файл). */
function history_uses_image(string $img): bool
{
    foreach (load_history()['sections'] as $s) if ($s['img'] === $img) return true;
    return false;
}

function history_get(): array
{
    return ['history' => load_history()];
}

function history_meta(array $in): array
{
    $h = load_history();
    $title = clean($in['title'] ?? '', 120);
    if ($title === '') throw new ApiError('Введите заголовок страницы');
    $h['meta'] = [
        'title'      => $title,
        'intro'      => clean($in['intro'] ?? '', 2000),
        'quote'      => clean($in['quote'] ?? '', 160),
        'quote_note' => clean($in['quote_note'] ?? '', 200),
    ];
    save_history($h);
    return ['ok' => true];
}

function history_save(array $in): array
{
    $title = clean($in['title'] ?? '', 200);
    if ($title === '') throw new ApiError('Введите заголовок раздела');

    $h   = load_history();
    $id  = preg_replace('/[^\w-]/', '', (string)($in['id'] ?? ''));
    $i   = $id !== '' ? find_section($h, $id) : null;
    $old = $i !== null ? $h['sections'][$i] : null;
    if (!$old) $id = 'h' . date('ymdHis') . bin2hex(random_bytes(2));

    $sec = [
        'id'    => $id,
        'year'  => clean($in['year'] ?? '', 30),
        'title' => $title,
        'text'  => mb_substr(str_replace("\r", '', (string)($in['text'] ?? '')), 0, 30000),
        'img'   => valid_img((string)($in['img'] ?? '')),
        'show'  => !array_key_exists('show', $in) || (bool)$in['show'],
        'group' => ($in['group'] ?? '') === 'pages' ? 'pages' : 'history',
        'link'  => valid_link((string)($in['link'] ?? '')),
    ];

    if ($i !== null) $h['sections'][$i] = $sec;
    else $h['sections'][] = $sec;          // новый раздел — в конец, дальше можно сдвинуть
    save_history($h);

    if ($old && $old['img'] !== '' && $old['img'] !== $sec['img']) drop_image_if_unused($old['img'], load_posts());
    return ['ok' => true, 'id' => $id];
}

function history_move(array $in): array
{
    $h = load_history();
    $i = find_section($h, (string)($in['id'] ?? ''));
    if ($i === null) throw new ApiError('Раздел не найден', 404);

    // Двигаем только внутри своей группы: таймлайн отдельно, «Разделы школы» отдельно
    $step = ((int)($in['dir'] ?? 0)) < 0 ? -1 : 1;
    $grp  = $h['sections'][$i]['group'];
    $j = $i + $step;
    while ($j >= 0 && $j < count($h['sections']) && $h['sections'][$j]['group'] !== $grp) $j += $step;
    if ($j >= 0 && $j < count($h['sections'])) {
        [$h['sections'][$i], $h['sections'][$j]] = [$h['sections'][$j], $h['sections'][$i]];
        save_history($h);
    }
    return ['ok' => true];
}

function history_delete(array $in): array
{
    $h = load_history();
    $i = find_section($h, (string)($in['id'] ?? ''));
    if ($i === null) throw new ApiError('Раздел не найден', 404);

    $img = $h['sections'][$i]['img'];
    array_splice($h['sections'], $i, 1);
    save_history($h);
    if ($img !== '') drop_image_if_unused($img, load_posts());
    return ['ok' => true];
}


/* ==========================================================================
   Фотографии
   ========================================================================== */

function upload_image(): array
{
    global $UPLOADS;
    $f = $_FILES['file'] ?? null;
    if (!$f || $f['error'] !== UPLOAD_ERR_OK || $f['size'] > MAX_UPLOAD) {
        throw new ApiError('Файл не принят (до 5 МБ)');
    }
    // Смотрим на содержимое, а не на имя файла
    $info = @getimagesize($f['tmp_name']);
    $ext  = ['image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp', 'image/gif' => 'gif'][$info['mime'] ?? ''] ?? null;
    if (!$ext) throw new ApiError('Нужна картинка JPG, PNG, WebP или GIF');

    ensure_dir($UPLOADS);
    $name = bin2hex(random_bytes(8)) . '.' . $ext;
    if (!move_uploaded_file($f['tmp_name'], "$UPLOADS/$name")) {
        throw new ApiError('Не удалось сохранить файл', 500);
    }
    return ['ok' => true, 'url' => 'data/uploads/' . $name];
}

/** Удаляет файл фото, если его больше не использует ни один пост. */
function drop_image_if_unused(string $img, array $posts): void
{
    if (valid_img($img) === '') return;
    foreach ($posts as $p) if ($p['img'] === $img) return;
    if (history_uses_image($img)) return;
    foreach (users() as $u) if (($u['photo'] ?? '') === $img) return;
    @unlink(__DIR__ . '/' . $img);
}
