#!/usr/bin/env python3
"""Скачивает со старого сайта cosm5school.ru файлы и подстраницы разделов.

Запуск (на вашем компьютере, из папки сайта, где лежит old-site-manifest.json):
    python download_old_site.py

Результат:
  data/files/<раздел>/...   - все документы (PDF, DOCX, XLS, видео) под теми именами,
                              на которые уже указывают ссылки в history.json
  old_pages/*.html          - исходный код подстраниц (их нужно прислать Claude для переноса)
  download-report.txt       - что скачалось, а что вернуло 404 или ошибку
Уже скачанные файлы пропускаются, поэтому скрипт можно запускать повторно.
Видео (.mp4) пропускаются, если добавить ключ --skip-video.
"""
import json, os, sys, time, urllib.request, urllib.error

SKIP_VIDEO = '--skip-video' in sys.argv
HERE = os.path.dirname(os.path.abspath(__file__))
UA = {'User-Agent': 'Mozilla/5.0 (school-site-migration)'}


def fetch(url, dest):
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=60) as r, open(dest + '.part', 'wb') as f:
                while True:
                    chunk = r.read(1 << 16)
                    if not chunk:
                        break
                    f.write(chunk)
            os.replace(dest + '.part', dest)
            return 'ok'
        except urllib.error.HTTPError as e:
            if e.code in (404, 403, 410):
                return 'HTTP %d' % e.code
            err = 'HTTP %d' % e.code
        except Exception as e:
            err = type(e).__name__ + ': ' + str(e)
        time.sleep(2 * (attempt + 1))
    return err


def main():
    mf = json.load(open(os.path.join(HERE, 'old-site-manifest.json'), encoding='utf-8'))
    jobs = [(x['url'], x['local']) for x in mf['files']] + [(x['url'], x['local']) for x in mf['pages']]
    report, bad = [], 0
    for i, (url, local) in enumerate(jobs, 1):
        dest = os.path.join(HERE, local)
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        if SKIP_VIDEO and local.lower().endswith(('.mp4', '.mov', '.avi')):
            res = 'пропущено (видео)'
        elif os.path.exists(dest) and os.path.getsize(dest) > 0:
            res = 'уже есть'
        else:
            res = fetch(url, dest)
        if res not in ('ok', 'уже есть') and not res.startswith('пропущено'):
            bad += 1
        line = '[%d/%d] %s  %s' % (i, len(jobs), res, local)
        print(line)
        report.append('%s\t%s\t%s' % (res, local, url))
    open(os.path.join(HERE, 'download-report.txt'), 'w', encoding='utf-8').write('\n'.join(report) + '\n')
    print('\nГотово. Не скачалось: %d из %d. Подробности в download-report.txt' % (bad, len(jobs)))


if __name__ == '__main__':
    main()
