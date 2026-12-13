# Forkop для BE7000

Для отдельного пакета фида скачайте [forkop_2.0.0_all.apk](https://github.com/ushan0v/forkop/releases/download/2.0.0/forkop_2.0.0_all.apk) в этот каталог. Запустите здесь `TREE=/path/to/openwrt python3 build.py`. Нужны fakeroot, patch, host apk и собственный ключ сборки private-key.pem. Скрипт проверяет SHA256 исходного пакета, применяет [патч автора](https://github.com/ushan0v/forkop/commit/0d6b410c1bebda566404ea52870459eb990e6200) к серверной части и добавляет зависимость kmod-br-netfilter. Лицензия Forkop GPL-2.0-or-later.
