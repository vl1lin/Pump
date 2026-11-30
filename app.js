/* ============================================================
   Центробежный насос — расчётник
   Ядро: Rust → WebAssembly (pkg/pump_core.wasm)
   Фронт: ввод, таблицы результатов, SVG планы скоростей
   ============================================================ */
"use strict";

/* ---------- Спецификация входных параметров ---------- */
const INPUTS = [
  { id: "d1",  sym: "D<sub>1</sub>",      name: "Входной диаметр решетки лопастей",  unit: "мм",     def: 88 },
  { id: "d2",  sym: "D<sub>2</sub>",      name: "Выходной диаметр решетки лопастей", unit: "мм",     def: 190 },
  { id: "b1",  sym: "b<sub>1</sub>",      name: "Ширина канала на входе",            unit: "мм",     def: 21 },
  { id: "b2",  sym: "b<sub>2</sub>",      name: "Ширина канала на выходе",           unit: "мм",     def: 10 },
  { id: "z",   sym: "z",                  name: "Число лопастей",                    unit: "шт",     def: 6 },
  { id: "s1",  sym: "s<sub>1</sub>",      name: "Ширина лопасти у входа",            unit: "мм",     def: 6.5 },
  { id: "s2",  sym: "s<sub>2</sub>",      name: "Ширина лопасти у выхода",           unit: "мм",     def: 3 },
  { id: "bl1", sym: "β<sub>л1</sub>",     name: "Входной угол наклона лопасти",      unit: "°",      def: 22 },
  { id: "bl2", sym: "β<sub>л2</sub>",     name: "Выходной угол наклона лопасти",     unit: "°",      def: 32 },
  { id: "i",   sym: "i",                  name: "Угол атаки",                        unit: "°",      def: 2.5 },
  { id: "a1",  sym: "α<sub>1</sub>",      name: "Угол натекания (абс.)",             unit: "°",      def: 90 },
  { id: "n",   sym: "n",                  name: "Частота вращения",                  unit: "об/мин", def: 3000 },
  { id: "rho", sym: "ρ",                  name: "Плотность жидкости",                unit: "кг/м³",  def: 1000 },
];

/* ---------- Спецификация результатов ---------- */
const SECTIONS = [
  { title: "План скоростей на входе", rows: [
    ["u1",        "u<sub>1</sub>",  "Окружная скорость",                    "м/с"],
    ["beta1_deg", "β<sub>1</sub>",  "Угол потока в относительном движении", "°"],
    ["c1m",       "c<sub>1m</sub>", "Меридиональная составляющая",          "м/с"],
    ["c1",        "c<sub>1</sub>",  "Абсолютная скорость",                  "м/с"],
    ["w1",        "w<sub>1</sub>",  "Относительная скорость",               "м/с"],
  ]},
  { title: "Подача колеса (оптимальный режим)", rows: [
    ["delta1", "δ<sub>1</sub>",     "Ширина участка входа, закрытого лопастью", "м"],
    ["f1",     "F<sub>1</sub>",     "Площадь проходного сечения на входе",      "м²"],
    ["qk",     "Q<sub>к</sub>",     "Подача колеса",                            "м³/с"],
    ["qk_h",   "Q<sub>к</sub>",     "Подача колеса",                            "м³/ч"],
  ]},
  { title: "План скоростей на выходе", rows: [
    ["u2",         "u<sub>2</sub>",  "Окружная скорость",                       "м/с"],
    ["delta2",     "δ<sub>2</sub>",  "Ширина участка выхода, закрытого лопастью","м"],
    ["f2",         "F<sub>2</sub>",  "Площадь проходного сечения на выходе",    "м²"],
    ["c2m",        "c<sub>2m</sub>", "Меридиональная составляющая",             "м/с"],
    ["dw",         "Δw",             "Смещение от вихря (Стодола—Майзель)",     "м/с"],
    ["c2u",        "c<sub>2u</sub>", "Окружная составляющая",                   "м/с"],
    ["beta2_deg",  "β<sub>2</sub>",  "Угол выхода потока (относительный)",      "°"],
    ["alpha2_deg", "α<sub>2</sub>",  "Угол выхода потока (абсолютный)",         "°"],
    ["w2",         "w<sub>2</sub>",  "Относительная скорость",                  "м/с"],
    ["c2",         "c<sub>2</sub>",  "Абсолютная скорость",                     "м/с"],
    ["w2p",        "w′<sub>2</sub>", "Относительная скорость вдоль лопасти",    "м/с"],
  ]},
  { title: "Теоретические показатели (уравнение Эйлера)", rows: [
    ["lpt", "l<sub>пт</sub>", "Удельная полезная работа лопастей",     "Дж/кг"],
    ["ht",  "H<sub>т</sub>",  "Теоретический напор",                   "м"],
    ["nt",  "N<sub>т</sub>",  "Теоретическая мощность",                "Вт"],
    ["mlt", "M<sub>лт</sub>", "Момент взаимодействия потока с лопастями","Н·м"],
  ]},
];

