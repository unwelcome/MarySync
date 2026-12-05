# Лендинг MarySync

Одностраничный сайт на Vue 3 (Options API) и TypeScript. При первом открытии используется системная тема. Выбор в переключателе сохраняется в браузере.

## Локальная сборка и просмотр

Из корня репозитория запустите команды с Node.js 22.12 или новее.

```sh
npm --prefix Extension ci
npm --prefix Landing ci
npm --prefix Landing run build
npm --prefix Landing run preview
```

В PowerShell при необходимости используйте `npm.cmd` вместо `npm`. Откройте адрес, который выведет Vite Preview. Сборка сначала пересобирает расширение, затем включает его файлы в `Landing/dist/downloads/marysync.zip`. В корне ZIP лежит `manifest.json`.

## Размещение на сервере с Caddy

1. Перенесите готовое содержимое `Landing/dist/` из репозитория в каталог сайта на сервере, например в `/var/www/marysync/`. На этом уровне должны лежать `index.html`, `assets/` и `downloads/`. У пользователя, от которого запущен Caddy, должен быть доступ на чтение. Для раздачи файлов достаточно Caddy.
2. Отредактируйте существующий блок `marysync.4aik.tech` в Caddyfile, сохранив применимые настройки домена. Используйте тот же адрес и порт бэкенда, что и в действующем `reverse_proxy`. Ниже порт по умолчанию из `Server/compose.yaml`.

```caddyfile
marysync.4aik.tech {
    @backend path /ws /join /healthz
    handle @backend {
        reverse_proxy 127.0.0.1:8080
    }

    handle {
        root * /var/www/marysync
        file_server
    }
}
```

3. Проверьте конфигурацию и перечитайте её. Для стандартного запуска Caddy через systemd выполните следующие команды.

```sh
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
```

4. Откройте главную страницу, скачайте ZIP и проверьте состояние бэкенда.

```sh
curl -fsSI https://marysync.4aik.tech/
curl -fsSI https://marysync.4aik.tech/downloads/marysync.zip
curl -fsS https://marysync.4aik.tech/healthz
```

Проверьте создание комнаты и вход по приглашению через расширение. Caddy направляет WebSocket и страницу приглашения в действующий контейнер. При изменении лендинга или расширения пересоберите проект локально, включите обновлённый `Landing/dist/` в коммит и перенесите готовые файлы на сервер.
