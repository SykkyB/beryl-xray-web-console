# Перенос с Beryl AX (GL-MT3000) на Beryl 7 (GL-MT3600BE) — 2026-10-26

Выполнено 2026-10-26 18:30–20:15 UTC+4. Новый роутер занял место старого: тот же LAN 192.168.200.1, те же SSID/пароли, тот же ssh-ключ, тот же стек (sing-box + xray-panel-cli + кнопка + бэкапы). Старый Beryl AX (4.11.0) выключен, его последние снапшоты в R2: `beryl-self-20261026-073709Z` / `beryl-20261026-073740Z` (Mac `backups/`).

## 1. Факты про Beryl 7

| | |
|---|---|
| Железо | MT7987A (Filogic 850), 4× Cortex-A53 2.0 ГГц, 512 МБ RAM, 512 МБ NAND, 2× 2.5G (eth0 WAN, eth1 LAN), USB 3.0, боковой переключатель gpio-465 |
| Прошивка | была 4.8.7 release2 (2026-04-15) → **4.9.0 release1** (2026-07-07). База OpenWrt 21.02 MTK SDK, kernel 5.4.281, `aarch64_cortex-a53` — наши arm64-бинари идут без пересборки |
| Чего нет | 4.11 для MT3600BE ещё нет → **mesh не поддерживается** (Beryl 7 в списке unsupported в доках GL); новый DNS-дашборд 4.11 тоже отсутствует. AmneziaWG 2.0 есть (4.9.0). **Разбор mesh 2026-10-27:** каналы GL для mt3600be — release до 4.9.0 (июль 2026), testing пуст, rc нет; mesh в доках GL введён в 4.10, Beryl 7 прямо в списке unsupported; по форуму (will.qiu 25.05.2026, charles2 21.07.2026, lucas2 24.09.2026) следующая прошивка Beryl 7 строится на MediaTek OpenWrt 25 SDK, проект задержан, ETA нет. Mesh в 4.11 (разобран образ mt3000-4.11.0, rootfs смонтирован на Beryl 7 по loop): это не MTK EasyMesh (mapd/wapp), а prplMesh (+ ambiorix: libamxb/libamxrt/pcm-manager) + `gl-sdk5-mesh` (Lua 5.4/lua-eco, свой vendor-слой под драйвер через hostapd Multi-AP) + `gl-wld` + `i1905d` + `gl-sdk4-ui-mesh` + kmod-nft-bridge. На Beryl 7 есть lua-eco 3.19, hostapd 2.11 с `multi_ap`, в фиде mt7987a — kmod-nft-bridge/wapp/kmod-mapfilter, в драйвере `mtk_nl80211_easymesh_*`; нет prplmesh/ambiorix/gl-wld/gl-sdk5-mesh/UI и vendor-glue под MT7993 (Wi-Fi 7, MLD) — ровно то, что GL «адаптирует». Перенос с MT3000 = RE-проект без гарантии, не делаем; узел на кухню — Beryl AX (4.11.0, официально поддержан). |
| Регион | **был CN-юнитом** (`/proc/gl-hw-info/country_code = CN`, заводские данные, не прошивка); **2026-10-27 перешит на US в разделе Factory (§6)**, панель стоковая, скрипт `gl-unhide-cn-menus` на нём no-op. Образы прошивки на `fw.gl-inet.cn` и `fw.gl-inet.com` совпадают по sha256 |

