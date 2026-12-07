"""Проверка data/excursions.json: обязательные поля, допустимые значения, источники у цен, файлы фото.

Запуск из корня проекта: python3 -I tools/check_data.py   (код выхода 1 — есть ошибки)
"""
import json, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CATS = {"nature", "science", "history", "art", "craft", "production", "show", "city"}
FMTS = {"masterclass", "interactive", "tour", "show"}
REQ = ["id", "title", "cat", "formats", "price", "free_bus", "highlights", "sources"]


def main():
    data = json.loads((ROOT / "data" / "excursions.json").read_text())
    errs, warns, ids = [], [], set()
    for e in data:
        i = e.get("id", "?")
        for k in REQ:
            if e.get(k) in (None, "", []):
                errs.append(f"{i}: нет поля {k}")
        if i in ids:
            errs.append(f"{i}: повтор id")
        ids.add(i)
        if e.get("cat") not in CATS:
            errs.append(f"{i}: неизвестная тема {e.get('cat')}")
        bad = set(e.get("formats", [])) - FMTS
        if bad:
            errs.append(f"{i}: неизвестный формат {bad}")
        if e.get("free_bus") not in ("yes", "no", "unknown"):
            errs.append(f"{i}: free_bus = {e.get('free_bus')}")
        p = e.get("price") or {}
        if p.get("kind") not in ("free", "per_child", "per_group", "ticket_plus_program", "unknown"):
            errs.append(f"{i}: вид цены {p.get('kind')}")
        if p.get("kind") != "unknown" and not p.get("group_rub") and p.get("child_rub") is None:
            errs.append(f"{i}: нет суммы в цене")
        if p.get("group_rub") and not p.get("group_covers"):
            errs.append(f"{i}: цена за группу без размера группы")
        if not any(str(s).startswith("http") for s in e.get("sources", [])):
            errs.append(f"{i}: нет ссылки-источника")
        if not e.get("no_location") and not (55.3 < (e.get("lat") or 0) < 56.2 and 36.8 < (e.get("lon") or 0) < 38.3):
            errs.append(f"{i}: координаты вне Москвы {e.get('lat')},{e.get('lon')}")
        ph = e.get("photo")
        if not ph:
            warns.append(f"{i}: нет фото")
        elif not (ROOT / ph).exists():
            errs.append(f"{i}: файла фото нет: {ph}")
        if ph and not e.get("photo_credit"):
            errs.append(f"{i}: фото без подписи источника")
        if len(e.get("highlights", [])) < 2:
            warns.append(f"{i}: мало тезисов")
    print(f"мест: {len(data)}; ошибок: {len(errs)}; предупреждений: {len(warns)}")
    for m in errs:
        print("ОШИБКА", m)
    for m in warns:
        print("внимание", m)
    sys.exit(1 if errs else 0)


if __name__ == "__main__":
    main()
