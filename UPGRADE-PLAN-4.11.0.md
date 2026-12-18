# Beryl AX (GL-MT3000) — план апгрейда 4.8.1 → 4.11.0

Подготовлено: 2026-10-25. Текущая прошивка: **4.8.1 release8** (2025-08-19). Цель: **4.11.0 release3** (собрана 2026-09-24, выложена 2026-09-28).
Сделано по образцу `flint2-backups/UPGRADE-PLAN-4.11.0.md` и `restore-after-upgrade.sh`, чтобы уроки апгрейдов flint2 (2026-06-21 U-Boot recovery + 4 часа руками; 2026-09-28 keep-list + скрипт = 4 минуты) не повторять заново.
**Апгрейд выполнен 2026-10-25, итог в §9.**

---

## 0. TL;DR / Go-No-Go

- **Бэкапы сняты 2026-10-25** (§2): роутерный (R2, шифр.) и Mac-овский (plaintext + sha256 + R2 шифр.). Роутерный снапшот скачан из R2, расшифрован и проверен: 153 записи, все ключевые файлы на месте.
- **`/etc/sysupgrade.conf` дополнен нашими путями** (§1.2): `sysupgrade -l` = 146 записей, 21 наш. До этого стандартный keep-list 4.8.1 НЕ сохранял ни sing-box, ни xray-panel-cli, ни rclone/pass, ни launcher.
- **`scripts/restore-after-upgrade.sh`** (§6) закрывает остальное: rc.d enable/disable, opkg (htop + LuCI), zoneinfo/localtime, cron, keep-list, smoke-тест. `--dry-run` 2026-10-25 прошёл чисто.
- **Локальные образы** (§3): `home-lab/beryl-backups/fw/` — 4.11.0 `.tar` (sha256 сверен с официальным `list-sha256.txt`), 4.8.1 `.tar` для отката, `.img` обеих версий для U-Boot web-recovery.
- **Почему панель «не видела» обновление:** в 4.8.1 включённый RC-канал (`upgrade.general.rc_upgrade=1`) тянет `fw.gl-inet.com/firmware/mt3000/rc/list-sha256.txt`, которого больше нет (404 HTML) → проверка молча возвращает пусто. RC выключен через `upgrade.set_config` 2026-10-25, панель видит 4.11.0. Не включать обратно.
- **Риски 4.11.0 на MT3000 (форум GL, октябрь 2026):** WG-клиент виснет при Tailscale + IP Masquerading (staff: фикс в 4.11.1; у нас Tailscale не залогинен); у части пользователей после прошивки не поднимались Wi-Fi/админка, помогали несколько 4-секундных reset; lockout IoT-правилом при LAN 192.168.10.1 (staff: починено в release3; у нас 192.168.200.1).
- **Рекомендация:** делать дома, с Beryl на столе и кабелем под рукой, **Keep Settings = ВКЛ**. Не ребутать повторно «на всякий случай» (урок flint2 2026-06-21).

---

## 1. Что на роутере кастомного и что переживёт апгрейд

Инвентарь снят с `/overlay/upper` и сверен с `/rom` (стоковые копии отброшены).

### 1.1 Переживает keep-settings само (стандартный keep-list 4.8.1, `sysupgrade -l`)

| Что | Где |
|---|---|
| Все UCI: network (LAN 192.168.200.1/24), wireless, repeater (апстрим к flint2), dhcp, firewall, **wireguard** (3 клиентских профиля), **wireguard_server** (1 пир), **sing-box** (uci-часть), **switch-button**, system (TZ Asia/Tbilisi, ntp), adguardhome, tailscale, gl-cloud, upgrade (rc_upgrade=0), … | `/etc/config/*`, `/etc/config/gl_nas/` |
| AdGuard Home конфиг | `/etc/AdGuardHome/config.yaml` |
| SSH authorized_keys + host-ключи dropbear | `/etc/dropbear/` |
| root-пароль, юзеры | `/etc/passwd`, `/etc/shadow`, `/etc/group` |
| cron (2 строки: gl-update-cable-mac, beryl-config-backup) | `/etc/crontabs/root` |
| opkg custom feed (v2raya) | `/etc/opkg/customfeeds.conf` |
| TLS-сертификаты админки | `/etc/uhttpd.crt|key`, `/etc/nginx/nginx.cer|key` |
| имена клиентов GL UI | `/etc/oui-tertf/client.db` |

### 1.2 НЕ было в keep-list → **добавлено в `/etc/sysupgrade.conf` 2026-10-25**