### Как CN-регион реально ограничивает
- Бэкенд **ничего не блокирует**: `system.get_info` → `hidden_features: []`, `software_feature.vpn/adguard/obfuscation = true`; RPC `vpn-client`, `wg-client`, `wg-server` отвечают; пакеты wireguard/amneziawg/openvpn/adguardhome стоят и обновляются.
- Прячет только фронтенд: меню приходит из `/usr/share/oui/menu.d/*.json`, у `adguardhome, dynamicdns, ovpnserver, torview, vpn-client (wgclient/ovpnclient/vpndashboard), vpndashboard, wgserver` стоит `"lang_hide": ["zh-cn"]`. Фильтр в `app.js` сравнивает это **с кодом страны** (`countryCode.indexOf("cn") >= 0 && lang_hide.includes("zh-cn")` → скрыть), а не с языком интерфейса. Скрытые пункты выпадают и из `allowRoutes`, поэтому прямые URL не работают и `supportVpn` во всём UI = false. По коду страны отдельно прячется AstroWarp (`country: {codes:["cn"], exclude:true}`). Бейдж CN рядом с версией — оттуда же.
- Служба `/etc/init.d/vpn-client` на юните выключена (S95vpn-client есть в /rom, в rc.d нет); в init-скрипте проверки страны нет.
- Облако: `cloud.gl-inet.cn`, сервер обновлений `fw.gl-inet.cn`. Фиды opkg — международные `fw.gl-inet.com/releases/v21.02-SNAPSHOT/mt7987a/…`.
- Официальная позиция GL: конвертация CN→Global не поддерживается, метод смены региона в загрузчике на форуме удалён по просьбе GL — не делаем.
- **VPN-меню возвращены (применено 2026-10-26 20:20):** `/usr/sbin/gl-unhide-cn-menus` (в git: `router/usr/sbin/`) убирает `lang_hide` из семи JSON в `/usr/share/oui/menu.d/` (оригиналы рядом как `.orig`), перезапускает nginx и включает службу `vpn-client`. Идемпотентен, проверяет, что результат валидный JSON. Прошивка при апгрейде привозит новые JSON → скрипт вызывают `deploy/install.sh` и `restore-after-upgrade.sh`; сам скрипт в keep-list. Тем же скриптом (2026-10-27) правятся бандлы фронтенда (оригиналы `.orig`): плитки VPN/AdGuard на странице Internet (`gl-sdk4-ui-internet`: проверка `country_code…indexOf("cn")<0`), бейдж CN в шапке (`gl-sdk4-ui-home`, скрыт стилем), ссылка облака в `app.js` (`cloud.gl-inet.cn` → `goodcloud.xyz`), и сервер облака `gl-cloud.@cloud[0].server` → `gslb-eu.goodcloud.xyz` (как у flint2; демон подключился к EU-брокеру, токен CN сброшен). Что осталось CN-специфичного: сервер прошивок `fw.gl-inet.cn` (файлы те же), `cloud.get_bind_url` в Lua-байткоде по-прежнему строит cn-URL → привязка к GoodCloud делается с сайта goodcloud.xyz (Add Device: MAC/SN/DDNS), мобильное приложение GL может прятать VPN по своему. GL это не поддерживает. **2026-10-27 всё снято `gl-unhide-cn-menus --restore` (10 файлов = /rom), т.к. регион перешит — §6.**
- **Где физически код страны:** в разделе `Factory` (mtd3, там же калибровка Wi-Fi); модуль ядра `gl-sdk4-hw-info.ko` читает его (`factory_data`, `lookup_country`) и публикует `/proc/gl-hw-info/country_code`, откуда его берут панель, gl-cloud, hostapd (регуляторные лимиты). GL это не поддерживает; 2026-10-27 после полной проверки механики регион всё же перешит — §6.