const WARN_TEXT = {
  1:  "β₁ = βл₁ − i ≤ 0 — поток на входе не осевой, проверьте углы",
  2:  "F₁ ≤ 0 — лопасти полностью перекрывают входное сечение",
  4:  "F₂ ≤ 0 — лопасти полностью перекрывают выходное сечение",
  8:  "c₂ᵤ ≤ 0 — колесо не создаёт напор при таких параметрах",
  16: "u₂ − c₂ᵤ ≤ 0 — направление w₂ опрокинуто, режим нефизичен",
  32: "Некорректные исходные данные — проверьте значения",
};

/* ---------- Форматирование чисел (4 значащие цифры, запятая) ---------- */
function fmt(v) {
  if (!Number.isFinite(v)) return "—";
  const av = Math.abs(v);
  if (av !== 0 && av < 0.01) {
    const exp = Math.floor(Math.log10(av));
    const mant = v / Math.pow(10, exp);
    const m = mant.toFixed(3).replace(".", ",");
    const e = String(exp).replace("-", "−");
    return `${m}·10<sup>${e}</sup>`;
  }
  let s = Number(v.toPrecision(4)).toString();
  if (s.includes("e")) {
    s = v.toFixed(av >= 1000 ? 0 : 3);
  }
  const [ip, fp] = s.split(".");
  const ipGrouped = ip.replace(/\B(?=(\d{3})+(?!\d))/g, "\u2009");
  return fp ? `${ipGrouped},${fp}` : ipGrouped;
}

function parseNum(str) {
  const v = parseFloat(String(str).trim().replace(",", "."));
  return Number.isFinite(v) ? v : NaN;
}

/* ---------- Состояние ---------- */
let wasm = null;              // exports wasm-модуля
const fieldEls = {};          // id -> input element
const valueEls = {};          // getter key -> td element

/* ---------- Построение формы ---------- */
function buildForm() {
  const grid = document.getElementById("inputs-grid");
  for (const spec of INPUTS) {
    const wrap = document.createElement("div");
    wrap.className = "field";
    const label = document.createElement("label");
    label.setAttribute("for", `in-${spec.id}`);
    label.innerHTML = `<span class="sym">${spec.sym}</span> ${spec.name} <span class="unit">${spec.unit}</span>`;
    const input = document.createElement("input");
    input.type = "text";
    input.inputMode = "decimal";
    input.id = `in-${spec.id}`;
    input.dataset.param = spec.id;
    input.value = String(spec.def).replace(".", ",");
    wrap.append(label, input);
    grid.append(wrap);
    fieldEls[spec.id] = input;
  }
}