| Что | Путь |
|---|---|
| sing-box бинарь (35 МБ) + конфиг + init | `/usr/bin/sing-box`, `/etc/sing-box/`, `/etc/init.d/sing-box` |
| xray-panel-cli бинарь (10 МБ) + init | `/usr/bin/xray-panel-cli`, `/etc/init.d/xray-panel-cli` |
| конфиг панели, профили VLESS, VPN Scout sources | `/etc/xray-panel-cli/panel.yaml`, `profiles.json`, `sources.json` (**`scans/` сознательно не в keep-list**: 22 МБ, есть в бэкапе) |
| xray client config (socks 1080 → vless) | `/etc/xray/` |
| хук боковой кнопки | `/etc/hotplug.d/button/50-sing-box-switch` |
| sidebar-лаунчер панели | `/www/xray-panel-launcher.js` (патч `gl_home.html` НЕ сохраняем — пере-накатывает `deploy/install.sh`) |
| бэкап: rclone.conf, пароль шифрования, state, списки | `/etc/rclone/`, `/etc/beryl-backup.pass`, `/etc/beryl-backup/`, `/etc/backup/`, `/usr/sbin/beryl-config-backup` |
| sysctl mptcp off | `/etc/sysctl.d/99-disable-mptcp.conf` |
| ключ фида v2raya | `/etc/opkg/keys/` |
| /root (там `.config`, мусорный `'import`) | `/root/` |
| зона времени для Go-бинарей | `/usr/share/zoneinfo/Asia/Tbilisi` |

Резервная копия старого файла: `/etc/sysupgrade.conf.bak-2026-10-25`. Проверка: `ssh beryl "sysupgrade -l | grep -cE 'sing-box|xray-panel-cli'"` → 10.
Объём keep-list ≈ 46 МБ (RAM 491 МБ, available ~285 МБ — как на flint2 с 42 МБ, ок).

### 1.3 Всё равно теряется и восстанавливается скриптом (§6)

- **rc.d-симлинки:** enable `sing-box`, `xray-panel-cli`; disable `odhcpd rtty samba4 tor` (были выключены нами, списки в `/etc/backup/services-*.txt`).
- **opkg-пакеты, поставленные руками (27):** `htop` + LuCI-стек (`luci luci-app-firewall luci-app-opkg luci-compat luci-i18n-* luci-mod-* luci-proto-* luci-theme-bootstrap` + libs). Удалённый стоковый `mptun-core` после прошивки вернётся — не важно.
- **Патч `/www/gl_home.html`** (кнопка панели): `deploy/install.sh beryl`.
- `/tmp/localtime` → Asia/Tbilisi: в 4.8.1 `zoneinfo-asia` стоковый, в 4.11 проверить; скрипт доставит и сделает `/etc/init.d/system restart`.
- `sysctl` mptcp, права 600/755 — скрипт.

---

## 2. Бэкапы (состояние на 2026-10-25)

| Что | Где | Отметка |
|---|---|---|
| **Роутерный снапшот** (Pipeline 2, v3-скрипт, шифр.) | R2 `r2:sys-lab-home-backups/beryl-snapshots/beryl-self-20261025-183323Z.tar.gz.enc` | 19 275 312 байт; скачан, расшифрован, 153 записи — проверено |
| **Mac-снапшот** (Pipeline 3, plaintext) | `beryl-xray-web-console/backups/beryl-20261025-183812Z.tar.gz` | 19 275 359 байт, sha256 `2e4d10107a57728f6193bc86a78be99e5ca5a40b9e9e7fc59faa32de628e3ed4` (файл `.sha256` рядом) |
| то же, шифр. | R2 `beryl-snapshots/beryl-20261025-183812Z.tar.gz.enc` | 19 275 376 байт |
| предыдущие | R2/Mac `beryl-*20260622*` | исторические (скоуп уже) |

В обоих снапшотах манифест: glversion, `uci export system` (TZ/ntp), счётчики VPN, списки `packages-user-installed` / `packages-removed-vs-rom` / `services-disabled-vs-rom` / `sysupgrade-keep-list`, сам `sysupgrade.conf`.
Расшифровка R2-копий: `openssl enc -d -aes-256-cbc -pbkdf2 -pass file:<pass> -in <file>.enc -out <file>` (pass = `beryl:/etc/beryl-backup.pass` = 1Password «system-backup pass»).

Чего в бэкапах **нет** (делать руками при чистой перешивке): мастер первичной настройки GL (admin-пароль; LAN потом из `/etc/config/network`), привязка GoodCloud (в `gl-cloud`, может потребовать перелогин), Tailscale (не залогинен — нечего терять), включение sing-box тумблером/кнопкой.