## 2. Что сделано (по порядку)
1. ssh-ключ `~/.ssh/beryl` → `/etc/dropbear/authorized_keys` (вручную с паролем), алиас `beryl7`.
2. Интернет: профиль репитера `XXX.v52` из снапшота AX добавлен в `/etc/config/repeater`, `/etc/init.d/repeater restart` → wwan `apclii0` 192.168.100.212.
3. Апгрейд 4.8.7 → 4.9.0 через RPC `upgrade.upgrade_online {keep_config:true,keep_package:true}`: скачивание 16 с, ребут 63 с.
4. Пакет переноса из `backups/beryl-20261026-073740Z.tar.gz`: `/etc/config/{wireguard,wireguard_server,ovpnclient,ovpnserver,openvpn,adguardhome,switch-button,sing-box}`, `/etc/openvpn`, `/etc/AdGuardHome/config.yaml`, `/etc/sing-box/config.json`, `/etc/xray`, `/etc/xray-panel-cli` (вкл. scans), `/etc/rclone`, `/etc/opkg/customfeeds.conf` + ключ v2raya, `/etc/sysctl.d/99-disable-mptcp.conf`, `/usr/bin/sing-box`, `/usr/sbin/beryl-config-backup` (из git), `/etc/dropbear/authorized_keys`; `/etc/beryl-backup.pass` = `flint2:/etc/system-backup.pass`.
   НЕ переносилось: network, wireless (кроме SSID/ключей), passwd/shadow, host-ключи dropbear, board.json, сертификаты админки, dhcp (резерваций не было), firewall (своих правил не было).
5. Wi-Fi: `wireless.ra0` (2.4) ← `XXXX.24`, `wireless.rai0` (5) ← `XXX.52`, шифрование оставлено заводское (psk2+ccmp / sae-mixed). На AX 5-ГГц AP был выключен, на Beryl 7 включён.
6. Keep-list: блок «custom (added 2026-10-26)» в `/etc/sysupgrade.conf` (`.bak-2026-10-26` рядом), cron-строка бэкапа (на 4.9.0 файла `/etc/crontabs/root` не было).
7. `deploy/install.sh beryl7`: сборка панели под arm64, init-скрипты, хук `/etc/hotplug.d/button/50-sing-box-switch`, launcher + патч `gl_home.html`.
8. LAN → 192.168.200.1 (`uci set network.lan.ipaddr`, `network restart` в фоне). Алиасы `beryl` и `beryl7` → 192.168.200.1, `ssh-keygen -R` для обоих IP.
9. `scripts/restore-after-upgrade.sh --host beryl`: поставил `zoneinfo-asia` (в 4.9.0 его нет → `/tmp/localtime` для Go-бинарей), `htop`, LuCI-набор как на AX; `system restart`; сервисы enable+restart.
10. Снапшоты: роутер → R2 `beryl-self-20261026-160808Z…` и финальный после пакетов; Mac → `backups/beryl-20261026-16…Z.tar.gz` + `.sha256` + R2.

## 3. Грабли (чтобы не повторять)
- **Владелец в tar.** Пакет, собранный на Mac (`bsdtar`), записал uid 501; busybox-tar на роутере от root восстановил его → `/etc/dropbear/authorized_keys` стал не root и dropbear закрыл вход по ключу (нужен был `chown` с паролем). Лечение навсегда: `tar … --uid 0 --gid 0 --uname root --gname root` (уже в `restore-after-upgrade.sh`) и `chown -R root:root` после распаковки.
- **Ручной IP на Mac.** Ethernet-адаптер Mac был настроен вручную на 192.168.8.35/16 — после смены LAN роутера «DHCP не приходит» было не про роутер. Проверять `ipconfig getsummary en6` (ConfigMethod).
- **2.5G-линк после `network restart`** не поднялся сам, помогло переткнуть кабель.
- Проверять ownership-ловушку и для `deploy/install.sh` (он копирует через `scp -O` + `cp`, владелец root — ок).
- Стандартный keep-list 4.9.0 на MT3600BE: 127 записей, наших там не было до блока.

## 4. Проверки после переноса
`ssh beryl`: glversion 4.9.0; sing-box `active with no instances` (кнопка в «выкл»), `enabled=1`, `bind_switch=1`, `switch-button.func=xray`; панель `:9092` → 401; патч gl_home present; hotplug ok; WG 3 профиля + 1 пир сервера; localtime Asia/Tbilisi; cron 1 строка; keep-list ≥ 8 наших путей; SSID XXXX.24 / XXX.52; wwan up; с Mac админка 200 и панель 401.
Руками: боковая кнопка туда-обратно (sing-box должен подняться по активному профилю), панель в сайдбаре GL, System → Toggle Button Settings (функция `xray` наша, GL может показать её как неизвестную — норма).