/* ---------- Построение таблиц результатов ---------- */
function buildTables() {
  const host = document.getElementById("results-tables");
  for (const sec of SECTIONS) {
    const box = document.createElement("div");
    box.className = "result-section";
    const h = document.createElement("h3");
    h.textContent = sec.title;
    const table = document.createElement("table");
    table.className = "results";
    const tbody = document.createElement("tbody");
    for (const [key, sym, name, unit] of sec.rows) {
      const tr = document.createElement("tr");
      const tdSym = document.createElement("td");
      tdSym.className = "r-sym";
      tdSym.innerHTML = sym;
      const tdName = document.createElement("td");
      tdName.className = "r-name";
      tdName.textContent = name;
      const tdVal = document.createElement("td");
      tdVal.className = "r-val";
      tdVal.textContent = "—";
      const tdUnit = document.createElement("td");
      tdUnit.className = "r-unit";
      tdUnit.textContent = unit;
      tr.append(tdSym, tdName, tdVal, tdUnit);
      tbody.append(tr);
      valueEls[key] = tdVal;
    }
    table.append(tbody);
    box.append(h, table);
    host.append(box);
  }
}

/* ---------- Чтение ввода ---------- */
function readInputs() {
  const vals = {};
  let ok = true;
  for (const spec of INPUTS) {
    const el = fieldEls[spec.id];
    const v = parseNum(el.value);
    el.classList.toggle("invalid", !Number.isFinite(v));
    if (!Number.isFinite(v)) ok = false;
    vals[spec.id] = v;
  }
  return ok ? vals : null;
}

/* ---------- URL-хэш ---------- */
let hashTimer = null;
function syncHash(vals) {
  clearTimeout(hashTimer);
  hashTimer = setTimeout(() => {
    const q = INPUTS.map(s => `${s.id}=${vals[s.id]}`).join("&");
    history.replaceState(null, "", "#" + q);
  }, 300);
}

function loadFromHash() {
  if (!location.hash) return false;
  const params = new URLSearchParams(location.hash.slice(1));
  let any = false;
  for (const spec of INPUTS) {
    const raw = params.get(spec.id);
    if (raw !== null) {
      const v = parseNum(raw);
      if (Number.isFinite(v)) {
        fieldEls[spec.id].value = String(raw).replace(".", ",");
        any = true;
      }
    }
  }
  return any;
}

/* ============================================================
   SVG-чертёж. Математические координаты (x вправо, y вверх)
   проецируются в SVG с ОДИНАКОВЫМ масштабом по осям.
   ============================================================ */
const NS = "http://www.w3.org/2000/svg";
const VW = 640, VH = 420; // вьюпорт, px

function el(tag, attrs) {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  return e;
}