---

## 3. Прошивка 4.11.0 — факты

Из `fw.gl-inet.com/firmware/mt3000/release/metadata_4.11.0` и `list-sha256.txt`:

- Файл: `mt3000-4.11.0_release3-1147-0924-1790238340.tar`, **80 408 765 байт**, sha256 `7f0cf627d6ad778c11ae0fefe668ac3c6eedd3164f6c215281649b2656afcc0e`.
- База: `OpenWrt 21.02-SNAPSHOT r15812+926-46b6ee7ffc`, target `mediatek/mt7981`, board `glinet_gl-mt3000`, тип `release3`, сборка 2026-09-24 15:48:49. Закрытый MTK-драйвер, как и 4.8.1 (op24/op25 — отдельный бета-канал, не наш).
- `upgrade_control` пустой, канал stable — серверных ограничений выката нет.
- Локальные копии: `home-lab/beryl-backups/fw/mt3000-4.11.0_release3-*.tar` (+`.sha256`, сверен), `mt3000-4.8.1-0819-1755615825.tar` (откат, sha256 `ee038ee0…`), `*.img` обеих версий для U-Boot (хэши в `.sha256` рядом, официальных нет).
- 4.11.1 beta1 (2026-09-29) чинит только HTTPS к админке по DDNS/MagicDNS; фикс WG+Tailscale обещан «скорее всего в 4.11.1».

Релиз-ноты: Mesh (EasyMesh, главный роутер только в Router mode; узел теряет свой IP/подсеть и VPN), AmneziaWG client+server (2.0 с I1–I5, вводятся вручную), Network Quality, Security Scan, VLAN 802.1Q, UPnP-тумблер, DNS-дашборд, X-VPN, GoodPAS.

Что может задеть нас:

| Изменение | Риск | Что проверить после |
|---|---|---|
| DNS-дашборд (WAN/VPN/Manual/Encrypted) | средний: sing-box tun со своим DNS (1.1.1.1 через туннель) + `gl-dns override_vpn=1` | `uci show gl-dns`; с VPN вкл: `nslookup` через клиента; AdGuard (сейчас выключен) не включился сам |
| Repeater к flint2 (wwan `apclix0`) | низкий-средний: wireless/repeater мигрируют | после бута интернет есть, `ubus call network.interface.wwan status` up |
| Новый `gl_home.html` | ожидаемо: патч теряется | `deploy/install.sh beryl`, Cmd+Shift+R |
| LuCI | 4.11 может привезти свой luci или сломать наш набор | `opkg list-installed \| grep -c luci`; скрипт доставит недостающее |
| Кнопка сбоку (switch-button + hotplug) | низкий | переключить туда-обратно, `logread \| grep sing-box` |
| WG+Tailscale deadlock | нулевой пока Tailscale не залогинен | не включать IP Masquerading до 4.11.1 |
| Wi-Fi/админка не поднялись после прошивки (форум) | низкий-средний | 4-сек reset (network repair), повторить до 3 раз; потом U-Boot |
| Mesh-страница | только если трогать | **не переводить в узел**, пока не решено (теряет 192.168.200.x и VPN) |

---

## 4. Прямо перед апгрейдом (5 минут)

```sh
cd ~/Documents/projects/home-lab/beryl-xray-web-console
# 1. Свежие снапшоты обоих pipeline (hash-skip обходим --force)
ssh beryl '/usr/sbin/beryl-config-backup --force; tail -3 /etc/beryl-backup/beryl-backup.log'
scripts/backup.sh beryl
# 2. keep-list видит наши пути, RAM есть
ssh beryl "sysupgrade -l | grep -cE 'sing-box|xray-panel-cli|rclone|beryl-backup'; free | head -2"
# 3. Baseline (сравнить после)
ssh beryl "cat /etc/glversion; /etc/init.d/sing-box status; uci -q get sing-box.config.enabled; uci show wireguard | grep -c =peers; crontab -l | wc -l; opkg list-installed | wc -l; curl -s -o /dev/null -w 'panel %{http_code}\n' http://127.0.0.1:9092/"
# 4. sha256 локального образа (если будет Local Upgrade)
(cd ../beryl-backups/fw && shasum -a 256 -c mt3000-4.11.0_release3-1147-0924-1790238340.tar.sha256)
```

Beryl — репитер за flint2, домашняя сеть от него не зависит; побочных алертов (watchdog/exit1.dev) не будет.

---

## 5. Апгрейд

**Способ А:** Admin Panel → System → Upgrade → Firmware Online Upgrade (теперь показывает 4.11.0) → **Keep Settings ВКЛ** → Upgrade. 80 МБ, sha256 сверяет GL. 3–5 минут.

