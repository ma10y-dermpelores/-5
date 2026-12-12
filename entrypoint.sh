#!/bin/sh
# Подставляет адрес сайта в robots.txt, sitemap.xml и мета-теги, если задан SITE_URL.
# Запоминает подставленное значение, поэтому смена SITE_URL работает и при перезапуске.
set -e
cd /var/www/html
MARK=/var/www/html/.site_url
CURRENT="$(cat "$MARK" 2>/dev/null || echo 'https://school5.example.ru')"
if [ -n "$SITE_URL" ]; then
  NEW="${SITE_URL%/}"
  if [ "$NEW" != "$CURRENT" ]; then
    sed -i "s#$CURRENT#$NEW#g" index.html contacts.html privacy.html 404.html robots.txt sitemap.xml
    echo "$NEW" > "$MARK"
  fi
fi
# Идентификатор Google Analytics (G-XXXXXXXXXX)
if [ -n "$GA_ID" ]; then
  sed -i "s#var GA_ID = '[^']*'#var GA_ID = '$GA_ID'#" analytics.js
fi
exec docker-php-entrypoint "$@"