function makeDrawer(svg) {
  svg.replaceChildren();
  const bboxPts = [];
  const stage = el("g", {});
  svg.append(stage);

  const drawer = {
    P: [], // все значимые точки для bbox
    addBBox(p) { bboxPts.push(p); },
    raw(node) { stage.append(node); },

    line(p1, p2, style) {
      this.raw(el("line", {
        x1: p1.x, y1: -p1.y, x2: p2.x, y2: -p2.y,
        class: style, "vector-effect": "non-scaling-stroke",
      }));
    },

    polyline(pts, style) {
      this.raw(el("polyline", {
        points: pts.map(p => `${p.x},${-p.y}`).join(" "),
        class: style, "vector-effect": "non-scaling-stroke",
      }));
    },

    vector(p1, p2, cls) {
      const id = `arrow${cls.slice(1)}`;
      this.raw(el("line", {
        x1: p1.x, y1: -p1.y, x2: p2.x, y2: -p2.y,
        class: `svg-vec ${cls}`, "marker-end": `url(#${id})`,
        "vector-effect": "non-scaling-stroke",
      }));
    },

    // дуга угла, от a0 до a1 (рад, математические), выборка точками
    arc(center, r, a0, a1, cls) {
      const pts = [];
      const steps = Math.max(8, Math.ceil(Math.abs(a1 - a0) / 0.06));
      for (let k = 0; k <= steps; k++) {
        const a = a0 + (a1 - a0) * (k / steps);
        const p = { x: center.x + r * Math.cos(a), y: center.y + r * Math.sin(a) };
        pts.push(p); this.addBBox(p);
      }
      this.polyline(pts, `svg-arc ${cls}`);
    },

    // подпись; parts = [{t:"u"}, {t:"1", sub:true}]
    label(x, y, parts, anchor = "middle", cls = "svg-label") {
      const text = el("text", { x, y: -y, class: cls, "text-anchor": anchor });
      for (const part of parts) {
        const ts = el("tspan", part.sub
          ? { "baseline-shift": "sub", "font-size": "0.72em" } : {});
        ts.textContent = part.t;
        text.append(ts);
      }
      this.raw(text);
      this.addBBox({ x, y });
    },
  };

  drawer.finish = function () {
    // общий масштаб по обеим осям
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of bboxPts) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    }
    const w = Math.max(maxX - minX, 1e-9);
    const h = Math.max(maxY - minY, 1e-9);
    const padX = 56, padY = 40; // px под подписи по краям
    const k = Math.min((VW - 2 * padX) / w, (VH - 2 * padY) / h);
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    stage.setAttribute("transform",
      `translate(${VW / 2}, ${VH / 2}) scale(${k}) translate(${-cx}, ${cy})`);
    // непропорционально толщине: вернуть размер шрифта к px
    for (const t of stage.querySelectorAll("text")) {
      t.setAttribute("transform",
        `translate(${t.getAttribute("x")}, ${t.getAttribute("y")}) scale(${1 / k})`);
      t.setAttribute("x", 0); t.setAttribute("y", 0);
    }
  };
  return drawer;
}

function ensureMarkers(svg) {
  let defs = svg.querySelector("defs");
  if (defs) return;
  defs = el("defs", {});
  const colors = { "-u": "#16181D", "-c": "#1F4E9C", "-w": "#0E7A5F" };
  for (const [suffix, color] of Object.entries(colors)) {
    const m = el("marker", {
      id: `arrow${suffix}`, viewBox: "0 0 10 10",
      refX: 8, refY: 5, markerWidth: 7, markerHeight: 7,
      orient: "auto-start-reverse",
    });
    m.append(el("path", { d: "M 0 0 L 10 5 L 0 10 z", fill: color }));
    defs.append(m);
  }
  svg.prepend(defs);
}