**Способ Б:** Firmware Local Upgrade → `beryl-backups/fw/mt3000-4.11.0_release3-1147-0924-1790238340.tar` (sha256 из §3) → Keep Settings ВКЛ → Install.

**Не делать:** `opkg upgrade` до или после; повторный ребут «на всякий случай»; Reset settings; включать RC-канал.

**Если не поднялся за 10 минут** (нет Wi-Fi Beryl / 192.168.200.1, нет ssh):
1. Подождать ещё 5 минут (первый бут мигрирует конфиги).
2. Короткий reset ~4 с (network repair) — форумный опыт на 4.11.0: Wi-Fi возвращался после 1–3 таких нажатий, настройки оставались.
3. U-Boot web-recovery: ноут кабелем в LAN, статика `192.168.1.2/24`; выключить, зажать RESET, включить, держать до частого мигания LED → `http://192.168.1.1` → залить **`.img`** из `beryl-backups/fw/`. Это чистая прошивка (LAN 192.168.8.1, мастер задаёт пароль). На форуме есть отчёт, что загрузка в U-Boot зависала на 100 % (тема 70575) — при повторе пробовать другой браузер/кабель.

---

## 6. После апгрейда

### 6.1 Скрипт (5 минут)

```sh
cd ~/Documents/projects/home-lab/beryl-xray-web-console
scripts/restore-after-upgrade.sh --dry-run     # показать, что будет сделано
scripts/restore-after-upgrade.sh               # выполнить
```

Что делает (идемпотентно): sha256 tarball → ssh (подсказка про `ssh-keygen -R`, если host-ключи сменились) → доливает из `backups/beryl-*.tar.gz` только то, чего на роутере нет → права → дополняет `/etc/sysupgrade.conf` → `opkg update` + `htop` + LuCI (+ `zoneinfo-asia`, если нет) → `/etc/init.d/system restart` при отсутствии `/tmp/localtime` → sysctl → строка cron → enable+restart `sing-box`, `xray-panel-cli` → disable `odhcpd rtty samba4 tor` → smoke-тест → напоминает про `deploy/install.sh`.
Флаги: `--dry-run`, `--no-opkg`, `--no-luci`, `--tarball FILE` (`.enc` из R2 + `--pass FILE`), `--host root@192.168.8.1` (после чистой прошивки).

### 6.2 Пере-патч GL UI кнопкой панели (2 минуты)

```sh
deploy/install.sh beryl
```
Не трогает существующий `panel.yaml`, кладёт launcher и `<script>` в новый `gl_home.html`. После: Cmd+Shift+R в админке.

### 6.3 Только при чистой перешивке (U-Boot), до 6.1

Cherry-pick UCI из tarball (не всё подряд, схемы 4.11 могут отличаться): `network`, `wireless`, `repeater`, `dhcp`, `firewall`, `wireguard`, `wireguard_server`, `sing-box`, `switch-button`, `system`, `adguardhome`, `dropbear` + `/etc/dropbear/authorized_keys`, `/etc/passwd|shadow|group`, `/etc/AdGuardHome/config.yaml`, `/etc/crontabs/root`, `/etc/opkg/customfeeds.conf` + `/etc/opkg/keys/`. Затем `reboot`, затем 6.1 (`--host root@192.168.8.1`, пока LAN не вернулся на 192.168.200.1) и 6.2.

### 6.4 Ручные проверки в UI (5 минут)

- Internet: репитер подключён к flint2 (`XXX.v52`/`XXX.v24`), интернет есть.
- VPN → WireGuard Client: 3 профиля на месте; VPN Dashboard: наш sing-box-профиль и кнопка сбоку переключают.
- Панель `http://192.168.200.1:9092/` → 401 → логин работает; кнопка панели в сайдбаре GL.
- System → Upgrade: показывает 4.11.0 текущей, RC выкл.
- Applications → AdGuard Home: как было (выключен); Network → UPnP выкл; DNS-дашборд: режим как до апгрейда.
- Новое: VPN → AmneziaWG client/server появились (можно настроить клиента к flint2 позже); **Mesh не трогать**.

---

## 7. Smoke-тест (делает скрипт, можно руками)

