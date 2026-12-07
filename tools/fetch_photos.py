"""Скачать фото из data/excursions.json (поле photo_url) и сжать в img/<id>.webp.

Запуск из корня проекта: python3 -I tools/fetch_photos.py [--force] [id ...]
Сырые файлы кладутся в ../ekskursii-research/dl/photos (вне репозитория).
"""
import io, json, subprocess, sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT.parent / "ekskursii-research" / "dl" / "photos"
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36"


def main(argv):
    force = "--force" in argv
    only = {a for a in argv if not a.startswith("--")}
    data_path = ROOT / "data" / "excursions.json"
    data = json.loads(data_path.read_text())
    RAW.mkdir(parents=True, exist_ok=True)
    (ROOT / "img").mkdir(exist_ok=True)
    changed = False
    for e in data:
        if only and e["id"] not in only:
            continue
        url = e.get("photo_url")
        out = ROOT / "img" / f"{e['id']}.webp"
        if not url:
            print(f"-- {e['id']}: нет photo_url")
            continue
        if out.exists() and not force:
            if e.get("photo") != f"img/{out.name}":
                e["photo"] = f"img/{out.name}"; changed = True
            continue
        raw = RAW / e["id"]
        ua = "ekskursii-static-site/1.0 (photo download)" if "wikimedia.org" in url else UA  # Wikimedia требует честный UA
        r = subprocess.run(["curl", "-sSL", "-m", "40", "--max-filesize", "25000000", "-A", ua,
                            "-e", e.get("photo_page") or url, "-o", str(raw), url],
                           capture_output=True, text=True)
        if r.returncode != 0 or not raw.exists():
            print(f"!! {e['id']}: не скачалось ({r.stderr.strip()[:120]})")
            continue
        try:
            im = Image.open(io.BytesIO(raw.read_bytes()))
            im = im.convert("RGB")
        except Exception as ex:  # не картинка (HTML-заглушка и т.п.)
            print(f"!! {e['id']}: не картинка ({ex.__class__.__name__})")
            continue
        if im.width < 400:
            print(f"!! {e['id']}: слишком маленькая ({im.width}x{im.height})")
            continue
        # обрезка под 16:10 по центру, ширина 960
        tw, th = 960, 600
        scale = max(tw / im.width, th / im.height)
        im = im.resize((round(im.width * scale), round(im.height * scale)), Image.LANCZOS)
        left, top = (im.width - tw) // 2, (im.height - th) // 2
        im = im.crop((left, top, left + tw, top + th))
        im.save(out, "WEBP", quality=74, method=6)
        e["photo"] = f"img/{out.name}"
        changed = True
        print(f"ok {e['id']}: {out.stat().st_size // 1024} КБ")
    if changed:
        data_path.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n")


if __name__ == "__main__":
    main(sys.argv[1:])