/* ---------- Треугольник на входе ---------- */
function drawInlet(svg, R, inp) {
  const d = makeDrawer(svg);
  ensureMarkers(svg);
  const O = { x: 0, y: 0 };
  const A = { x: R.u1, y: 0 };
  const C = { x: 0, y: R.c1m };
  const hyp = Math.hypot(R.u1, R.c1m) || 1;
  const bl1 = inp.bl1 * Math.PI / 180;
  const b1 = R.beta1_deg * Math.PI / 180;

  // оси
  d.line({ x: -0.10 * R.u1, y: 0 }, { x: 1.10 * R.u1, y: 0 }, "svg-axis");
  d.line({ x: 0, y: -0.14 * R.c1m }, { x: 0, y: 1.22 * R.c1m }, "svg-axis");
  d.label(1.10 * R.u1, -0.05 * hyp, [{ t: "u" }], "start", "svg-label-dim");
  d.label(-0.04 * hyp, 1.22 * R.c1m, [{ t: "m" }], "end", "svg-label-dim");

  // пунктирное направление лопасти из точки A
  const bladeEnd = {
    x: A.x - 1.08 * hyp * Math.cos(bl1),
    y: A.y + 1.08 * hyp * Math.sin(bl1),
  };
  d.line(A, bladeEnd, "svg-helper");
  d.addBBox(bladeEnd);

  // векторы
  d.vector(O, A, "c-u");
  d.vector(O, C, "c-c");
  d.vector(A, C, "c-w");

  // дуги углов в точке A (от направления −x)
  const r1 = 0.22 * hyp, r2 = 0.15 * hyp, r3 = 0.44 * hyp;
  d.arc(A, r1, Math.PI - bl1, Math.PI, "c-u");
  d.arc(A, r2, Math.PI - b1, Math.PI, "c-w");
  d.arc(A, r3, Math.PI - bl1, Math.PI - b1, "c-c");

  // подписи векторов
  d.label(R.u1 / 2, -0.055 * hyp, [{ t: "u" }, { t: "1", sub: true }]);
  d.label(-0.045 * hyp, R.c1m / 2, [{ t: "c" }, { t: "1", sub: true }], "end");
  d.label(A.x / 2 + 0.075 * hyp, R.c1m / 2 + 0.055 * hyp, [{ t: "w" }, { t: "1", sub: true }]);
  d.label(-0.035 * hyp, -0.06 * hyp, [{ t: "O" }], "end", "svg-label-dim");

  // подписи углов: β1 — под дугой у основания; βл1 — над лучом лопасти;
  // i — дальше по клину между w1 и лучом, где он шире
  d.label(A.x + (r2 + 0.075 * hyp) * Math.cos(Math.PI - b1 / 2),
          A.y + (r2 + 0.075 * hyp) * Math.sin(Math.PI - b1 / 2),
          [{ t: "β" }, { t: "1", sub: true }], "middle", "svg-label-dim");
  const rbl = 0.30 * hyp;
  d.label(A.x - rbl * Math.cos(bl1) - 0.022 * hyp * Math.sin(bl1),
          A.y + rbl * Math.sin(bl1) + 0.022 * hyp * Math.cos(bl1),
          [{ t: "β" }, { t: "л1", sub: true }], "middle", "svg-label-dim");
  const ri = 0.52 * hyp, amid = (bl1 + b1) / 2;
  d.label(A.x - ri * Math.cos(amid), A.y + ri * Math.sin(amid),
          [{ t: "i" }], "middle", "svg-label-dim");

  [O, A, C].forEach(p => d.addBBox(p));
  d.finish();
}