```sh
ssh beryl "cat /etc/glversion; /etc/init.d/sing-box status; pgrep -f xray-panel-cli >/dev/null && echo panel-up || echo PANEL-DOWN; \
  curl -s -o /dev/null -w 'panel %{http_code}\n' http://127.0.0.1:9092/; \
  uci show wireguard | grep -c =peers; readlink /tmp/localtime; date; crontab -l | wc -l; \
  opkg list-installed | grep -cE '^(htop|luci) '; grep -q xray-panel-launcher /www/gl_home.html && echo patch-ok || echo PATCH-ABSENT; \
  sysupgrade -l | grep -cE 'sing-box|xray-panel-cli'; uci -q get upgrade.general.rc_upgrade; \
  ubus call network.interface.wwan status | grep '\"up\"'; logread | grep -ciE 'error|fail'"
```
Ожидание: panel 401, 3 WG-профиля, localtime Asia/Tbilisi, 2 cron-строки, patch-ok, ≥7 путей keep-list, rc_upgrade 0, wwan up.

---

## 8. Откат

- UI → System → Upgrade → Local Upgrade с `beryl-backups/fw/mt3000-4.8.1-0819-1755615825.tar` (sha256 `ee038ee0…`), Keep Settings ВКЛ. После отката тоже `scripts/restore-after-upgrade.sh` (rc.d-симлинки и opkg). RC-канал оставить выключенным, иначе 4.8.1 снова «не видит обновлений».
- Полный откат к состоянию 2026-10-25 на любой прошивке: tarball §2 + `restore-after-upgrade.sh` + cherry-pick UCI (§6.3).

---

## 9. Результат (2026-10-25, 22:56–23:01 UTC+4)

- **Способ А через RPC** (`upgrade.upgrade_online {"keep_config":true,"keep_package":true}` — то же, что кнопка в панели; поллинг `get_online_upgrade_status`): скачивание 80 МБ за 10 с, статусы 1 (downloading) → 4 (hash verify ok) → 6, в 22:56:39 роутер сбросил сессии и ушёл в прошивку. Ping пропал через 36 с, вернулся через 61 с, ssh сразу (host-ключи dropbear сохранились). **4.11.0 release3, OpenWrt 21.02-SNAPSHOT r15812+926**, как и ожидалось.
- **Keep-list сработал полностью:** 24 из 25 проверенных путей на месте (бинари, init, hotplug, конфиги sing-box/xray/панели, rclone.conf, pass, state бэкапа, `/etc/backup/`, launcher, фид+ключ v2raya, zoneinfo Tbilisi, sysupgrade.conf, AdGuard, authorized_keys, cron). Единственный потерянный — `/etc/xray-panel-cli/scans/` (сознательно не в keep-list), вернул из Mac-tarball (`tar … --include='etc/xray-panel-cli/scans/*' | ssh beryl`), overlay после этого 43 %.
- **Потерялось ровно предсказанное:** rc.d-симлинки sing-box/xray-panel-cli, `htop`, патч `gl_home.html`; прошивка заново включила `tor`. **LuCI (22 пакета) пережил апгрейд** благодаря `keep_package=true` (GL «keep packages», панель передаёт его вместе с Keep Settings) — реинсталл не понадобился; 4.11 сам поставил `netify*` (DPI).
- **`scripts/restore-after-upgrade.sh`** (dry-run, затем боевой): chmod, `opkg update` + htop, sysctl, enable+restart sing-box/xray-panel-cli, disable+stop tor, smoke зелёный. **`deploy/install.sh beryl`**: пересобрал и залил панель, пере-патчил `gl_home.html`, панель перезапущена. Восстановление ≈ 2 минуты, ручных действий ноль (кроме сканов).
- **Проверки:** с Mac `http://192.168.200.1/` → 200, панель `:9092` → 401, DNS через Beryl резолвит; wwan-репитер к flint2 (`XXX.v52`) up, интернет есть; sing-box `active with no instances` (кнопка в положении «выкл», как до апгрейда), `enabled=1`, `bind_switch=1`; WG: 3 клиентских профиля, 1 пир сервера; cron 2 строки; `/tmp/localtime` → Asia/Tbilisi; `rc_upgrade=0`.
- **Новое в 4.11 по факту:** `upnpd` выкл; `prplmesh` agent enable=1 passive, `gl-mesh` base.enabled=0 mode=controller; новые wireless-секции `iot2g/iot5g` (GL-MT3000-ad7-IoT), `bbss5g` (gl-mesh-bh-), guest — все `disabled=1`; `network.iot` 192.168.10.1 disabled; правило `Block-LAN-mgmt-iot` (src=lan, dest 192.168.10.1) есть, но целит не в нашу LAN — безвредно; `gl-dns-v2` появился, AdGuard как был выключен; `amneziawg-tools` + `kmod-amneziawg` стоят. Прямой `/cgi-bin/luci` с localhost → 403 (гейт nginx GL; LuCI открывать через System → Advanced Settings).
- **Снапшот нового состояния:** R2 `beryl-self-20261025-190103Z.tar.gz.enc` (19 561 328 байт; в списках теперь netify* и htop).
- **Отклонения от плана:** нет. Улучшение после: `etc/xray-panel-cli/scans` добавлен в `RESTORE_IF_MISSING` restore-скрипта, чтобы в следующий раз сканы вернулись автоматически.
- **Осталось руками в UI:** переключить боковую кнопку туда-обратно (sing-box должен подняться/опуститься, `logread | grep sing-box`), открыть VPN Dashboard и WireGuard Client (3 профиля), заглянуть в System → Upgrade (4.11.0 текущая, RC выкл). Mesh и AmneziaWG — по отдельному решению.