## 4b. Два роутера в одном бэкапе (2026-10-27)
Оба пишут в `backups/` и R2 `beryl-snapshots/`. С 2026-10-27 имя несёт модель (`beryl-self-mt3600be-…`, `beryl-mt3000-…`), манифест — `host:`/`model:`. `restore-after-upgrade.sh` читает модель целевого роутера и берёт снапшот только своей модели; чужой снапшот останавливает скрипт (`--force-model` — осознанно). Файлы без модели в имени = Beryl AX (последние 26.10 07:37Z). Алиасы: `beryl`/`beryl7` → Beryl 7, `beryl-ax` → AX в режиме роутера (тот же 192.168.200.1 — не включать оба вместе). Для AX на самом роутере стоит ещё v3-скрипт без модели в имени — обновить при следующем включении (`cat router/usr/sbin/beryl-config-backup | ssh beryl-ax 'cat > /tmp/b && mv /tmp/b /usr/sbin/beryl-config-backup && chmod 755 /usr/sbin/beryl-config-backup'`).

## 5. Откат
Старый Beryl AX полностью рабочий (4.11.0, всё на месте, последний снапшот 26.10 07:37Z). Включить, воткнуть кабель, `ssh beryl` (host-ключ AX: `ssh-keygen -R 192.168.200.1` перед первым заходом).

## 6. Смена региона CN→US в разделе Factory (2026-10-27, ~16:15 UTC+4)

**Механика (проверена на живом устройстве, не по докам):**
- Device-tree: `/proc/device-tree/gl-hw/factory_data/country_code` = `Factory 0x4088` (рядом: `device_mac 0x4000`, `device_ddns 0x4010`, `device_sn_bak 0x4020`, `device_sn 0x4030`, `usb_power_mode 0x4100`, `device_cert 0x5000`).
- `gl-sdk4-hw-info.ko` (`make_factory_data` → `lookup_country`): читает ровно 2 байта по этому смещению, `(b0<<8)|b1` ищет в таблице из 246 ISO-кодов (`00`, `AD`…`ZW`; есть `US`, `DE`, `GE`, `CN`; `EU` нет). Не найдено → пустая строка. Контрольной суммы над блоком нет. Читается один раз при загрузке модуля → после записи нужен reboot.
- Раздел `mtd3 "Factory"`: 4 МиБ, SPI-NAND под NMBM (bad-блоки подменяются прозрачно), `flags=0x400` (writable), erase 256 КиБ. Данные только в блоке 0: калибровка Wi-Fi `0x0–0x407f`, поля GL в `0x4000–0x4100`, cert/key с `0x5000`. Блоки 1–9 = 0x00, 10–15 = 0xFF.
- Кто читает код: панель (`system.get_info` → `countryCode` в UI; `wifi` RPC строит список каналов через `get_country_code`), `gl-cloud` (выбор `gslb` cn/eu), `gl-txpower-init` (сначала `uci wireless.*.country`, hw-код только fallback), `/etc/hotplug.d/kmwan/time_sync` (не-CN → chrony на Cloudflare NTS), `mptun` (CN → принудительно off), `upgrade` (код уходит в API gray-rollout; файлы прошивок те же).
- Глобальный Beryl AX (EU-поставка) отдаёт `country_code=DE`, в `uci wireless` у него `DE` (2.4) / `GE` (5).

