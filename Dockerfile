FROM php:8.3-apache
COPY docker/school.conf /etc/apache2/conf-available/school.conf
COPY docker/school.ini  /usr/local/etc/php/conf.d/school.ini
RUN a2enconf school
COPY . /var/www/html/
# data/ — посты и фото; на неё монтируется том, чтобы данные переживали обновление контейнера
RUN mkdir -p /var/www/html/data/uploads \
 && ([ -f /var/www/html/data/posts.json ] || echo '[]' > /var/www/html/data/posts.json) \
 && chown -R www-data:www-data /var/www/html/data
EXPOSE 80