---

## 10. Апгрейд 4.11.0 → 4.11.1 (2026-11-23, security-фикс CSA-2026-01)

Повод и чек-лист индикаторов — `flint2-xray-web-console/HOME-INFRA.md` §5.1h. Beryl AX был выключен в окно атаки (20–21.11), но работал в месяцы, когда на MT3000 ставили «старый бэкдор» (09.2025–05.2026), поэтому проверялся и на него.

- **Проверка до апгрейда — чисто:** нет `/etc/mp_ip_mapping_info`, цепочки `SDWAN_IP_MAPPING`, `/bin/ulogd`, `/usr/bin/monitord`, `ujaild`; `urandom_seed`, `keep.d/netifd`, busybox, lua, `gl-cloud` = `/rom`; один SSH-ключ, cron штатный + self-backup. Дополнительно: в снапшоте `beryl-20261025-183812Z` (снят ещё на **4.8.1**, до апгрейда на 4.11.0) в `etc/backup/sysupgrade-keep-list.txt` нет `ulogd`/`urandom_seed` — бэкдор не мог «смыться» октябрьской прошивкой.
- **Перед:** `beryl-config-backup --force` (R2 `beryl-self-mt3000-20261123-113637Z`), `scripts/backup.sh beryl-ax` (`beryl-mt3000-20261123-113711Z`, 179 записей), образы `beryl-backups/fw/mt3000-4.11.1_release3-1221-1122-1795355349.{tar,img}` (`.tar` sha256 `d511cc5c…` = официальный `list-sha256.txt`; `.img` для U-Boot, sha256 посчитан локально).
- **Апгрейд:** Online, Keep Settings, 15:44:12 → 15:45:55.
- **После:** `scripts/restore-after-upgrade.sh --host beryl-ax` (htop, enable sing-box/xray-panel-cli, disable tor) → `deploy/install.sh beryl-ax`. Baseline «до/после» — отличается только версия (+ секция `wireless.halow0`). `scans/` на месте (исправление restore-скрипта от этого же дня сработало). Фикс: `mpifd/parameter_validator.lua`, `gl-sdk4-cloud git-2026.323`, `gl-sdk4-system-check`. Повторная проверка индикаторов чистая.
- **Панели:** у 4.11.x на MT3000 тот же туннельный VPN Dashboard, что у Beryl 7 на 4.9.x (`tunnels-container`, без `single-mode-wrapper`) — старая клон-карточка XRAY здесь тоже не монтировалась. Выкачен launcher Phase 4b (md5 `8312a119…`): XRAY в Toggle Button Settings и карточка с профилями (`HANDOFF-DASHBOARD-INTEGRATION.md`). Заодно обновлён `/usr/sbin/gl-unhide-cn-menus` до версии из git.
- **Снапшоты после:** R2 `beryl-self-mt3000-20261123-…` и Mac/R2 `beryl-mt3000-20261123-114827Z` (4.11.1, launcher в снапшоте = git).
- **Состояние:** режим роутера, репитер к flint2, кнопка назначена на XRAY (`func=xray`, `sub_func=10` = Primary Tunnel, `bind_switch=1`), кнопка в OFF → sing-box не запущен. SSID заводские (`GL-MT3000-ad7*`), `gl-mesh` mode=agent enabled=0 — след работы mesh-узлом 27–30.10; не трогалось. **Регион Wi-Fi в 15:53 переведён с DE/GE на US** (uci + `gl-txpower-init start` + reboot; откат `/root/wireless.bak-pre-US-2026-11-23`), параметры ограничения мощности — `HOME-INFRA.md` §5.3b. GoodCloud включён (решение владельца).

---

## 11. Апгрейд 4.11.1 → 4.11.2 (2026-11-25)

Общий итог раунда и уроки — `flint2-xray-web-console/HOME-INFRA.md` §5.1i. По Beryl AX:

