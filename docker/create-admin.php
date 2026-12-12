<?php
/**
 * Создаёт (или сбрасывает пароль) учётную запись с ролью «Директор» из консоли.
 * Пароль вводится в терминале и нигде не сохраняется в открытом виде.
 *
 * Запуск (обязательно от www-data, иначе сайт не сможет писать в файл):
 *   docker compose exec -u www-data -it web php -d disable_functions= /usr/local/bin/create-admin.php arman "Арман"
 */
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
$login = strtolower($argv[1] ?? '');
$name  = $argv[2] ?? $login;
if (!preg_match('/^[a-z0-9._-]{3,32}$/', $login)) { fwrite(STDERR, "Логин: 3-32 символа, латиница/цифры/._-\n"); exit(1); }

fwrite(STDOUT, "Пароль (не короче 10 символов): ");
@system('stty -echo'); $pass = rtrim((string)fgets(STDIN), "\r\n"); @system('stty echo'); fwrite(STDOUT, "\n");
if (strlen($pass) < 10) { fwrite(STDERR, "Пароль слишком короткий\n"); exit(1); }

$dir  = '/var/www/html/data/private';
$file = $dir . '/users.json';
if (!is_dir($dir)) mkdir($dir, 0775, true);
$list = is_file($file) ? (json_decode((string)file_get_contents($file), true) ?: []) : [];

$hash = password_hash($pass, PASSWORD_DEFAULT);
$found = false;
foreach ($list as &$u) {
    if ($u['login'] === $login) { $u['hash'] = $hash; $u['active'] = true; $u['role'] = 'director'; $u['default_pw'] = false; $found = true; }
}
unset($u);
if (!$found) {
    $list[] = ['login' => $login, 'name' => $name, 'role' => 'director', 'active' => true,
               'hash' => $hash, 'default_pw' => false, 'created' => date('d.m.Y')];
}
file_put_contents($file . '.tmp', json_encode(array_values($list), JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT), LOCK_EX);
rename($file . '.tmp', $file);
echo $found ? "Пароль обновлён для «$login».\n" : "Директор «$login» создан.\n";