/* ---------- Треугольник на выходе ---------- */
function drawOutlet(svg, R, inp) {
  const d = makeDrawer(svg);
  ensureMarkers(svg);
  const O = { x: 0, y: 0 };
  const B = { x: R.u2, y: 0 };
  const E = { x: R.c2u, y: R.c2m };
  const bl2 = inp.bl2 * Math.PI / 180;
  const D = { x: R.u2 - R.c2m / Math.tan(bl2), y: R.c2m }; // конец w2′
  const P = { x: R.c2u, y: 0 };
  const L0 = Math.max(R.u2, Math.hypot(R.c2u, R.c2m)) || 1;

  // оси
  d.line({ x: -0.06 * L0, y: 0 }, { x: 1.08 * R.u2, y: 0 }, "svg-axis");
  d.line({ x: 0, y: -0.16 * L0 }, { x: 0, y: 1.30 * R.c2m + 0.08 * L0 }, "svg-axis");
  d.label(1.08 * R.u2, -0.05 * L0, [{ t: "u" }], "start", "svg-label-dim");
  d.label(-0.035 * L0, 1.30 * R.c2m + 0.08 * L0, [{ t: "m" }], "end", "svg-label-dim");

  // проекция E на ось x (показывает c2u)
  d.line(E, P, "svg-helper");

  // w2′ (вдоль лопасти) и Δw
  d.line(B, D, "svg-helper");
  d.line(D, E, "svg-helper");

  // векторы
  d.vector(O, B, "c-u");
  d.vector(O, E, "c-c");
  d.vector(B, E, "c-w");

  // дуги: α2 у O; β2 и βл2 у B
  const a2 = R.alpha2_deg * Math.PI / 180;
  const b2 = R.beta2_deg * Math.PI / 180;
  d.arc(O, 0.20 * L0, 0, a2, "c-c");
  d.arc(B, 0.13 * L0, Math.PI - b2, Math.PI, "c-w");
  d.arc(B, 0.21 * L0, Math.PI - bl2, Math.PI, "c-u");

  // подписи векторов
  d.label(R.u2 / 2, -0.055 * L0, [{ t: "u" }, { t: "2", sub: true }]);
  const midC = { x: E.x / 2, y: E.y / 2 };
  d.label(midC.x - 0.075 * L0, midC.y + 0.03 * L0, [{ t: "c" }, { t: "2", sub: true }], "end");
  const midW = { x: (B.x + E.x) / 2, y: (B.y + E.y) / 2 };
  d.label(midW.x - 0.02 * L0, midW.y - 0.045 * L0, [{ t: "w" }, { t: "2", sub: true }], "middle");
  d.label(B.x - 0.095 * L0, R.c2m * Math.max(0.62, Math.tan(bl2) * 3.0 / 4), [{ t: "w′" }, { t: "2", sub: true }], "middle", "svg-label-dim");
  const midDw = { x: (D.x + E.x) / 2, y: D.y };
  d.label(midDw.x, midDw.y + 0.06 * L0, [{ t: "Δw" }], "middle", "svg-label-dim");
  d.label(P.x, -0.055 * L0, [{ t: "c" }, { t: "2u", sub: true }], "middle", "svg-label-dim");
  d.label(-0.035 * L0, -0.06 * L0, [{ t: "O" }], "end", "svg-label-dim");

  // подписи углов
  d.label(0.24 * L0 * Math.cos(a2 / 2), 0.24 * L0 * Math.sin(a2 / 2),
          [{ t: "α" }, { t: "2", sub: true }], "middle", "svg-label-dim");
  d.label(B.x + (0.13 * L0 + 0.05 * L0) * Math.cos(Math.PI - b2 / 2),
          B.y + (0.13 * L0 + 0.05 * L0) * Math.sin(Math.PI - b2 / 2),
          [{ t: "β" }, { t: "2", sub: true }], "middle", "svg-label-dim");
  // βл2 — в клине между w2 и w2′ (зона поправки Стодолы)
  const amid2 = (b2 + bl2) / 2;
  d.label(B.x + 0.20 * L0 * Math.cos(Math.PI - amid2),
          B.y + 0.20 * L0 * Math.sin(Math.PI - amid2),
          [{ t: "β" }, { t: "л2", sub: true }], "middle", "svg-label-dim");

  [O, B, E, D, P].forEach(p => d.addBBox(p));
  d.finish();
}

/* ---------- Пересчёт ---------- */
const GETTERS = ["u1","beta1_deg","c1m","c1","w1","delta1","f1","qk","qk_h",
  "u2","delta2","f2","c2m","dw","c2u","beta2_deg","alpha2_deg","w2","c2","w2p",
  "lpt","ht","nt","mlt"];

function recalc() {
  if (!wasm) return;
  const vals = readInputs();
  if (!vals) return;
  const warn = wasm.pump_set_inputs(
    vals.d1, vals.d2, vals.b1, vals.b2, vals.z, vals.s1, vals.s2,
    vals.bl1, vals.bl2, vals.i, vals.a1, vals.n, vals.rho);

  const R = {};
  for (const g of GETTERS) R[g] = wasm["pump_" + g]();
  for (const g of GETTERS) valueEls[g].innerHTML = fmt(R[g]);

  // сводка
  document.getElementById("sum-q").innerHTML = fmt(R.qk_h);
  document.getElementById("sum-h").innerHTML = fmt(R.ht);
  document.getElementById("sum-n").innerHTML = fmt(R.nt);
  document.getElementById("sum-m").innerHTML = fmt(R.mlt);

  // предупреждения
  const box = document.getElementById("warnings");
  if (warn !== 0) {
    const items = Object.keys(WARN_TEXT)
      .filter(bit => (warn & Number(bit)) !== 0)
      .map(bit => `<li>${WARN_TEXT[bit]}</li>`).join("");
    box.innerHTML = `<ul>${items}</ul>`;
    box.hidden = false;
  } else {
    box.hidden = true;
  }

  // чертежи (только если геометрия осмысленна)
  const geomOk = warn === 0 && R.c1m > 0 && R.c2m > 0;
  document.getElementById("draw-in").style.opacity = geomOk ? "" : "0.35";
  document.getElementById("draw-out").style.opacity = geomOk ? "" : "0.35";
  if (geomOk) {
    drawInlet(document.getElementById("svg-in"), R, vals);
    drawOutlet(document.getElementById("svg-out"), R, vals);
  }
  syncHash(vals);
}