- **4.11.2:** vdb-submit-1112986 (rtty) и vdb-submit-1112997 (проверка конфигурации/параметров против shell-инъекций).
- **Перед:** быстрая проверка индикаторов чистая; `beryl-self-mt3000-…` (R2) + `beryl-mt3000-20261125-101152Z` (Mac+R2, 180 записей); образы `mt3000-4.11.2_release1-1222-1124-1795496384.{tar,img}` (`.tar` sha256 `8df4ed8e…` = `list-sha256.txt`).
- **Апгрейд:** Online, Keep Settings, 14:14:20 → 14:16:01. **Сначала `deploy/install.sh beryl-ax` (патч UI в 14:16:46), потом `scripts/restore-after-upgrade.sh --host beryl-ax`** — так вкладка браузера не успевает загрузиться без launcher.
- **После:** baseline идентичен (включая регион US, `SKUenable=0`, `TxPower=100`); `scans/` скрипт долил сам; UI-якоря и RPC btnsettings на 4.11.2 те же. Снапшот `beryl-mt3000-20261125-102040Z` (4.11.2).
- **5 ГГц txpower=10 первые минуты после загрузки** — поведение прошивки (возврат к 100 в момент «ntp been valid» у gl-repeater), не ручная правка; см. HOME-INFRA §5.3b.
- **Проверка скриптом сообщества** (`gl-helper-triage.sh` 2.55, `--check --no-report`): IOC=0; учётка `stubby` — служебная (`stubby-vpn`), `/usr/bin/login` создаёт прошивка.
- **SSID/пароли возвращены 25.11 16:28** к `XXXX.24` / `XXX.52` из снапшота 27.10 (сбросились на заводские после работы mesh-узлом); состояние сетей и регион US не менялись — `HOME-INFRA.md` §5.3b. Снапшот после: `beryl-mt3000-20261125-123024Z`.

---

## 12. Апгрейд Beryl AX 4.11.2 → 4.11.4 (2026-12-14)

Разбор раунда (оба роутера) — `flint2-xray-web-console/HOME-INFRA.md` §5.1l.

- **Повод:** 4.11.4 пере-закрывает `vdb-submit-1112986` + hardening rtty, «unresolved in firmware 4.11.3» — тот же ID, что 4.11.2 объявляла закрытым. 4.11.3 на AX пропущена.
- **Перед:** `backups/beryl-mt3000-20261214-082603Z.tar.gz` (Mac plaintext + R2 `.enc`) и самоснапшот `beryl-self-mt3000-20261214-082346Z.enc` (`beryl-config-backup --force`); образ `fw/mt3000-4.11.4_release1-1226-1210-1796883998.tar`, sha256 `69a3755d6d0642371ac755d28ea81a0ae34bb4f806ee4d93e5bb4ee785669dc8` (сверен с `/tmp/firmware_sha256`).
- **Апгрейд:** RPC `upgrade_online {keep_config:true, keep_package:true}`, 12:27:18 → 12:28:50 (1 мин 32 с).
- **После:** `deploy/install.sh beryl-ax` → `scripts/restore-after-upgrade.sh --host beryl-ax`. SSID `XXXX.24`/`XXX.52`, cron 2, mesh 0 — как было. `AdGuardHome: down` в smoke — штатно для AX (`enabled=0` и до прошивки). Keep-list 192 → 180, наши пути целы (10 при пороге 7). Пост-снапшоты `…-083045Z` и `…-083113Z`.
- **ГРАБЛЯ:** в сборке MT3000 4.11.4 `gl-sdk4-cloud` остался **git-2026.327** (на flint2 после 4.11.4 — 344), `gl-sdk4-wg-client` — 323 против 344. Из ~124 пакетов `gl-sdk4-*` 118 идентичны, так что это не платформенное различие: заявленный фикс rtty на AX не подтверждается. Снять вопрос можно только выключением GoodCloud.
- **Откат:** `fw/mt3000-4.11.2_release1-1222-1124-1795496384.tar` (Local Upgrade + Keep Settings), затем restore-скрипт.

## 13. Beryl AX: sing-box 1.14.9, новая панель, профили (2026-12-18)

Причина и подробности — `MIGRATION-BERYL7.md` §9 (sing-box 1.13.11 не подключается к Xray ≥ 26.9.8 на flint2). До правок Beryl AX был на 4.11.4, sing-box 1.13.11, панель от 14.12; боковая кнопка в OFF, sing-box не запущен.