**Сделано:**
```bash
# Mac
ssh beryl7 'dd if=/dev/mtd3 bs=262144' > factory_original.bin      # sha256 5b507dcb… = живой раздел
cp factory_original.bin factory_us.bin
printf "US" | dd of=factory_us.bin bs=1 seek=$((0x4088)) conv=notrunc
cmp -l factory_original.bin factory_us.bin                            # ровно 2 строки: 0x4088/0x4089
scp -O factory_us.bin beryl7:/tmp/f.bin
ssh beryl7 'sha256sum /tmp/f.bin && mtd write /tmp/f.bin Factory && mtd verify /tmp/f.bin Factory && reboot'
ssh beryl7 'cat /proc/gl-hw-info/country_code'                      # US
```
Результат: `US`, sha256 mtd3 = `22442d08…` (= factory_us.bin). Само собой переключилось: chrony → `time.cloudflare.com` NTS, gl-cloud → `gslb-eu.goodcloud.xyz` (bound, SykkyB). `gl-unhide-cn-menus --restore` вернул 7 JSON + 3 бандла в сток (md5 = `/rom`), без аргументов скрипт теперь печатает `not a CN unit, nothing to do` (есть `--force`). `deploy/install.sh` и `restore-after-upgrade.sh` менять не нужно.

**Бэкап/откат:** оригинал дампа — `home-lab/beryl-backups/factory/mt3600be-Factory-mtd3-20261027-original.bin` (+ `.sha256`) и R2 `beryl-snapshots/mt3600be-Factory-mtd3-20261027-original.bin.enc` (AES, тот же пароль, что снапшоты). Откат = `mtd write <original> Factory && reboot`. **Снять такой же дамп с Beryl AX при следующем включении** (там калибровка и cert тоже только в Factory).

**Регион Wi-Fi (сделано 16:33):** в `uci wireless.MT7993_1_1.country` / `MT7993_1_2.country` оставалось `CN` — панель регион не выставляет (UI лишь читает `countryCode`), а `gl-txpower-init` берёт именно uci, поэтому список каналов в панели (по US) и регион драйвера (CN) расходились. Выровнено:
```bash
ssh beryl7 'uci set wireless.MT7993_1_1.country=US; uci set wireless.MT7993_1_2.country=US; uci commit wireless; /etc/init.d/gl-txpower-init start; wifi restart'
```
Грабли: `wifi` без аргумента здесь только печатает usage (`wifi <up|down|reset|reload|restart|save|status>`); `gl-txpower-init start` сразу переписывает `/etc/wireless/mediatek/mt7993.b{0,1}.dat` (`CountryCode=US`, `CountryRegion=0`, `CountryRegionABand=13`), но `wifi reload` перечитывает только VIF-ы — драйвер остаётся в CN (`iwinfo rai0 countrylist` → `* CN`, 13 каналов, `iw reg get` → CN). Нужен **`wifi restart`**: после него `iwinfo rai0 countrylist` → `US`, `iwinfo rai0 freqlist` → 36–64, 100–144, 149–177 (27 каналов), 2.4G → 1–11, `iw reg get` → `98: DFS-FCC`; apclii0/wwan (репитер к flint2) падают и поднимаются сами через ~1 мин. Альтернатива для Грузии — `GE` (`CountryRegionABand=2`, как 5G на AX).

## 7. Апгрейд 4.9.0 → 4.9.1 и launcher под туннельный дашборд (2026-11-23)

**Повод:** инцидент GL.iNet CSA-2026-01 (взлом облака GoodCloud 20–21.11.2026, инъекция в обработчик AstroWarp облачного клиента). Чек-лист индикаторов и общий разбор — `HOME-INFRA.md` §5.1h. Beryl 7 был выключен с 14.11 08:40 по 23.11 14:09, окно атаки пропустил; проверка до и после апгрейда чистая (`/etc/mp_ip_mapping_info` нет, цепочки `SDWAN_IP_MAPPING` нет, `urandom_seed`/busybox/`gl-cloud` = `/rom`, чужих ключей и cron нет).

