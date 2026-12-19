"use strict";

/* Где школа: центр Капотни (без точного адреса). От этой точки — оценка времени в пути. */
const ORIGIN = { lat: 55.6392, lon: 37.7962 };
/* Заказной автобус: обычно минимум 4 ч + 2 ч подачи, ~2 000 ₽/ч за автобус на 20–30 мест → ~12 000 ₽ за поездку. */
const BUS_COST = 12000;

const CATS = {
  nature:     { label: "Природа и животные", emoji: "🌿", color: "#2f9e6a" },
  science:    { label: "Наука и техника",    emoji: "🚀", color: "#3a6fd8" },
  history:    { label: "История и Москва",   emoji: "🏛️", color: "#c0563a" },
  art:        { label: "Искусство",          emoji: "🎨", color: "#8a55c9" },
  craft:      { label: "Ремёсла",            emoji: "✂️", color: "#e07b12" },
  production: { label: "Как это делают",     emoji: "🏭", color: "#13968f" },
  show:       { label: "Театр и сказка",     emoji: "🎭", color: "#d4457f" },
  city:       { label: "Как устроен город",  emoji: "🏙️", color: "#d9472b" },
};
const FMTS = {
  masterclass: "Мастер-класс",
  interactive: "Игры и задания",
  tour:        "Экскурсия",
  show:        "Шоу и спектакль",
};
const PRICE_OPTS = [
  ["any", "Любая"], ["free", "Вход бесплатный"], ["300", "до 300 ₽"], ["700", "до 700 ₽"], ["1200", "до 1200 ₽"],
];
const TRAVEL_OPTS = [["any", "Любая"], ["30", "до 30 мин"], ["45", "до 45 мин"], ["60", "до 1 часа"]];
const DAY_OPTS = [["sat", "Суббота"], ["weekday", "Будни"]];
const FLAG_OPTS = [
  ["freebus", "🚌 Бесплатный автобус"],
  ["home", "🎁 Поделка с собой"],
  ["lesson", "🏫 Есть «Учебный день»"],
];

const state = {
  q: "", sort: "best", kids: 29,
  price: "any", travel: "any",
  cat: new Set(), fmt: new Set(), days: new Set(), flags: new Set(),
};
let ALL = [];

/* Голосование «Сердечки» — шаг 1 (решение владельца 08.12.2026, видно всем с 08.12).
   Без входа: у телефона случайный номер, до 9 сердечек; сервер — server/hearts.py за nginx на /golos/api/. */
const GOLOS_API = "golos/api/";
const golos = { on: true, mine: new Set(), counts: {}, limit: 9 };  // кнопки рисуются сразу, счёт приходит потом
const DEVICE = (() => {
  const make = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  try {
    let d = localStorage.getItem("ekskursii:device");
    if (!d) { d = make(); localStorage.setItem("ekskursii:device", d); }
    return d;
  } catch { return make(); }
})();

