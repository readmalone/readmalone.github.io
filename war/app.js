(async function () {
  const STATUS = {
    active: { text: "🔥 교전 중", cls: "" },
    lull: { text: "⏸️ 간헐적 교전", cls: "calm" },
    ceasefire: { text: "🕊️ 불안한 휴전", cls: "calm" },
    armistice: { text: "🤝 정전 중 · 교전 없음", cls: "frozen" },
  };
  const isCalm = (w) => w.status !== "active";
  const calmCls = (w) => (w.status === "active" ? "" : w.status === "armistice" ? " frozen" : " calm");

  const [world, data] = await Promise.all([
    fetch("vendor/countries-110m.json").then((r) => r.json()),
    fetch("data/wars.json", { cache: "no-cache" }).then((r) => r.json()),
  ]);

  const thisYear = new Date().getFullYear();
  const yearsText = (since) => `${since}~ · ${thisYear - since + 1}년째`;
  const C = data.countries;
  const wars = data.wars;
  const inter = wars.filter((w) => w.type === "interstate");
  const civil = wars.filter((w) => w.type === "civil");
  const nuke = data.nuclear || { states: [] };
  const nukeOf = Object.fromEntries(nuke.states.map((n) => [n.id, n]));

  document.getElementById("count").textContent = wars.filter((w) => w.status !== "armistice").length;
  document.getElementById("updated").textContent = `${data.updatedAt.replace(/-/g, ".")} 업데이트`;

  // 나라별 상태: 하나라도 교전 중이면 war, 아니면 calm
  const countryState = {};
  for (const w of wars) {
    const ids = w.type === "interstate" ? w.sides : [w.country];
    for (const id of ids) {
      if (!isCalm(w)) countryState[id] = "war";
      else if (w.status === "armistice") countryState[id] = countryState[id] || "frozen";
      else if (!countryState[id] || countryState[id] === "frozen") countryState[id] = "calm";
    }
  }
  const warsOf = (id) => wars.filter((w) => (w.type === "interstate" ? w.sides.includes(id) : w.country === id));

  const countries = topojson.feature(world, world.objects.countries);
  const land = topojson.merge(world, world.objects.countries.geometries);

  const svg = d3.select("#map");
  const stage = document.getElementById("stage");
  const projection = d3.geoNaturalEarth1();
  const path = d3.geoPath(projection);

  // 레이어
  const defs = svg.append("defs");
  const wave = defs.append("pattern").attr("id", "waves").attr("width", 40).attr("height", 24).attr("patternUnits", "userSpaceOnUse");
  wave.append("path").attr("d", "M2 14 q5 -5 10 0 t10 0").attr("fill", "none").attr("stroke", "rgba(255,255,255,.35)").attr("stroke-width", 1.6).attr("stroke-linecap", "round");
  svg.append("rect").attr("width", "100%").attr("height", "100%").attr("fill", "url(#waves)");

  const gGrat = svg.append("path").attr("class", "graticule");
  const gShadow = svg.append("path").attr("class", "land-shadow");
  const gCountries = svg.append("g");
  const gArcs = svg.append("g");
  const gBooms = svg.append("g");
  const gLabels = svg.append("g");
  const gBadges = svg.append("g");
  const graticule = d3.geoGraticule10();

  const countryPaths = gCountries
    .selectAll("path")
    .data(countries.features)
    .join("path")
    .attr("class", (d) => "country " + (countryState[d.id] || ""))
    .on("click", (e, d) => {
      const list = warsOf(d.id);
      if (list.length) showCard(list[0]);
      else if (nukeOf[d.id]) showNuke(nukeOf[d.id]);
    });

  let base = { scale: 1, tx: 0, ty: 0 };
  let T = d3.zoomIdentity;
  let W = 0, H = 0;

  function fit() {
    W = stage.clientWidth;
    H = stage.clientHeight;
    const topPad = W < 640 ? 96 : 92;
    projection.fitExtent([[10, topPad], [W - 10, H - 30]], { type: "Sphere" });
    base = { scale: projection.scale(), tx: projection.translate()[0], ty: projection.translate()[1] };
  }

  function applyTransform() {
    projection.scale(base.scale * T.k).translate([T.x + base.tx * T.k, T.y + base.ty * T.k]);
  }

  const P = (id) => projection(C[id].at);

  function arcGeom(w, i) {
    const a = P(w.sides[0]), b = P(w.sides[1]);
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const dist = Math.hypot(dx, dy) || 1;
    const bend = Math.max(dist * 0.22, 34) * (w.bend || (i % 2 ? -1 : 1));
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    // 위쪽(화면 기준)으로 휘게: 법선 방향 중 y가 작은 쪽
    let nx = -dy / dist, ny = dx / dist;
    if (ny > 0) { nx = -nx; ny = -ny; }
    const c = [mx + nx * Math.abs(bend), my + ny * Math.abs(bend)];
    const mid = [0.25 * a[0] + 0.5 * c[0] + 0.25 * b[0], 0.25 * a[1] + 0.5 * c[1] + 0.25 * b[1]];
    return { d: `M${a[0]},${a[1]} Q${c[0]},${c[1]} ${b[0]},${b[1]}`, mid, n: [nx, ny] };
  }

  // 겹침 검사용 박스
  let boxes = [];
  const hit = (r) => boxes.some((b) => r.x < b.x + b.w && r.x + r.w > b.x && r.y < b.y + b.h && r.y + r.h > b.y);
  const inView = (r) => r.x > -50 && r.y > -50 && r.x < W + 50 && r.y < H + 50;

  function pill(g, text, cls, x, y, opts = {}) {
    const el = g.append("g").attr("class", cls);
    const rect = el.append("rect");
    const t = el.append("text").attr("text-anchor", "middle").attr("dominant-baseline", "central");
    if (opts.parts) {
      for (const [s, c] of opts.parts) t.append("tspan").attr("class", c || null).text(s);
    } else t.text(text);
    const tw = t.node().getComputedTextLength();
    const padX = opts.padX ?? 8, h = opts.h ?? 22;
    const w = tw + padX * 2;
    rect.attr("x", -w / 2).attr("y", -h / 2).attr("width", w).attr("height", h).attr("rx", h / 2);
    el.attr("transform", `translate(${x},${y})`);
    return { el, w, h };
  }

  function render() {
    applyTransform();
    gGrat.attr("d", path(graticule));
    gShadow.attr("d", path(land)).attr("transform", "translate(0,4)");
    countryPaths.attr("d", path);

    gArcs.selectAll("*").remove();
    gBooms.selectAll("*").remove();
    gLabels.selectAll("*").remove();
    gBadges.selectAll("*").remove();
    // 화면 위에 떠 있는 제목·버튼·범례 자리는 비워 둠
    const sr = stage.getBoundingClientRect();
    boxes = [...document.querySelectorAll(".top h1, .top .sub, .legend, .zoom, .list-btn")].map((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.left - sr.left, y: r.top - sr.top, w: r.width, h: r.height };
    });

    // 1) 국가 간 전쟁: 곡선 + 연도 배지 (배지가 겹치면 숨기고, 확대하면 나타남)
    const geoms = inter.map((w, i) => ({ w, g: arcGeom(w, i) }));
    for (const { w, g } of geoms) {
      const calm = calmCls(w);
      gArcs.append("path").attr("class", "arc-bg").attr("d", g.d);
      gArcs.append("path").attr("class", "arc" + calm).attr("d", g.d);
      gArcs.append("path").attr("class", "arc-hit").attr("d", g.d).on("click", () => showCard(w));
      for (const id of w.sides) {
        const p = P(id);
        gArcs.append("circle").attr("cx", p[0]).attr("cy", p[1]).attr("r", 4.5).attr("fill", "#fff").attr("stroke", "#3b2f2a").attr("stroke-width", 2);
      }
    }
    // 2) 내전: 폭발 아이콘
    civil.forEach((w) => {
      const p = P(w.country);
      const calm = calmCls(w);
      const g = gBooms.append("g").attr("class", "boom" + calm).attr("transform", `translate(${p[0]},${p[1]})`).on("click", () => showCard(w));
      g.append("circle").attr("class", "ring").attr("r", 14);
      g.append("text").attr("class", "ico").attr("text-anchor", "middle").attr("dominant-baseline", "central").text("💥");
      boxes.push({ x: p[0] - 13, y: p[1] - 13, w: 26, h: 26 });
    });
    // 핵보유국: ☢️ 아이콘 (전쟁 표시와 겹치면 옆으로 비킴)
    const warPts = [...inter.flatMap((w) => w.sides), ...civil.map((w) => w.country)].map((id) => P(id));
    for (const n of nuke.states) {
      let [x, y] = projection(n.at);
      if (warPts.some((q) => Math.hypot(q[0] - x, q[1] - y) < 16)) x -= 20;
      const g = gBooms.append("g").attr("class", "nuke").attr("transform", `translate(${x},${y})`).on("click", () => showNuke(n));
      g.append("circle").attr("r", 10);
      g.append("text").attr("text-anchor", "middle").attr("dominant-baseline", "central").text("☢️");
      boxes.push({ x: x - 11, y: y - 11, w: 22, h: 22 });
    }
    for (const w of inter) for (const id of w.sides) { const p = P(id); boxes.push({ x: p[0] - 5, y: p[1] - 5, w: 10, h: 10 }); }

    // 3) 나라 이름 (전쟁 중인 나라만). 겹치면 자리를 바꾸고, 자리가 없으면 숨김
    const civilOf = Object.fromEntries(civil.map((w) => [w.country, w]));
    const interCount = (id) => inter.filter((w) => w.sides.includes(id)).length;
    const ids = Object.keys(countryState).sort((a, b) => interCount(b) - interCount(a));
    const placeLabel = (id) => {
      const p = P(id);
      const cw = civilOf[id];
      const name = C[id].name;
      const parts = cw && !interCount(id) ? [[name + " ", ""], [`${cw.since}~`, "y2"]] : [[name, ""]];
      const tmp = pill(gLabels, "", "label", -9999, -9999, { parts, h: 20 });
      tmp.el.selectAll(".y2").attr("fill", "#ffd36b");
      const off = cw ? 18 : 14;
      const hw = tmp.w / 2;
      const cands = [
        [p[0], p[1] + off + 4], [p[0], p[1] - off - 4],
        [p[0] + hw + 14, p[1]], [p[0] - hw - 14, p[1]],
        [p[0] - hw - 10, p[1] + 20], [p[0] + hw + 10, p[1] + 20],
        [p[0] - hw - 10, p[1] - 20], [p[0] + hw + 10, p[1] - 20],
        [p[0], p[1] + off + 28], [p[0] - hw - 30, p[1]],
      ];
      for (const [x, y] of cands) {
        const r = { x: x - hw - 1, y: y - tmp.h / 2 - 1, w: tmp.w + 2, h: tmp.h + 2 };
        if (!inView(r) || hit(r)) continue;
        tmp.el.attr("transform", `translate(${x},${y})`).on("click", () => showCard(warsOf(id)[0])).style("cursor", "pointer");
        boxes.push(r);
        return;
      }
      tmp.el.remove();
    };

    // 4) 연도 배지: 선 가운데, 겹치면 선 바깥쪽으로 밀어 보고 그래도 안 되면 숨김(확대하면 나타남)
    const order = geoms.slice().sort((a, b) => (a.w.status === "armistice") - (b.w.status === "armistice") || isCalm(a.w) - isCalm(b.w) || a.w.since - b.w.since);
    for (const { w, g } of order) {
      const calm = calmCls(w);
      const b = pill(gBadges, "", "badge" + calm, -9999, -9999, { parts: [["⚔️ ", ""], [yearsText(w.since), "yr"]], h: 24 });
      let ok = false;
      const tx = -g.n[1], ty = g.n[0]; // 선 방향
      const cand = [[0, 0], [22, 0], [-22, 0], [44, 0], [-44, 0], [0, 50], [0, -50], [30, 50], [30, -50], [66, 0], [-66, 0]];
      for (const [s, u] of cand) {
        const x = g.mid[0] + g.n[0] * s + tx * u, y = g.mid[1] + g.n[1] * s + ty * u;
        const r = { x: x - b.w / 2 - 2, y: y - b.h / 2 - 2, w: b.w + 4, h: b.h + 4 };
        if (!inView(r) || hit(r)) continue;
        b.el.attr("transform", `translate(${x},${y})`).on("click", () => showCard(w));
        boxes.push(r);
        ok = true;
        break;
      }
      if (!ok) b.el.remove();
    }

    ids.filter((id) => interCount(id)).forEach(placeLabel);
    ids.filter((id) => !interCount(id)).forEach(placeLabel);
  }

  // 카드
  const card = document.getElementById("card");
  function showCard(w) {
    const st = STATUS[w.status] || STATUS.active;
    const who = w.type === "interstate" ? w.sides.map((id) => C[id].name).join(" vs ") : C[w.country].name;
    let host = "";
    try { host = new URL(w.source).hostname.replace(/^www\./, ""); } catch (e) {}
    card.innerHTML = `
      <button class="x" aria-label="닫기">✕</button>
      <h2>${w.type === "interstate" ? "⚔️" : "💥"} ${w.name}</h2>
      <div class="meta">
        <span class="chip ${st.cls}">${st.text}</span>
        <span class="chip gray">${w.type === "interstate" ? "나라 vs 나라" : "내전"} · ${who}</span>
        <span class="chip gray">${yearsText(w.since)}</span>
      </div>
      <p>${w.summary}</p>
      ${w.source ? `<a href="${w.source}" target="_blank" rel="noopener">출처: ${host} ↗</a>` : ""}`;
    card.hidden = false;
    card.querySelector(".x").onclick = () => (card.hidden = true);
  }
  function showNuke(n) {
    const rank = nuke.states.slice().sort((a, b) => b.warheads - a.warheads).findIndex((s) => s.id === n.id) + 1;
    const atWar = warsOf(n.id);
    card.innerHTML = `
      <button class="x" aria-label="닫기">✕</button>
      <h2>☢️ ${n.name} · 핵보유국</h2>
      <div class="meta">
        <span class="chip nuke">핵탄두 약 ${n.warheads.toLocaleString("ko-KR")}개</span>
        <span class="chip gray">세계 ${rank}위</span>
        ${atWar.length ? `<span class="chip">⚔️ 전쟁 중</span>` : ""}
      </div>
      <p>${n.note ? n.note + ". " : ""}스톡홀름국제평화연구소(SIPRI)가 ${nuke.asOf.slice(0, 4)}년 ${parseInt(nuke.asOf.slice(5))}월 기준으로 추정한 숫자예요.${atWar.length ? ` 지금 ${atWar.map((w) => w.name).join(", ")}에 관련돼 있어요.` : ""}</p>
      <a href="${nuke.source}" target="_blank" rel="noopener">출처: sipri.org ↗</a>`;
    card.hidden = false;
    card.querySelector(".x").onclick = () => (card.hidden = true);
  }
  svg.on("click.card", (e) => {
    if (e.target === svg.node() || e.target.tagName === "rect" && !e.target.closest(".badge,.label")) card.hidden = true;
  });

  // 목록
  const panel = document.getElementById("panel");
  const listEl = document.getElementById("list");
  const sec = (title, arr) =>
    `<h3>${title} (${arr.length})</h3>` +
    arr
      .slice()
      .sort((a, b) => ((a.status === "armistice") - (b.status === "armistice")) || (isCalm(a) - isCalm(b)) || a.since - b.since)
      .map((w) => `<button class="item" data-id="${w.id}"><span class="em">${w.type === "interstate" ? "⚔️" : "💥"}</span><span class="t">${w.name}<small>${(STATUS[w.status] || STATUS.active).text} · ${yearsText(w.since)}</small></span></button>`)
      .join("");
  const nukeSec = nuke.states.length
    ? `<h3>핵보유국 (${nuke.states.length})</h3>` +
      nuke.states.map((n) => `<button class="item" data-nuke="${n.id}"><span class="em">☢️</span><span class="t">${n.name}<small>핵탄두 약 ${n.warheads.toLocaleString("ko-KR")}개</small></span></button>`).join("")
    : "";
  listEl.innerHTML = sec("나라 vs 나라", inter) + sec("내전", civil) + nukeSec +
    `<p class="credit">뉴스·공개 자료를 바탕으로 정리했어요. 실제 상황과 다를 수 있어요.<br>지도: Natural Earth / world-atlas</p>`;
  listEl.addEventListener("click", (e) => {
    const b = e.target.closest(".item");
    if (!b) return;
    if (b.dataset.nuke) {
      const n = nukeOf[b.dataset.nuke];
      focusPoint(n.at);
      showNuke(n);
      if (W < 640) panel.hidden = true;
      return;
    }
    const w = wars.find((x) => x.id === b.dataset.id);
    focusWar(w);
    showCard(w);
    if (W < 640) panel.hidden = true;
  });
  document.getElementById("listBtn").onclick = () => (panel.hidden = !panel.hidden);
  document.getElementById("panelClose").onclick = () => (panel.hidden = true);

  // 줌
  const zoom = d3.zoom().scaleExtent([1, 14]).on("zoom", (e) => { T = e.transform; render(); });
  svg.call(zoom).on("dblclick.zoom", null);
  document.getElementById("zin").onclick = () => svg.transition().duration(350).call(zoom.scaleBy, 1.6);
  document.getElementById("zout").onclick = () => svg.transition().duration(350).call(zoom.scaleBy, 1 / 1.6);
  document.getElementById("zreset").onclick = () => svg.transition().duration(500).call(zoom.transform, initialTransform());

  function baseXY(lonlat) {
    // 줌 전 기준 좌표
    const s = projection.scale(), t = projection.translate();
    projection.scale(base.scale).translate([base.tx, base.ty]);
    const p = projection(lonlat);
    projection.scale(s).translate(t);
    return p;
  }
  function focusWar(w) {
    const ids = w.type === "interstate" ? w.sides : [w.country];
    const pts = ids.map((id) => baseXY(C[id].at));
    const cx = d3.mean(pts, (p) => p[0]), cy = d3.mean(pts, (p) => p[1]);
    const span = Math.max(d3.max(pts, (p) => p[0]) - d3.min(pts, (p) => p[0]), d3.max(pts, (p) => p[1]) - d3.min(pts, (p) => p[1]), 1);
    const k = Math.max(1, Math.min(9, (Math.min(W, H) * 0.3) / span));
    const t = d3.zoomIdentity.translate(W / 2 - cx * k, H * 0.42 - cy * k).scale(k);
    svg.transition().duration(700).call(zoom.transform, t);
  }
  function focusPoint(lonlat) {
    const p = baseXY(lonlat), k = 3;
    svg.transition().duration(700).call(zoom.transform, d3.zoomIdentity.translate(W / 2 - p[0] * k, H * 0.42 - p[1] * k).scale(k));
  }
  function initialTransform() {
    if (W >= 900) return d3.zoomIdentity;
    // 좁은 화면: 전쟁이 몰린 아프리카~중동~유럽 쪽을 크게
    const p = baseXY([30, 22]);
    const k = W < 640 ? 2.6 : 1.6;
    return d3.zoomIdentity.translate(W / 2 - p[0] * k, H * 0.5 - p[1] * k).scale(k);
  }

  function resize() {
    fit();
    svg.attr("viewBox", `0 0 ${W} ${H}`);
    zoom.extent([[0, 0], [W, H]]).translateExtent([[-W * 0.1, -H * 0.1], [W * 1.1, H * 1.1]]);
    svg.call(zoom.transform, initialTransform());
  }
  window.addEventListener("resize", () => { clearTimeout(resize.t); resize.t = setTimeout(resize, 150); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(render);
  resize();
})();