**Апгрейд:** Online, Keep Settings, 14:18–14:20 (~1,5 мин). Перед ним: `beryl-config-backup --force` (R2) + `scripts/backup.sh beryl` (Mac + R2), образ `beryl-backups/fw/mt3600be-4.9.1_release1-1048-1123-1795380543.bin` (sha256 `3fb670be…`, сверен с `/tmp/firmware_sha256` роутера). После: `scripts/restore-after-upgrade.sh` → `deploy/install.sh beryl`; сверка baseline (WG 3 профиля + 1 пир сервера, md5 sing-box/xray/profiles, AdGuard, LAN, Wi-Fi/регион US, репитер, switch-button) сошлась.

**Фикс в 4.9.1 устроен иначе, чем на MT6000/MT3000:** отдельного `mpifd/parameter_validator.lua` нет, проверка встроена в пересобранный `/usr/local/lib/lua/5.4/cloud/astrowarp.lua` (сборка 23.11, whitelist-паттерн `^[%w_%.:/+%-]+$`; `gl-sdk4-cloud git-2026.325`). После апгрейда появились слушатели `gl_nas_sys` 6000–6002 (правило WAN-drop на месте).

**Грабли этого раза:**
1. `scans/` панели не в keep-list (22 МБ в RAM при прошивке) → после апгрейда каталога нет. `restore-after-upgrade.sh` его не доливал: в `tar -tzf` каталог идёт со слешем (`etc/xray-panel-cli/scans/`), а сравнение было точным. Исправлено (`grep -qx -e "$f" -e "$f/"`).
2. Ручная доливка `(cd stage && tar -czf - .) | ssh … tar -xzf -` притащила запись `./` с правами mktemp-каталога (700) и выставила **`/` на роутере в 700**. Починено `chmod 755 /`. Паковать по именам путей, не `.`; после любой ручной распаковки в `/` проверять `ls -ld /`.
3. Пакет `zoneinfo-asia` restore-скрипт не переставляет, если файл `/usr/share/zoneinfo/Asia/Tbilisi` уже есть (он в keep-list) — время в логах верное, в `opkg list-installed` пакета нет. Не чинить.
4. Beryl 7 сам выходит в интернет репитером к `XXX.v52`, как только включён, — «включить без WAN» для проверки не получается; GoodCloud подключается сразу.

**Боковая кнопка и дашборд.** На 4.9.x VPN Dashboard туннельный, старые якоря launcher-а отсутствуют → карточка XRAY и селектор Side switch на Beryl 7 не работали с самого переноса. 27.10.2026 16:59 кнопку со штатной страницы назначили на `vpn`/`5003` (Tunnel 1 = WG-клиент `Flint2-GE`), наш hotplug стал уступать (`skip: switch-button bound to native 'vpn'`). 23.11 сделан Phase 4b (`HANDOFF-DASHBOARD-INTEGRATION.md`): пункт `VPN → XRAY (sing-box)` на странице Toggle Button Settings через подмену RPC и своя карточка XRAY с профилями в ряду туннелей. Состояние на конец дня: `switch-button.func=xray`, `sing-box.bind_switch=1`, Tunnel 1 выключен (`native_vpn_disabled=route_policy.@rule[0]`), кнопка в OFF.

**GoodCloud** на Beryl 7 остался включён и привязан (решение владельца). В разборе RemoteToHome упомянута вторая, не закрытая на 22.11 слабость облачного клиента — см. `HOME-INFRA.md` §8.

## 8. Апгрейд 4.9.1 → 4.9.2 (2026-11-25)