/* ---------- helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const rub = (n) => n.toLocaleString("ru-RU").replace(/ /g, " ") + " ₽";
const round10 = (n) => Math.round(n / 10) * 10;
const plural = (n, a, b, c) => {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return a;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return b;
  return c;
};
const norm = (s) => String(s ?? "").toLowerCase().replace(/ё/g, "е");
const sortKey = (t) => t.replace(/^[«"„“\s]+/, "");
const clean = (t) => String(t).trim().replace(/[.\s]+$/, "");
function duration(min) {
  const h = Math.floor(min / 60), m = min % 60;
  return h ? `${h} ч${m ? ` ${m} мин` : ""}` : `${m} мин`;
}
function host(u) { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } }

function travelMinutes(e) {
  if (e.no_location) return null;
  if (e.travel_min) return e.travel_min;
  if (typeof e.lat !== "number" || typeof e.lon !== "number") return null;
  const R = 6371, toR = (d) => d * Math.PI / 180;
  const dLat = toR(e.lat - ORIGIN.lat), dLon = toR(e.lon - ORIGIN.lon);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toR(ORIGIN.lat)) * Math.cos(toR(e.lat)) * Math.sin(dLon / 2) ** 2;
  const km = 2 * R * Math.asin(Math.sqrt(a)) * 1.35;          // по дорогам длиннее, чем по прямой
  return Math.round((8 + km / 32 * 60) / 5) * 5;               // ~32 км/ч в среднем + посадка
}

function cost(e, kids) {
  const p = e.price || {};
  let program = 0, programNote = p.text || "", groups = 1;
  const unknown = p.kind === "unknown";
  if (p.group_rub && p.group_covers) {
    groups = Math.ceil(kids / p.group_covers);
    program = round10(groups * p.group_rub / kids) + (p.child_rub || 0);
  } else if (p.child_rub) {
    program = p.child_rub;
  }
  let bus = 0, busNote;
  if (e.bus_included) { busNote = "входит в программу"; }
  else if (e.free_bus === "yes") { busNote = "бесплатный, если заявку школы одобрит Мосгортранс"; }
  else { bus = round10(BUS_COST / kids); busNote = `заказной: ≈${rub(BUS_COST)} на всех`; }
  return { program, programNote, bus, busNote, unknown, groups, total: program + bus };
}

function score(e, c) {
  let s = e.boost || 0;
  if (e.teacher_pick === "proposed") s += 3;
  else if (e.teacher_pick) s += 1;
  s += c.unknown ? 0 : c.total === 0 ? 3 : c.total <= 300 ? 2 : c.total <= 700 ? 1 : c.total <= 1200 ? -0.5 : -1.5;
  if (e.free_bus === "yes" || e.bus_included) s += 1;
  if ((e.formats || []).some((f) => f === "masterclass" || f === "interactive")) s += 1;
  if (e.take_home) s += 0.7;
  const t = e._travel;
  if (t != null) s += t <= 35 ? 1 : t > 60 ? -1 : 0;
  if (e.saturday) s += 0.5;
  return s;
}

/* ---------- filters ---------- */
function buildChips() {
  const groups = {
    price: PRICE_OPTS,
    cat: Object.entries(CATS).filter(([k]) => ALL.some((e) => e.cat === k)).map(([k, v]) => [k, v.label, v.color]),
    fmt: Object.entries(FMTS).filter(([k]) => ALL.some((e) => (e.formats || []).includes(k))),
    travel: TRAVEL_OPTS,
    days: DAY_OPTS,
    flags: FLAG_OPTS,
  };
  document.querySelectorAll(".chips").forEach((box) => {
    const g = box.dataset.group, single = box.dataset.mode === "single";
    box.innerHTML = groups[g].map(([val, label, color]) =>
      `<button type="button" class="chip" data-val="${esc(val)}" aria-pressed="false">${color ? `<span class="dot" style="background:${color}"></span>` : ""}${esc(label)}</button>`
    ).join("");
    box.addEventListener("click", (ev) => {
      const b = ev.target.closest(".chip"); if (!b) return;
      const v = b.dataset.val;
      if (single) state[g] = v;
      else state[g].has(v) ? state[g].delete(v) : state[g].add(v);
      render();
    });
  });
}

