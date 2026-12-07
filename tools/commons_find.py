"""Найти фото на Wikimedia Commons: python3 -I tools/commons_find.py "запрос" [сколько]

Печатает кандидатов: название файла, размер, лицензию, автора, ссылку на уменьшенную копию (thumb 1280px).
"""
import json, re, subprocess, sys, time, urllib.parse

UA = "ekskursii-static-site/1.0 (photo credits lookup)"
API = "https://commons.wikimedia.org/w/api.php"


def api(params):
    url = API + "?" + urllib.parse.urlencode({**params, "format": "json", "formatversion": "2"})
    for wait in (0, 5, 15, 40):  # Commons ограничивает частоту — ждём и повторяем
        time.sleep(wait)
        out = subprocess.run(["curl", "-sS", "-m", "30", "-A", UA, url], capture_output=True, text=True).stdout
        if out.strip().startswith("{"):
            return json.loads(out)
    raise SystemExit("Commons не отвечает")


def clean(html):
    return re.sub(r"<[^>]+>", "", html or "").strip()


def main():
    if sys.argv[1] == "--file":  # точные файлы: --file "File:A.jpg" "File:B.jpg"
        j = api({"action": "query", "titles": "|".join(sys.argv[2:]), "prop": "imageinfo",
                 "iiprop": "url|size|extmetadata", "iiurlwidth": 1280})
    else:
        q, n = sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 6
        j = api({"action": "query", "generator": "search", "gsrsearch": f"filetype:bitmap {q}", "gsrnamespace": 6,
                 "gsrlimit": n, "prop": "imageinfo", "iiprop": "url|size|extmetadata", "iiurlwidth": 1280})
    pages = sorted(j.get("query", {}).get("pages", []), key=lambda p: p.get("index", 0))
    for p in pages:
        ii = (p.get("imageinfo") or [{}])[0]
        md = ii.get("extmetadata", {})
        print(json.dumps({
            "title": p["title"], "size": f'{ii.get("width")}x{ii.get("height")}',
            "license": clean(md.get("LicenseShortName", {}).get("value")),
            "artist": clean(md.get("Artist", {}).get("value"))[:80],
            "thumb": ii.get("thumburl"), "page": ii.get("descriptionurl"),
        }, ensure_ascii=False))


if __name__ == "__main__":
    main()