/* ---------- Вкладки ---------- */
function initTabs() {
  const tabIn = document.getElementById("tab-in");
  const tabOut = document.getElementById("tab-out");
  const drawIn = document.getElementById("draw-in");
  const drawOut = document.getElementById("draw-out");
  const activate = (which) => {
    const isIn = which === "in";
    tabIn.classList.toggle("is-active", isIn);
    tabOut.classList.toggle("is-active", !isIn);
    tabIn.setAttribute("aria-selected", String(isIn));
    tabOut.setAttribute("aria-selected", String(!isIn));
    drawIn.hidden = !isIn;
    drawOut.hidden = isIn;
  };
  tabIn.addEventListener("click", () => activate("in"));
  tabOut.addEventListener("click", () => activate("out"));
}

/* ---------- Кнопки ---------- */
function initButtons() {
  document.getElementById("btn-example").addEventListener("click", () => {
    for (const spec of INPUTS) {
      fieldEls[spec.id].value = String(spec.def).replace(".", ",");
    }
    history.replaceState(null, "", location.pathname + location.search);
    recalc();
  });

  const shareBtn = document.getElementById("btn-share");
  shareBtn.addEventListener("click", async () => {
    const vals = readInputs();
    if (vals) {
      const q = INPUTS.map(s => `${s.id}=${vals[s.id]}`).join("&");
      history.replaceState(null, "", "#" + q);
    }
    const url = location.href;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      window.prompt("Скопируйте ссылку:", url);
    }
    const old = shareBtn.textContent;
    shareBtn.textContent = "Скопировано";
    setTimeout(() => { shareBtn.textContent = old; }, 1500);
  });
}

/* ---------- Загрузка ядра: сначала бинарный wasm, запасной вариант — base64 ---------- */
async function loadWasmBytes() {
  try {
    const resp = await fetch("./pkg/pump_core.wasm");
    if (resp.ok) return await resp.arrayBuffer();
  } catch { /* file:// или отсутствует файл — переходим к base64 */ }
  if (window.PUMP_WASM_B64) {
    const bin = atob(window.PUMP_WASM_B64);
    const gz = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) gz[i] = bin.charCodeAt(i);
    const stream = new Blob([gz]).stream().pipeThrough(new DecompressionStream("gzip"));
    return await new Response(stream).arrayBuffer();
  }
  throw new Error("нет ни pkg/pump_core.wasm, ни pkg/wasm_b64.js");
}

/* ---------- Инициализация ---------- */
async function init() {
  buildForm();
  buildTables();
  initTabs();
  initButtons();

  const status = document.getElementById("wasm-status");
  try {
    const bytes = await loadWasmBytes();
    const { instance } = await WebAssembly.instantiate(bytes, {});
    wasm = instance.exports;
    status.classList.add("ok");
  } catch (err) {
    status.classList.add("error");
    status.textContent =
      "Не удалось загрузить расчётное ядро (pkg/pump_core.wasm). " +
      "Проверьте, что файлы сайта загружены полностью.";
    console.error(err);
    return;
  }

  loadFromHash();
  document.getElementById("inputs-form").addEventListener("input", recalc);
  recalc();
}

init();