function syncChips() {
  document.querySelectorAll(".chips").forEach((box) => {
    const g = box.dataset.group, single = box.dataset.mode === "single";
    box.querySelectorAll(".chip").forEach((b) => {
      const on = single ? state[g] === b.dataset.val : state[g].has(b.dataset.val);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  });
  const n = filterCount();
  $("#filterCount").textContent = n ? `· ${n}` : "";
  $("#resetFilters").hidden = n === 0;
}

function filterCount() {
  return (state.price !== "any") + (state.travel !== "any") + state.cat.size + state.fmt.size + state.days.size + state.flags.size + (state.q ? 1 : 0);
}

function matches(e, c) {
  if (state.q) {
    const hay = norm([e.title, e.place, e.program, e.tagline, (e.highlights || []).join(" "), e.take_home, e.price?.text, e.cautions, CATS[e.cat]?.label].join(" "));
    if (!norm(state.q).split(/\s+/).every((w) => hay.includes(w))) return false;
  }
  if (state.price !== "any" && c.unknown) return false;
  if (state.price === "free" && c.program > 0) return false;  // бесплатные вход и программа; автобус может быть заказным (решение владельца 19.12.2026)
  if (state.price === "300" && c.total > 300) return false;
  if (state.price === "700" && c.total > 700) return false;
  if (state.price === "1200" && c.total > 1200) return false;
  if (state.travel !== "any" && (e._travel == null || e._travel > +state.travel)) return false;
  if (state.cat.size && !state.cat.has(e.cat)) return false;
  if (state.fmt.size && !(e.formats || []).some((f) => state.fmt.has(f))) return false;
  if (state.days.size && !((state.days.has("sat") && e.saturday === true) || (state.days.has("weekday") && e.weekdays === true))) return false;
  if (state.flags.has("freebus") && !(e.free_bus === "yes" || e.bus_included)) return false;
  if (state.flags.has("home") && !e.take_home) return false;
  if (state.flags.has("lesson") && !e.lesson_day) return false;
  return true;
}

/* ---------- cards ---------- */
function card(e, c) {
  const cat = CATS[e.cat] || { label: "", emoji: "📍", color: "#888" };
  const badges = [];
  if (c.program === 0 && !c.unknown) badges.push(`<span class="badge free">Вход бесплатный</span>`);
  if (e.free_bus === "yes") badges.push(`<span class="badge badge-bus">🚌 Бесплатный автобус по заявке школы</span>`);
  else if (e.bus_included) badges.push(`<span class="badge badge-bus">🚌 Автобус включён</span>`);
  const priceTag = c.unknown ? (c.bus ? `≈ ${rub(c.bus)} + программа` : "цена уточняется") : c.total === 0 ? "0 ₽" : `≈ ${rub(c.total)}`;
  const meta = [];
  if (e._travel) meta.push(`🚌 ~${e._travel} мин в пути`);
  if (e.duration_min) meta.push(`⏱ программа ${duration(e.duration_min)}`);
  if (e.days_label) meta.push(`📅 ${e.days_label}`);
  else if (e.saturday === true && e.weekdays === true) meta.push("📅 сб и будни");
  else if (e.saturday === true) meta.push("📅 суббота");
  else if (e.weekdays === true && e.saturday === false) meta.push("📅 только будни");
  else if (e.weekdays === true) meta.push("📅 будни, сб — уточнить");
  if (e.age) meta.push(`🧒 ${e.age}`);
  const photo = e.photo
    ? `<img src="${esc(e.photo)}" alt="${esc(e.title)}" loading="lazy" decoding="async" onerror="this.remove()">`
    : "";
  const fm = (e.formats || []).map((f) => FMTS[f]).filter(Boolean).join(" · ");
  const sources = (e.sources || []).slice(0, 4).map((u) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(host(u))}</a>`).join(", ");
  const map = e.address ? `<a href="https://yandex.ru/maps/?text=${encodeURIComponent(e.address)}" target="_blank" rel="noopener">на карте</a>` : "";

  return `<article class="card" id="${esc(e.id)}">
    <div class="card-photo" style="background:${cat.color}22">
      <div class="ph" aria-hidden="true">${cat.emoji}</div>
      ${photo}
      <div class="badges">${badges.join("")}</div>
      <div class="price-tag" title="примерно на одного ребёнка: вход, программа и автобус">${priceTag}<small> / реб.</small>${c.program === 0 && c.bus && !c.unknown ? `<small class="price-bus">это автобус</small>` : ""}</div>
    </div>
    <div class="card-body">
      <div class="cat-line" style="color:${cat.color}">${cat.emoji} ${esc(cat.label)}${fm ? ` · <span style="color:var(--muted)">${esc(fm)}</span>` : ""}</div>
      <h3>${esc(e.title)}</h3>
      ${e.place ? `<p class="place">${esc(e.place)}</p>` : ""}
      <div class="meta">${meta.map((m) => `<span>${esc(m)}</span>`).join("")}</div>
      ${e.price_note ? `<p class="price-note">${esc(e.price_note).replace(/(\d) (?=\d{3})/g, "$1&nbsp;")}</p>` : ""}
      ${e.highlights?.length ? `<ul class="hl">${e.highlights.slice(0, 4).map((h) => `<li>${esc(clean(h))}</li>`).join("")}</ul>` : ""}
      ${e.take_home ? `<div class="home">🎁 Домой: ${esc(clean(e.take_home).replace(/^./, (ch) => ch.toLowerCase()))}</div>` : ""}
      ${golos.on ? `<div class="vote" data-vote="${esc(e.id)}">${heartBtn(e.id)}</div>` : ""}
      <details>
        <summary>Подробности и расчёт цены</summary>
        <div class="more">
          <div>
            <h4>Примерно на одного ребёнка (детей: ${state.kids})</h4>
            <table class="cost">
              <tr><td>Вход и программа${c.groups > 1 ? ` — ${c.groups} ${plural(c.groups, "группа", "группы", "групп")}` : ""}</td><td>${c.unknown ? "уточнить" : c.program ? rub(c.program) : "0 ₽"}</td></tr>
              <tr><td>Автобус — ${esc(c.busNote)}</td><td>${c.bus ? "≈ " + rub(c.bus) : "0 ₽"}</td></tr>
              <tr class="total"><td>Итого</td><td>${c.unknown ? (c.bus ? "≈ " + rub(c.bus) + " + программа" : "цена уточняется") : c.total ? "≈ " + rub(c.total) : "0 ₽"}</td></tr>
            </table>
            ${c.programNote ? `<p class="src" style="margin-top:6px">${esc(c.programNote)}</p>` : ""}
          </div>
          ${e.program ? `<div><h4>Программа</h4><p>${esc(e.program)}</p></div>` : ""}
          ${e.days || e.season ? `<div><h4>Когда</h4><p>${esc([e.days, e.season].filter(Boolean).map(clean).join(". ") + ".")}</p></div>` : ""}
          ${e.booking ? `<div><h4>Как записывают класс</h4><p>${esc(e.booking)}</p></div>` : ""}
          ${e.lesson_day ? `<div><h4>Ещё вариант: «Учебный день в музее»</h4><p>Отдельная бесплатная программа для будних дней: учитель проводит в музее уроки по его материалам, автобус — по заявке школы. Подробнее — в блоке «Как это устроено».</p></div>` : ""}
          ${e.cautions ? `<div class="warn"><h4>Учесть</h4><p>${esc(e.cautions)}</p></div>` : ""}
          ${e.address ? `<div><h4>Где</h4><p>${esc(e.address)} · ${map}</p></div>` : ""}
          <p class="src">Источники: ${sources || "—"}${e.photo_credit ? `<br>Фото: ${e.photo_page ? `<a href="${esc(e.photo_page)}" target="_blank" rel="noopener">${esc(e.photo_credit)}</a>` : esc(e.photo_credit)}` : ""}</p>
        </div>
      </details>
    </div>
  </article>`;
}

function render() {
  syncChips();
  $("#kidsVal").textContent = state.kids;
  const rows = ALL.map((e) => {
    const c = cost(e, state.kids);
    return { e, c, s: score(e, c) };
  }).filter(({ e, c }) => matches(e, c));
  const by = {
    best:  (a, b) => b.s - a.s || a.c.total - b.c.total,
    price: (a, b) => (a.c.unknown - b.c.unknown) || a.c.total - b.c.total || b.s - a.s,
    near:  (a, b) => (a.e._travel ?? 999) - (b.e._travel ?? 999),
    name:  (a, b) => sortKey(a.e.title).localeCompare(sortKey(b.e.title), "ru"),
  }[state.sort];
  rows.sort(by);
  if (state.q) {  // совпадение в названии — выше
    const q = norm(state.q);
    rows.sort((a, b) => norm(b.e.title).includes(q) - norm(a.e.title).includes(q));
  }
  $("#cards").innerHTML = rows.map(({ e, c }) => card(e, c)).join("");
  $("#empty").hidden = rows.length > 0;
  const onlyQuery = state.q && filterCount() === 1;
  $("#empty").textContent = onlyQuery ? `По запросу «${state.q}» ничего не нашлось — попробуйте другое слово.` : "Ничего не нашлось — снимите часть фильтров или нажмите «Сбросить фильтры».";
  const found = `${rows.length} ${plural(rows.length, "вариант", "варианта", "вариантов")}`;
  $("#resultCount").textContent = found;
  $("#applyFilters").textContent = rows.length ? `Показать ${found}` : "Ничего не нашлось";
}

/* ---------- голосование ---------- */
/* Итоги (числа на карточках и топ-12) родитель видит после своей первой отметки — чтобы первые голоса
   не подталкивали остальных (решение владельца 08.12.2026). */
function heartBtn(id) {
  const on = golos.mine.has(id), n = golos.counts[id] || 0;
  return `<button class="heart" type="button" data-heart="${esc(id)}" aria-pressed="${on}">${on ? "♥" : "♡"} Хочу</button>` +
    (n && golos.mine.size ? `<span class="heart-n">отметили: ${n}</span>` : "");
}
function renderTop() {
  const titles = Object.fromEntries(ALL.map((e) => [e.id, e.title]));
  const top = Object.entries(golos.counts).filter(([id, n]) => titles[id] && n > 0)
    .sort((a, b) => b[1] - a[1] || sortKey(titles[a[0]]).localeCompare(sortKey(titles[b[0]]), "ru")).slice(0, 12);
  $("#golosTop").hidden = !(golos.mine.size && top.length);
  $("#golosTopList").innerHTML = top.map(([id, n]) =>
    `<li><a href="#${esc(id)}" data-goto="${esc(id)}">${esc(titles[id])}</a><span class="n">♥&nbsp;${n}</span></li>`).join("");
}
function setGolos(s) {
  golos.mine = new Set(s.mine); golos.counts = s.counts; golos.limit = s.limit;
  document.querySelectorAll(".vote").forEach((v) => { v.innerHTML = heartBtn(v.dataset.vote); });
  const n = golos.mine.size;
  $("#golosMine").textContent = `Вы отметили: ${n} из ${golos.limit}` +
    (n >= golos.limit ? ". Чтобы отметить другое место, снимите сердечко с одного из отмеченных."
      : n === 0 ? ". Список лидеров появится после вашей первой отметки." : "");
  renderTop();
}
let toastTimer;
function toast(text) {
  const t = $("#golosToast");
  t.textContent = text; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2500);
}
async function loadGolos() {
  try {
    const r = await fetch(`${GOLOS_API}state?device=${DEVICE}`, { cache: "no-store" });
    if (!r.ok) throw new Error(r.status);
    setGolos(await r.json());
  } catch {  // голосование недоступно — убираем кнопки, каталог работает как обычно
    golos.on = false;
    $("#golos").hidden = true;
    render();
  }
}
async function onHeart(ev) {
  const b = ev.target.closest(".heart");
  if (!b) return;
  const id = b.dataset.heart, on = !golos.mine.has(id), lim = golos.limit;
  if (on && golos.mine.size >= lim) return toast(`Уже ${lim} из ${lim}. Снимите сердечко с другого места.`);
  b.disabled = true;
  try {
    const r = await fetch(`${GOLOS_API}heart`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ device: DEVICE, place: id, on }),
    });
    if (r.status === 429) throw new Error("часто");
    const s = await r.json();
    if (!s.mine) throw new Error(r.status);
    const before = b.getBoundingClientRect().top;
    setGolos(s);
    // список лидеров растёт над карточкой — держим нажатую кнопку на том же месте экрана (не везде браузер делает это сам)
    const nb = $(`.vote[data-vote="${id}"] .heart`);
    const shift = nb ? nb.getBoundingClientRect().top - before : 0;
    if (shift) scrollBy({ top: shift, behavior: "instant" });
    toast(r.status === 409 ? `Уже ${lim} из ${lim}. Снимите сердечко с другого места.`
      : on ? `♥ Отмечено: ${golos.mine.size} из ${lim}` : `Сердечко снято: ${golos.mine.size} из ${lim}`);
  } catch (err) {
    b.disabled = false;
    toast(err.message === "часто" ? "Слишком много нажатий подряд. Подождите пару минут." : "Не получилось сохранить. Проверьте интернет и нажмите ещё раз.");
    return;
  }
  $(`.vote[data-vote="${id}"] .heart`)?.focus({ preventScroll: true });
}

/* ---------- calendar ---------- */
function renderCalendar() {
  const off = [  // каникулы — по графику школы, прислала учитель 08.12.2026 (в марте каникул нет)
    ["2026-12-31", "2027-01-10", "каникулы"],
    ["2027-02-21", "2027-02-28", "каникулы"],
    ["2027-04-03", "2027-04-11", "каникулы"],
    ["2027-02-23", "2027-02-23", "праздник"],
    ["2027-03-08", "2027-03-08", "праздник"],
    ["2027-05-01", "2027-05-01", "праздник"],
    ["2027-05-09", "2027-05-09", "праздник"],
  ];
  const months = ["Январь", "Февраль", "Март", "Апрель", "Май"];
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  let html = "";
  months.forEach((name, m) => {
    let days = "", ok = 0;
    for (let d = new Date(2027, m, 1); d.getMonth() === m; d.setDate(d.getDate() + 1)) {
      if (d.getDay() !== 6) continue;
      const k = iso(d), o = off.find(([a, b]) => k >= a && k <= b);
      if (!o) ok++;
      days += `<span class="cal-day${o ? " off" : ""}"${o ? ` title="${o[2]}"` : ""}>${d.getDate()}${o ? `<small>${o[2]}</small>` : ""}</span>`;
    }
    html += `<div class="cal-month"><h3>${name}</h3><div class="cal-days">${days}</div><div class="cal-count">вне каникул: ${ok}</div></div>`;
  });
  $("#calendar").innerHTML = html;
}

/* ---------- how it works ---------- */
const HOW = [
  ["👪", "Кто что делает", `
    <ul>
      <li>Родители смотрят варианты и отмечают, куда хотели бы поехать.</li>
      <li>Учитель выбирает поездки и согласует их со школой. Свободные дни бесплатного автобуса учитель узнаёт у ответственного в школе, потом класс бронирует поездку. Январь уже занят — бронируем февраль и март. Телефоны в карточках нужны для записи.</li>
      <li>Едем лучше в выходные. В будни договориться на учебное время очень трудно — скорее всего, только после уроков.</li>
      <li>С классом (29 детей) едут учитель и двое родителей.</li>
      <li>Можно ехать вместе с другими классами — так подходят и места для больших групп.</li>
      <li>Цена в карточке — примерная, на одного ребёнка при выбранном числе детей. Окончательную сумму называют площадка и перевозчик при записи.</li>
      <li>Возраст в карточке — как его указывает площадка. Если там «7+», а кому-то в классе ещё 6, это уточняют при записи.</li>
      <li>Если ребёнку что-то может не подойти — еда на мастер-классе, воск, живые животные, — посмотрите описание программы и скажите учителю.</li>
    </ul>`],
  ["🚌", "Бесплатный автобус: «Музеи — детям»", `
    <p>Мосгортранс бесплатно возит группы школьников от дверей школы до городского музея и обратно — для детей и сопровождающих. Автобусы до 50 мест, с ремнями безопасности.</p>
    <ul>
      <li>Заявку подаёт школа. Учитель узнаёт у ответственного свободные дни, потом класс бронирует поездку. Январь уже занят — бронируем февраль и март.</li>
      <li>Работает только для музеев из списка проекта — в карточках они отмечены «🚌 Бесплатный автобус по заявке школы».</li>
      <li>Зоопарк, планетарий, Москвариум и Политех в список не входят. Для мест не из списка в цене карточки заложен заказной автобус.</li>
    </ul>
    <p><a href="https://www.mos.ru/city/projects/museums/children/" target="_blank" rel="noopener">Проект на mos.ru</a> · <a href="https://www.mos.ru/mayor/themes/2299/4926050/" target="_blank" rel="noopener">порядок бесплатных перевозок</a> · <a href="https://www.mos.ru/upload/shared/projects/museums/%D0%9F%D0%B5%D1%80%D0%B5%D1%87%D0%B5%D0%BD%D1%8C_%D0%BC%D1%83%D0%B7%D0%B5%D0%B5%D0%B2_2026_%D0%9C%D0%94_%D0%B0%D0%BA%D1%83%D1%82%D0%B0%D0%BB%D0%B8%D0%B7%D0%B0%D1%86%D0%B8%D1%8F_%D0%BD%D0%B0_1%20%D1%81%D0%B5%D0%BD%D1%82%D1%8F%D0%B1%D1%80%D1%8F_2026%D0%B3.pdf" target="_blank" rel="noopener">список музеев на 1.09.2026 (PDF)</a></p>`],
  ["🎟️", "Вход по «Москвёнку» и кто из взрослых проходит бесплатно", `
    <p>Московские школьники проходят в музеи проекта бесплатно: карту «Москвёнок» прикладывают у кассы. Если карты нет — подойдёт справка из школы.</p>
    <ul>
      <li>С классом едут учитель и двое родителей. Сопровождающие организованной группы обычно тоже проходят бесплатно — сколько именно, скажет музей.</li>
      <li>Бесплатный — именно вход. Экскурсия или мастер-класс в музее может стоить отдельно — это учтено в цене карточек.</li>
    </ul>`],
  ["🏫", "«Учебный день в музее» — бесплатно, в будни", `
    <p>Отдельный городской проект для школ: класс (до 30 человек) проводит в музее учебный день — 3–5 уроков по 45 минут. Уроки ведут сами учителя по готовым материалам музея, экскурсоводов нет. Автобус — по заявке школы, вход по картам.</p>
    <ul>
      <li>Среди площадок — Московский зоопарк, Дарвиновский музей, Царицыно, Коломенское, Измайлово, Музей космонавтики, ВДНХ, «Дедушкин чердак».</li>
      <li>Записывает школа на портале <a href="https://museumday.mgpu.ru/site/museums" target="_blank" rel="noopener">museumday.mgpu.ru</a>.</li>
      <li>Это учебное время, а на него, по опыту учителя, договориться очень трудно.</li>
    </ul>
    <p><a href="https://www.mos.ru/city/projects/museums/lesson/" target="_blank" rel="noopener">Проект на mos.ru</a></p>`],
  ["🎖️", "«Дороги Победы» — бесплатно, с автобусом и гидом", `
    <p>Программа для московских школьников 1–11 классов: бесплатный маршрут по музеям и мемориалам, автобус и экскурсовод включены.</p>
    <ul>
      <li>Группа 40–50 человек (до 46 детей и до 4 взрослых) — например, вместе с параллельным классом.</li>
      <li>Каждый ребёнок может поехать только один раз за учебный год. Тема — военная история.</li>
      <li>Запись — 15 и 20 числа каждого месяца. Январь у класса уже занят; когда запись на февраль и март — лучше сверить у организатора.</li>
    </ul>
    <p><a href="https://anoarvt.ru/tours/besplatnye-ekskursii-po-moskve/" target="_blank" rel="noopener">Условия и запись</a></p>`],
  ["💸", "Заказной автобус", `
    <ul>
      <li>С заказным автобусом меньше хлопот: не нужно ждать свободного дня бесплатного, и можно ехать в любое место. Но это не обязательно — решают родители.</li>
      <li>Перевозчики берут от 1 100 до 4 000 ₽ в час и обычно минимум 6 часов (4 часа поездки и 2 часа подачи автобуса). Выходит 9–18 тыс. ₽ за автобус. В карточках для сравнения заложено ≈12 000 ₽.</li>
      <li>Бронировать лучше за 3–4 недели. Уведомление в ГИБДД подаёт перевозчик.</li>
      <li>С 1 сентября 2026 года перевозку детских групп регулирует постановление правительства № 680. Для детей младше 7 лет время в пути по графику не должно быть больше 4 часов — это не то же самое, что минимальный заказ автобуса.</li>
      <li>Автобус на 45–50 мест можно разделить с параллельным классом — на ребёнка выйдет дешевле.</li>
    </ul>
    <p><a href="https://pomoskve.ru/kak-organizovat-shkolnuyu-ekskursiyu-v-moskve-gaid-dlya-roditelya/" target="_blank" rel="noopener">Гид для родителей</a> · <a href="https://www.klavto.ru/arenda/school-bus/" target="_blank" rel="noopener">пример цен перевозчика</a></p>`],
  ["❓", "Что ещё уточнить со школой", `
    <ul>
      <li>Какие дни в феврале и марте свободны у бесплатного автобуса, и бывают ли среди них субботы?</li>
      <li>Есть ли в школе правило, что выезжать можно только на определённом автобусе или перевозчике?</li>
      <li>Какой класс поедет вместе с нами, если выберем место для большой группы («Дороги Победы», общий автобус)?</li>
    </ul>`],
];
function renderHow() {
  $("#howList").innerHTML = HOW.map(([ico, t, body], i) =>
    `<details class="how-item"${i === 0 ? " open" : ""}><summary><span class="ico">${ico}</span>${t}</summary><div class="how-body">${body}</div></details>`).join("");
}

/* После перезагрузки — туда же, где был человек. Браузер восстанавливает место раньше, чем появляются карточки,
   и промахивается (08.12: с 2500 px попадал на 1778). Поэтому сами: только при перезагрузке и «назад». */
if ("scrollRestoration" in history) history.scrollRestoration = "manual";
addEventListener("pagehide", () => { try { sessionStorage.setItem("ekskursii:y", String(Math.round(scrollY))); } catch {} });
async function restoreScroll() {
  const nav = performance.getEntriesByType?.("navigation")?.[0];
  if (!nav || !["reload", "back_forward"].includes(nav.type)) return;
  let y = null;
  try { y = sessionStorage.getItem("ekskursii:y"); } catch {}
  if (y === null) return;
  await document.fonts?.ready;  // шрифт меняет переносы строк, а значит и высоту карточек
  scrollTo({ top: +y, behavior: "instant" });  // без плавной прокрутки: иначе видно, как страницу везёт вниз
}

/* ---------- init ---------- */
async function init() {
  renderCalendar();
  renderHow();
  const res = await fetch("data/excursions.json", { cache: "no-cache" });
  ALL = await res.json();
  ALL.forEach((e) => { e._travel = travelMinutes(e); });
  buildChips();
  let t;
  $("#q").addEventListener("input", (ev) => { clearTimeout(t); t = setTimeout(() => { state.q = ev.target.value.trim(); render(); }, 150); });
  $("#sort").addEventListener("change", (ev) => { state.sort = ev.target.value; render(); });
  $("#kids").addEventListener("input", (ev) => { state.kids = +ev.target.value; render(); });
  $("#filterToggle").addEventListener("click", () => {
    const f = $("#filters"), open = !f.classList.contains("open");
    f.classList.toggle("open", open);
    $("#filterToggle").setAttribute("aria-expanded", open);
  });
  $("#applyFilters").addEventListener("click", () => {
    $("#filters").classList.remove("open");
    $("#filterToggle").setAttribute("aria-expanded", "false");
    $("#resultCount").scrollIntoView({ block: "start" });
  });
  const toF = $("#toFilters"), cat = $("#catalog"), tb = $(".toolbar");
  const onScroll = () => {
    const r = cat.getBoundingClientRect(), t = tb.getBoundingClientRect();
    toF.hidden = !(t.bottom < 0 && r.bottom > innerHeight);
  };
  addEventListener("scroll", onScroll, { passive: true });
  toF.addEventListener("click", (ev) => { ev.preventDefault(); tb.scrollIntoView({ block: "start" }); });
  $("#resetFilters").addEventListener("click", resetFilters);
  $("#golosTopList").addEventListener("click", (ev) => {
    const a = ev.target.closest("[data-goto]");
    if (!a) return;
    ev.preventDefault();
    if (!document.getElementById(a.dataset.goto)) resetFilters();  // карточку скрыл фильтр
    document.getElementById(a.dataset.goto)?.scrollIntoView({ block: "start" });
  });
  render();
  $("#cards").addEventListener("click", onHeart);
  await loadGolos();
  restoreScroll();  // после итогов: они меняют высоту блока над карточками
}
function resetFilters() {
  Object.assign(state, { q: "", price: "any", travel: "any" });
  ["cat", "fmt", "days", "flags"].forEach((k) => state[k].clear());
  $("#q").value = "";
  render();
}
init().catch((err) => {
  console.error(err);
  $("#cards").innerHTML = `<p class="empty">Не удалось загрузить список. Обновите страницу.</p>`;
});
