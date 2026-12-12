FROM php:8.3-apache
COPY docker/school.conf /etc/apache2/conf-available/school.conf
COPY docker/school.ini  /usr/local/etc/php/conf.d/school.ini
COPY docker/entrypoint.sh /usr/local/bin/school-entrypoint
RUN a2enconf school && a2enmod expires headers && chmod +x /usr/local/bin/school-entrypoint
COPY docker/create-admin.php /usr/local/bin/create-admin.php
COPY . /var/www/html/
# Служебные файлы в рабочую папку сайта попадать не должны
RUN cd /var/www/html && rm -rf docker Dockerfile docker-compose.yml entrypoint.sh school.conf school.ini .env .git .dockerignore
# data/ — посты, отзывы и фото; на неё монтируется том, чтобы данные переживали обновление контейнера
RUN mkdir -p /var/www/html/data/uploads \
 && ([ -f /var/www/html/data/posts.json ]   || echo '[]' > /var/www/html/data/posts.json) \
 && ([ -f /var/www/html/data/reviews.json ] || echo '[]' > /var/www/html/data/reviews.json) \
 && chown -R www-data:www-data /var/www/html/data
EXPOSE 80
ENTRYPOINT ["school-entrypoint"]
CMD ["apache2-foreground"]