- **4.9.2:** «Fixed vulnerability VDB-submit-1113491 and enhanced the security protection of NAS identity authentication» (сервис `gl_nas_sys`, порты 6000–6002).
- **Перед:** быстрая проверка индикаторов чистая; снапшоты `beryl-self-mt3600be-…` (R2) и `beryl-mt3600be-20261125-095743Z` (Mac+R2); образ `beryl-backups/fw/mt3600be-4.9.2_release1-1049-1124-1795513900.bin` (sha256 `4cf4c4a4…` = `list-sha256.txt`).
- **Апгрейд:** Online, Keep Settings, 13:59:57 → 14:01:20. После: `scripts/restore-after-upgrade.sh` (сам долил `scans/`) → `deploy/install.sh beryl`; baseline идентичен; снапшот `beryl-mt3600be-20261125-100323Z` (4.9.2).
- **Launcher на 4.9.2 работает без правок** (якоря `tunnels-container`/`add-tunnel-card`, RPC `switch-button.*`/`vpn-client.get_tunnel` те же). Но патч `gl_home.html` был возвращён в 14:02:41, а веб-морда открыта раньше → «панели не встали» до Cmd+Shift+R. Вывод: после прошивки сначала `deploy/install.sh`, потом restore-скрипт; UI открывать после патча.
- Скрипт сообщества `gl-helper-triage.sh` 2.55 (`--check --no-report`) прогнан 25.11 16:34 на 4.9.2: **IOC=0**, «no gl-helper indicators found» — см. `HOME-INFRA.md` §5.1i.

## 9. sing-box 1.14.9, починка VPN Scout, вкладка Administration (2026-12-17/18)

**Симптом 17.12:** ни один профиль к `vpn.sys-lab.xyz:9443` не подключается, в `/var/log/sing-box.log` — `reality verification failed`. Ключ, short ID, UUID и часы совпадали, порт открыт, сервер обслуживал других клиентов.