- **sing-box 1.14.9:** `deploy/update-sing-box.sh beryl-ax`. На AX overlay всего 140 МБ (свободно было 97 МБ), а новый бинарь 87 МБ. Скрипт поэтому сначала запускает бинарь из `/tmp` (RAM) и проверяет им живой конфиг, сверяет sha256 после записи на flash и **не оставляет старый бинарь на роутере, если места на оба не хватает** — так и вышло; старый 1.13.11 лежит в снапшотах от 14.12 (`beryl-mt3000-20261214-083045Z`). После замены свободно 68 МБ (ubifs сжимает).
- **Панель:** `deploy/install.sh beryl-ax` — VPN Scout с правкой URL и загрузкой списков, вкладка Administration. Пароль прежний, из `panel.yaml`; `admin`/`admin` не принимается.
- **Keep-list:** `scripts/restore-after-upgrade.sh --host beryl-ax` дописал в `/etc/sysupgrade.conf` `/etc/xray-panel-cli/auth.json` и `/etc/xray-panel-cli/lists/`.
- **Профили:** добавлены те же пять, что на Beryl 7 (RU-1, RU-2, GB-1, US-1, DE-1), `panel-rerender -import … -no-reload`; прежний `profiles.json` — в `/usr/share/xray-panel-rollback-20261218/`.
- **Проверка:** sing-box не запущен (кнопка OFF), поэтому все 8 профилей проверены отдельным временным процессом 1.14.9 без TUN. Оба профиля flint2 подключаются (выход `176.221.192.204`), RU-1, GB-1, US-1, DE-1 работают, RU-2 открывает только российские сайты, `FR(AzadNet)` мёртв (сервер отдаёт чужой сертификат).
- **Не тронуто:** активным остался `FR(AzadNet)` — при включении кнопки VPN не поднимется, пока в панели не выбран рабочий профиль. В `sources.json` остался ручной источник `ru` с несуществующим URL (404) — удалить в панели.
- **Бэкапы после:** `beryl-self-mt3000-20261218-081746Z` (R2), `beryl-mt3000-20261218-081842Z` (Mac + R2, sha256 сверен; внутри sing-box 87 МБ, новая панель, 8 профилей).
- **На будущее:** место на overlay AX — узкое место. `scans/` (22 МБ) и 87-мегабайтный sing-box вместе занимают большую часть; следующую версию sing-box ставить тем же скриптом, он откажется, если места меньше размера бинаря + 4 МБ. Первая прошивка с таким keep-list ещё не проверена.

### 13.1 Своя сборка sing-box вместо официальной (2026-12-18, 12:40)

Официальный 1.14.9 занял на AX 83 МБ из 140. Что ещё лежало на overlay: 5 сканов VPN Scout за май (21 МБ), панель (10 МБ), `netifyd` от GL (~7 МБ).

- **Сканы за май удалены** (`/etc/xray-panel-cli/scans/`), они есть в снапшотах до 18.12 12:18.
- **sing-box пересобран:** `scripts/build-sing-box.sh` — тег `v1.14.9`, исходник закреплён на коммите `45705f2f…` (его же печатает официальный бинарь как `Revision`), `CGO_ENABLED=0`, теги как у прежней 1.13.11 (`with_quic,with_grpc,with_dhcp,with_wireguard,with_utls,with_clash_api,with_gvisor`), линкер-флаги из `release/LDFLAGS` апстрима. Итог **42,5 МБ** (sha256 `e69a175b…`, Go 1.27.5). Ещё более узкий набор тегов экономит только 4 МБ — не стоит того.
- **Установка:** `deploy/update-sing-box.sh beryl-ax` теперь ставит эту сборку (собирает, если её нет; сверяет sha256; пробует из RAM; проверяет место).
- **Проверка в боевом режиме** (кнопка ON, активен DE-1): TUN поднят, выход Франкфурт, пять запросов подряд по 0,33 с, загрузка 10 МБ на ~51 Мбит/с, тест задержки всех 7 профилей проходит (оба профиля flint2 видны в `access.log` flint2), ошибок в логе нет. Трафик LAN-клиента через роутер отдельно не проверялся — клиентов не было.
- **Итог по месту:** занято 37 МБ, свободно **98 МБ** (было 68). Снапшоты снова ~19 МБ: `beryl-self-mt3000-20261218-084258Z` (R2), `beryl-mt3000-20261218-084341Z` (Mac + R2, sha256 бинаря внутри сверен).
- Профиль `FR(AzadNet)` владелец удалил, активен DE-1.
- **Beryl 7 переведён на ту же сборку 18.12 12:50** (`deploy/update-sing-box.sh beryl`), проверен и забэкаплен — `MIGRATION-BERYL7.md` §9.

