#!/bin/bash
# Выкладка сайта экскурсий на Верстак (с 08.12.2026, решение владельца: без GitHub Pages).
# memogo.top отдаёт файлы из /srv/ekskursii/current — это ссылка на одну из папок releases/.
#   bash deploy.sh             — выложить то, что лежит в origin/main (только закоммиченное и отправленное в GitHub)
#   bash deploy.sh --rollback  — вернуть предыдущую выкладку
# Подмена атомарная (mv ссылки), после неё — проверка сайта; не прошла — сам возвращает прежнюю выкладку.
# Старые выкладки не удаляются (~6 МБ каждая).
# EKSK_ROOT и EKSK_PORT — только для проверки скрипта на тестовом nginx.
set -euo pipefail
cd "$(dirname "$0")"
ROOT=${EKSK_ROOT:-/srv/ekskursii}
PORT=${EKSK_PORT:-443}
REL=$ROOT/releases
FILES=(index.html styles.css app.js robots.txt data fonts img)
NO_CHECK=0

current() { local t; t=$(readlink "$ROOT/current" 2>/dev/null) || return 0; echo "${t#releases/}"; }

switch() {
  ln -sfn "releases/$1" "$ROOT/current.new"
  mv -Tf "$ROOT/current.new" "$ROOT/current"
}

# Сайт отвечает и отдаёт именно файлы выкладки $1
check() {
  local f got want
  for f in index.html app.js data/excursions.json; do
    got=$(curl -fsS -m 20 --resolve "memogo.top:$PORT:127.0.0.1" "https://memogo.top:$PORT/$f" | sha256sum) || return 1
    want=$(sha256sum < "$REL/$1/$f")
    [ "$got" = "$want" ] || { echo "   $f: сайт отдаёт не то, что выложено"; return 1; }
  done
}

switch_checked() {  # $1 — куда переключить, $2 — куда вернуть при сбое
  switch "$1"
  if [ "$NO_CHECK" = 1 ]; then echo "выложено без проверки сайта (первая выкладка): $1"; return 0; fi
  sleep 1
  if check "$1"; then
    echo "выложено и проверено: $1"
  else
    if [ -n "$2" ]; then switch "$2"; echo "!!! проверка не прошла — вернул $2"; else echo "!!! проверка не прошла, возвращать некуда"; exit 1; fi
    # провалившуюся новую выкладку убираем из списка, чтобы --rollback на неё не попал
    [ "${3:-}" = new ] && mv "$REL/$1" "$REL/.failed-$1" && echo "   папка оставлена как releases/.failed-$1"
    exit 1
  fi
}

[ -d "$REL" ] || { echo "нет $REL — папку создаёт владелец (sudo), см. AGENTS.md"; exit 1; }

case "${1:-}" in
  --rollback)
    cur=$(current)
    prev=$(ls -1 "$REL" | grep -v '^\.' | sort | grep -x -B1 -- "$cur" | head -1 || true)
    [ -n "$cur" ] && [ "$prev" != "$cur" ] || { echo "откатывать некуда (сейчас: ${cur:-ничего})"; exit 1; }
    switch_checked "$prev" "$cur"
    ;;
  --no-check)
    NO_CHECK=1 ;&
  "")
    git fetch -q origin main
    sha=$(git rev-parse origin/main)
    name=$(date +%Y%m%d-%H%M%S)-${sha:0:7}
    tmp=$REL/.tmp-$name
    mkdir "$tmp"
    git archive "$sha" "${FILES[@]}" | tar -x -C "$tmp"
    python3 -I -c 'import json,sys; n=len(json.load(open(sys.argv[1]))); assert n > 0; print("мест:", n)' "$tmp/data/excursions.json"
    chmod -R u=rwX,go=rX "$tmp"
    mv "$tmp" "$REL/$name"
    # сервер сердечек (голосование) — рядом, вне папки сайта: nginx его не отдаёт; служба ekskursii-hearts читает его отсюда
    mkdir -p "$ROOT/app"
    git show "$sha:server/hearts.py" > "$ROOT/app/hearts.py.new"
    if cmp -s "$ROOT/app/hearts.py.new" "$ROOT/app/hearts.py"; then rm -f "$ROOT/app/hearts.py.new"
    else
      mv "$ROOT/app/hearts.py.new" "$ROOT/app/hearts.py"; echo "сервер сердечек обновлён"
      if [ -z "${EKSK_ROOT:-}" ] && systemctl --user -q is-active ekskursii-hearts; then
        systemctl --user restart ekskursii-hearts || echo "!!! службу ekskursii-hearts перезапустить не удалось"
      fi
    fi
    switch_checked "$name" "$(current)" new
    ;;
  *) echo "использование: bash deploy.sh [--rollback]"; exit 2 ;;
esac