**Причина:** Xray ≥ 26.9.8 отклоняет Reality-клиентов без key share `X25519MLKEM768`, а sing-box 1.13.11 её из ClientHello вырезает ([sing-box#4520](https://github.com/SagerNet/sing-box/issues/4520)). На flint2 Xray 26.11.9 стоит с 10.11 (`HOME-INFRA.md` §5.1e); последнее подключение Beryl в логах flint2 — 25.10, то есть поломка месяц оставалась незамеченной.

**Лечение:** sing-box **1.14.9**. 17.12 на Beryl 7 поставлена официальная сборка `sing-box-1.14.9-linux-arm64-musl.tar.gz` (sha256 архива `798cc257…`, бинарь 87 МБ). **С 18.12 `deploy/update-sing-box.sh` ставит свою сборку** (`scripts/build-sing-box.sh`, тот же коммит исходника, 42,5 МБ) — на Beryl AX она стоит с 12:40 (`UPGRADE-PLAN-4.11.0.md` §13.1), **на Beryl 7 — с 18.12 12:50**: проверена в боевом режиме (TUN, активен DE-1, выход Франкфурт, ~70 Мбит/с, тест задержки по всем живым профилям, ошибок в логе нет); официальный бинарь 87 МБ остался для отката в `/usr/share/sing-box-rollback/sing-box`; снапшоты `beryl-self-mt3600be-20261218-085117Z` (R2) и `beryl-mt3600be-20261218-085207Z` (Mac + R2, ~22 МБ, sha256 бинаря внутри сверен). Скрипт `deploy/update-sing-box.sh <host>`: сверяет sha256, проверяет на роутере, что новый бинарь запускается и принимает живой конфиг, и только потом меняет; прежний бинарь и конфиг — в `/usr/share/sing-box-rollback/`.

**Грабли:**
1. Сборка `linux-arm64` без суффикса линкуется с glibc → на OpenWrt `ash: sing-box: not found`. Брать только `-musl`.
2. Откатные копии не класть в `/root` и `/etc/xray-panel-cli` — оба каталога целиком уходят в бэкап (Pipeline 2/3), 35-мегабайтный бинарь раздувает каждый снапшот. Положены в `/usr/share/`.
3. Перед апгрейдом Xray на flint2 проверять, что клиенты на sing-box (оба Beryl) его переживут.

**VPN Scout (коммит `813415a`):**
- пресеты kort0881: автор перенёс списки в `data/githubmirror/` → 404; адреса обновлены;
- URL любого источника, включая пресеты, меняется кнопкой **Edit** (у пресета — **Default** для возврата);
- **Upload**: .txt с компьютера, до 10 МБ, лежит в `/etc/xray-panel-cli/lists/`;
- deep-проверка и тест задержки профиля считают туннель живым, если ответил Google **или** Яндекс — серверы в РФ, откуда Google недоступен, раньше отбрасывались;
- скан, оборванный по hard timeout, больше не блокирует следующий;
- `panel-rerender -import файл` — добавить профили по SSH, без пароля панели.

Пока активен профиль, через который не открывается GitHub (например RU-1), источники с роутера не скачиваются — переключиться на профиль flint2 или включить «Pause active VPN tunnel during scan».

**Вкладка Administration (коммит `51fa18c`):** смена пароля панели — текущий + новый дважды, ≥ 8 символов, действует сразу. Хеш в `/etc/xray-panel-cli/auth.json`, он важнее `auth.password_bcrypt` из `panel.yaml`; `panel.yaml` панель не пишет. Не задано нигде → `admin` / `admin` и жёлтый баннер. Забыли пароль: удалить `auth.json`, перезапустить панель. `auth.json` и `lists/` добавлены в keep-list и в `restore-after-upgrade.sh`. На Beryl 7 остался прежний пароль из `panel.yaml`.

**Публичные профили, добавленные 18.12** (из ~43 тыс. уникальных серверов публичных списков, проверка из Грузии; серверы чужие и бесплатные — банки и важные аккаунты через них не открывать):

| Профиль | Сервер | Что проверено |
|---|---|---|
| 🇷🇺 RU-1 (dobrotogether) | `cdn.dobrotogether.fun:443`, ws+tls | выход разный по сайтам: Москва `5.59.205.131` и Финляндия (Cloudflare); GitHub, YouTube, Госуслуги не открываются |
| 🇷🇺 RU-2 (msk5.hopnode) | `9a7c6ct.msk5.hopnode.icu:443`, reality | открывает Яндекс/VK/Rutube/Ozon, зарубежное нет; выход по IP не подтверждён; медленный |
| 🇬🇧 GB-1 (London) | `172.99.190.240:52014`, reality | Лондон, ~50 Мбит/с |
| 🇺🇸 US-1 (Ashburn) | `5.161.29.23:443`, reality | Ашберн, ~30 Мбит/с |
| 🇩🇪 DE-1 (Frankfurt) | `64.204.147.124:52014`, reality | Франкфурт, ~64 Мбит/с |

Серверов с российским выходом в публичных списках почти нет: из ~1500 адресов в РФ рабочих два. Список `ru-sni` у kort0881 — это российский **SNI**, а не расположение сервера. Флаг в имени и страна по реестру RIPE расположение не доказывают — проверять выходной IP.

**Откат панели:** `/usr/share/xray-panel-rollback-20261218/` (бинари до правок Scout и до Administration, `profiles.json` до каждого добавления).

**Beryl AX (GL-MT3000) — сделано 2026-12-18 ~12:15**, см. `UPGRADE-PLAN-4.11.0.md` §13: `deploy/update-sing-box.sh beryl-ax` → `deploy/install.sh beryl-ax` → `scripts/restore-after-upgrade.sh --host beryl-ax` (keep-list) → те же пять профилей через `panel-rerender -import`.

**Бэкапы после всех правок (18.12):** Beryl 7 — `beryl-self-mt3600be-20261218-080427Z` (R2) и `beryl-mt3600be-20261218-080519Z` (Mac + R2); Beryl AX — `beryl-self-mt3000-20261218-081746Z` (R2) и `beryl-mt3000-20261218-081842Z` (Mac + R2). Снапшоты выросли с ~19,5 до ~37,5 МБ: sing-box 1.14.9 весит 87 МБ против 35 МБ у 1.13.11. Скрипты бэкапа править не пришлось — `/etc/xray-panel-cli/` и оба бинаря они берут целиком.
