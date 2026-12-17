(() => {
  const params = new URLSearchParams(window.location.search);
  const matchId = (params.get("m") || "").trim();
  const bgParam = (params.get("bg") || "").toLowerCase();
  const isTestMode = params.get("test") === "1";

  if (bgParam === "black") {
    document.documentElement.classList.add("bg-black");
    document.body.classList.add("bg-black");
  }

  // Responsive 16:9 scaling without scrollbars
  const stageEl = document.getElementById("stage");
  function fitStage() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const scale = Math.min(vw / 1920, vh / 1080);
    stageEl.style.transform = `scale(${scale})`;
  }
  window.addEventListener("resize", fitStage);
  fitStage();

  const cfg = window.KHELAR_KHATA_CONFIG || {};
  const workerBaseUrl = (cfg.workerBaseUrl || "").replace(/\/+$/, "");

  const scoreboardLayer = document.getElementById("scoreboard-layer");
  const summaryLayer = document.getElementById("summary-layer");
  const testHud = document.getElementById("test-hud");

  let lastSeq = -1;
  let activePeer = null;
  let activeConn = null;
  let reconnectTimer = null;
  let destroyed = false;

  function setDiag(id, text, color) {
    if (!isTestMode) return;
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = text;
    if (color) el.style.color = color;
  }

  function hideAllLayers() {
    scoreboardLayer.classList.add("is-hidden");
    summaryLayer.classList.add("is-hidden");
  }

  function makeAbbr(name) {
    const clean = (name || "TEAM").trim();
    if (!clean) return "TM";
    const words = clean.split(/\s+/);
    if (words.length >= 2) {
      return words.slice(0, 3).map(w => w[0]).join("").toUpperCase();
    }
    return clean.slice(0, 3).toUpperCase();
  }

  function setLogo(imgEl, fallbackEl, dataUri, fallbackText) {
    if (dataUri && dataUri.startsWith("data:image/")) {
      imgEl.src = dataUri;
      imgEl.hidden = false;
      fallbackEl.hidden = true;
    } else {
      imgEl.hidden = true;
      imgEl.removeAttribute("src");
      fallbackEl.hidden = false;
      fallbackEl.textContent = fallbackText;
    }
  }

  function renderBallDots(container, ballsFaced) {
    container.innerHTML = "";
    const lit = Math.min(5, Math.max(0, ballsFaced % 6 === 0 && ballsFaced > 0 ? 5 : ballsFaced % 5));
    for (let i = 0; i < 5; i++) {
      const dot = document.createElement("span");
      dot.className = i < lit ? "sb-dot active" : "sb-dot";
      container.appendChild(dot);
    }
  }

  function renderOverChips(container, balls) {
    container.innerHTML = "";
    const list = Array.isArray(balls) ? balls.slice(-8) : [];
    for (const label of list) {
      const chip = document.createElement("span");
      const upper = String(label).toUpperCase();
      let cls = "sb-chip";
      if (upper.includes("W") && !upper.includes("WD")) cls += " wicket";
      else if (upper === "4" || upper === "6") cls += " boundary";
      chip.className = cls;
      chip.textContent = label;
      container.appendChild(chip);
    }
  }

  function renderScoreboard(payload) {
    const t = payload.tournament || {};
    const bat = payload.battingTeam || {};
    const bowl = payload.bowlingTeam || {};
    const sc = payload.score || {};

    setLogo(
      document.getElementById("sb-tourney-logo"),
      document.getElementById("sb-tourney-fallback"),
      t.logoDataUri,
      makeAbbr(t.name || "KK")
    );
    document.getElementById("sb-tourney-name").textContent = (t.name || "LIVE CRICKET").toUpperCase();

    setLogo(
      document.getElementById("sb-bat-logo"),
      document.getElementById("sb-bat-badge"),
      bat.logoDataUri,
      makeAbbr(bat.name)
    );
    document.getElementById("sb-bat-abbr").textContent = (bat.shortCode || makeAbbr(bat.name)).toUpperCase();

    setLogo(
      document.getElementById("sb-bowl-logo"),
      document.getElementById("sb-bowl-badge"),
      bowl.logoDataUri,
      makeAbbr(bowl.name)
    );
    document.getElementById("sb-bowl-abbr").textContent = (bowl.shortCode || makeAbbr(bowl.name)).toUpperCase();

    document.getElementById("sb-score").textContent = `${sc.runs ?? 0}/${sc.wickets ?? 0}`;
    document.getElementById("sb-overs").textContent = `OVERS ${sc.oversDisplay || "0.0"}`;

    const crrStr = sc.crr || "0.00";
    if ((sc.target || 0) > 0) {
      document.getElementById("sb-rates-left").textContent = `TARGET ${sc.target} • CRR: ${crrStr}, REQ: ${sc.rrr || "0.00"}`;
      if ((sc.runs ?? 0) >= sc.target) {
        document.getElementById("sb-rates-right").textContent = "TARGET ACHIEVED";
      } else {
        document.getElementById("sb-rates-right").textContent = `NEED ${sc.needRuns ?? 0} RUNS FROM ${sc.needBalls ?? 0} BALLS`;
      }
    } else {
      document.getElementById("sb-rates-left").textContent = `CRR: ${crrStr}`;
      document.getElementById("sb-rates-right").textContent = "1ST INNINGS";
    }

    const striker = payload.striker || {};
    const nonStriker = payload.nonStriker || {};
    document.getElementById("sb-striker-name").textContent = striker.name || "Striker";
    document.getElementById("sb-striker-score").textContent = `${striker.runs ?? 0}* (${striker.balls ?? 0})`;
    renderBallDots(document.getElementById("sb-striker-dots"), striker.balls ?? 0);

    document.getElementById("sb-nonstriker-name").textContent = nonStriker.name || "Non-Striker";
    document.getElementById("sb-nonstriker-score").textContent = `${nonStriker.runs ?? 0} (${nonStriker.balls ?? 0})`;
    renderBallDots(document.getElementById("sb-nonstriker-dots"), nonStriker.balls ?? 0);

    const bowler = payload.currentBowler || {};
    document.getElementById("sb-bowler-name").textContent = bowler.name || "Bowler";
    document.getElementById("sb-bowler-fig").textContent = `${bowler.wickets ?? 0}/${bowler.runsConceded ?? 0} (${bowler.oversDisplay || "0.0"})`;

    renderOverChips(document.getElementById("sb-over-chips"), sc.lastOverBalls || []);
    document.getElementById("sb-partnership-val").textContent = `${sc.partnershipRuns ?? 0} (${sc.partnershipBalls ?? 0})`;
  }

  function renderRunRateGraph(overRunRates) {
    const svg = document.getElementById("sum-rr-svg");
    svg.innerHTML = "";
    const data = Array.isArray(overRunRates) && overRunRates.length > 0 ? overRunRates : [0];
    const maxVal = Math.max(12, ...data, 6);
    const padL = 26, padR = 10, padT = 10, padB = 20;
    const w = 260 - padL - padR;
    const h = 110 - padT - padB;

    const ns = "http://www.w3.org/2000/svg";
    // Grid lines
    [0, 0.5, 1].forEach((ratio) => {
      const y = padT + h * (1 - ratio);
      const line = document.createElementNS(ns, "line");
      line.setAttribute("x1", String(padL));
      line.setAttribute("x2", String(padL + w));
      line.setAttribute("y1", String(y));
      line.setAttribute("y2", String(y));
      line.setAttribute("stroke", "rgba(255,255,255,0.12)");
      line.setAttribute("stroke-width", "1");
      svg.appendChild(line);

      const lbl = document.createElementNS(ns, "text");
      lbl.setAttribute("x", "4");
      lbl.setAttribute("y", String(y + 4));
      lbl.setAttribute("fill", "#94a3b8");
      lbl.setAttribute("font-size", "9");
      lbl.textContent = String(Math.round(maxVal * ratio));
      svg.appendChild(lbl);
    });

    const pts = data.map((val, idx) => {
      const x = data.length === 1 ? padL + w / 2 : padL + (idx / (data.length - 1)) * w;
      const y = padT + h - (Math.min(maxVal, Math.max(0, val)) / maxVal) * h;
      return { x, y };
    });

    if (pts.length > 1) {
      const poly = document.createElementNS(ns, "polyline");
      poly.setAttribute("fill", "none");
      poly.setAttribute("stroke", "#4ade80");
      poly.setAttribute("stroke-width", "2.2");
      poly.setAttribute("points", pts.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" "));
      svg.appendChild(poly);
    }

    pts.forEach((p) => {
      const c = document.createElementNS(ns, "circle");
      c.setAttribute("cx", String(p.x));
      c.setAttribute("cy", String(p.y));
      c.setAttribute("r", "3.2");
      c.setAttribute("fill", "#eab308");
      svg.appendChild(c);
    });
  }

  function renderInningsSummary(payload) {
    const t = payload.tournament || {};
    const bat = payload.battingTeam || {};
    const bowl = payload.bowlingTeam || {};
    const sc = payload.score || {};
    const sum = payload.summary || {};

    setLogo(
      document.getElementById("sum-tourney-logo"),
      document.getElementById("sum-tourney-fallback"),
      t.logoDataUri,
      makeAbbr(t.name || "KK")
    );
    document.getElementById("sum-tourney-name").textContent = (t.name || "CRICKET MATCH").toUpperCase();
    document.getElementById("sum-innings-pill").textContent = sum.inningsLabel || "INNINGS SUMMARY";

    setLogo(
      document.getElementById("sum-team-logo"),
      document.getElementById("sum-team-badge"),
      bat.logoDataUri,
      makeAbbr(bat.name)
    );
    document.getElementById("sum-team-name").textContent = (bat.name || "TEAM A").toUpperCase();
    document.getElementById("sum-score-big").textContent = `${sc.runs ?? 0}/${sc.wickets ?? 0}`;
    document.getElementById("sum-overs-big").textContent = `(${sc.oversDisplay || "0.0"} OVERS)`;
    document.getElementById("sum-rr").textContent = `Run Rate: ${sc.crr || "0.00"}`;
    document.getElementById("sum-vs-pill").textContent = `VS ${(bowl.name || "OPPONENT").toUpperCase()}`;

    const resPill = document.getElementById("sum-result-pill");
    if (sum.resultText) {
      resPill.textContent = sum.resultText;
      resPill.hidden = false;
    } else if ((sc.target || 0) > 0) {
      resPill.textContent = `TARGET: ${sc.target}`;
      resPill.hidden = false;
    } else {
      resPill.hidden = true;
    }

    const batBody = document.getElementById("sum-batting-body");
    batBody.innerHTML = "";
    const batters = (Array.isArray(sum.batters) ? sum.batters : []).slice(0, 7);
    for (const b of batters) {
      const tr = document.createElement("tr");
      if (!b.isOut) tr.className = "not-out";

      const tdName = document.createElement("td");
      tdName.className = "col-name";
      tdName.textContent = b.name || "";
      const spanDis = document.createElement("span");
      spanDis.className = "sum-batter-dismissal";
      spanDis.textContent = b.isOut ? (b.dismissal || "out") : "*not out*";
      tdName.appendChild(spanDis);

      tr.appendChild(tdName);
      [b.runs ?? 0, b.balls ?? 0, b.fours ?? 0, b.sixes ?? 0, b.sr || "0.00"].forEach((val) => {
        const td = document.createElement("td");
        td.textContent = String(val);
        tr.appendChild(td);
      });
      batBody.appendChild(tr);
    }

    document.getElementById("sum-extras-text").textContent = sum.extrasText || "0";
    document.getElementById("sum-total-text").textContent = `${sc.runs ?? 0}/${sc.wickets ?? 0} (${sc.oversDisplay || "0.0"} Ov)`;

    const bowlBody = document.getElementById("sum-bowling-body");
    bowlBody.innerHTML = "";
    const bowlers = (Array.isArray(sum.bowlers) ? sum.bowlers : []).slice(0, 6);
    for (const bw of bowlers) {
      const tr = document.createElement("tr");
      const tdName = document.createElement("td");
      tdName.className = "col-name";
      tdName.textContent = bw.name || "";
      tr.appendChild(tdName);

      [bw.oversDisplay || "0.0", bw.maidens ?? 0, bw.runsConceded ?? 0, bw.wickets ?? 0, bw.eco || "0.00"].forEach((val) => {
        const td = document.createElement("td");
        td.textContent = String(val);
        tr.appendChild(td);
      });
      bowlBody.appendChild(tr);
    }

    const fowGrid = document.getElementById("sum-fow-grid");
    fowGrid.innerHTML = "";
    const fows = (Array.isArray(sum.fallOfWickets) ? sum.fallOfWickets : []).slice(0, 5);
    if (fows.length === 0) {
      const empty = document.createElement("div");
      empty.className = "sum-fow-over";
      empty.textContent = "No wickets fallen yet";
      fowGrid.appendChild(empty);
    } else {
      for (const fw of fows) {
        const box = document.createElement("div");
        box.className = "sum-fow-item";
        box.innerHTML = `<div class="sum-fow-score"></div><div class="sum-fow-batter"></div><div class="sum-fow-over"></div>`;
        box.querySelector(".sum-fow-score").textContent = fw.score || "";
        box.querySelector(".sum-fow-batter").textContent = fw.batter || "";
        box.querySelector(".sum-fow-over").textContent = fw.over || "";
        fowGrid.appendChild(box);
      }
    }

    document.getElementById("sum-boundaries").textContent = `Boundaries: ${sum.fours ?? 0}x4s, ${sum.sixes ?? 0}x6s`;
    document.getElementById("sum-dots").textContent = `Dot Balls: ${sum.dotBalls ?? 0}`;
    document.getElementById("sum-top-part").textContent = sum.topPartnership || "—";
    renderRunRateGraph(sum.overRunRates || []);
  }

  function applyPayload(payload) {
    if (!payload || typeof payload !== "object") return;
    if (payload.matchStatus === "stopped") {
      destroyed = true;
      hideAllLayers();
      cleanupPeer();
      return;
    }

    const seq = typeof payload.seq === "number" ? payload.seq : 0;
    if (!payload.forceSeq && seq < lastSeq) {
      return;
    }
    lastSeq = seq;

    renderScoreboard(payload);
    renderInningsSummary(payload);

    const mode = payload.overlayMode || "scoreboard";
    if (mode === "hidden") {
      hideAllLayers();
    } else if (mode === "summary") {
      scoreboardLayer.classList.add("is-hidden");
      summaryLayer.classList.remove("is-hidden");
    } else {
      summaryLayer.classList.add("is-hidden");
      scoreboardLayer.classList.remove("is-hidden");
    }

    setDiag("diag-seq", `#${seq} (${mode})`, "#4ade80");
  }

  function cleanupPeer() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (activeConn) {
      try { activeConn.close(); } catch {}
      activeConn = null;
    }
    if (activePeer) {
      try { activePeer.destroy(); } catch {}
      activePeer = null;
    }
  }

  async function checkMatchActive(id) {
    if (!workerBaseUrl || workerBaseUrl.includes("YOUR-SUBDOMAIN")) {
      setDiag("diag-worker", "UNCONFIGURED", "#facc15");
      return true;
    }
    try {
      const res = await fetch(`${workerBaseUrl}/live/status?m=${encodeURIComponent(id)}`, { cache: "no-store" });
      if (!res.ok) {
        setDiag("diag-worker", `ERR ${res.status}`, "#f87171");
        return false;
      }
      const data = await res.json();
      setDiag("diag-worker", data.active ? "ACTIVE" : "STOPPED", data.active ? "#4ade80" : "#f87171");
      return Boolean(data.active);
    } catch {
      setDiag("diag-worker", "OFFLINE", "#facc15");
      return true;
    }
  }

  async function fetchRelayIceServers(id) {
    if (!workerBaseUrl || workerBaseUrl.includes("YOUR-SUBDOMAIN")) {
      setDiag("diag-turn", "NO WORKER URL", "#facc15");
      return [];
    }
    try {
      const url = `${workerBaseUrl}/turn-credentials?m=${encodeURIComponent(id)}${isTestMode ? "&test=1" : ""}`;
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) {
        setDiag("diag-turn", `HTTP ${res.status}`, "#f87171");
        return [];
      }
      const data = await res.json();
      const servers = Array.isArray(data.iceServers) ? data.iceServers : [];
      setDiag("diag-turn", servers.length > 0 ? "RELAY READY" : "EMPTY", servers.length > 0 ? "#4ade80" : "#facc15");
      return servers;
    } catch {
      setDiag("diag-turn", "FETCH ERROR", "#f87171");
      return [];
    }
  }

  async function connectToMatch(targetMatchId) {
    if (destroyed || !targetMatchId) return;

    if (!isTestMode) {
      const active = await checkMatchActive(targetMatchId);
      if (!active) {
        hideAllLayers();
        return;
      }
    }

    const iceServers = await fetchRelayIceServers(targetMatchId);
    const hasTurn = iceServers.some((s) => {
      const urls = Array.isArray(s?.urls) ? s.urls : [s?.urls || ""];
      return urls.some((u) => /^turns?:/i.test(String(u)));
    });
    const peerConfig = hasTurn
      ? { iceTransportPolicy: "relay", iceServers }
      : {
          iceServers: [
            { urls: "stun:stun.l.google.com:19302" },
            { urls: "stun:stun1.l.google.com:19302" }
          ]
        };

    if (typeof window.Peer !== "function") {
      setDiag("diag-peer", "PEERJS MISSING", "#f87171");
      return;
    }

    cleanupPeer();
    setDiag("diag-peer", "CONNECTING...", "#facc15");

    const peer = new window.Peer(undefined, {
      debug: 1,
      config: peerConfig
    });
    activePeer = peer;

    peer.on("open", () => {
      if (destroyed) return;
      const hostPeerId = `kk-live-${targetMatchId}`;
      const conn = peer.connect(hostPeerId, { reliable: true, serialization: "json" });
      activeConn = conn;

      conn.on("open", () => {
        setDiag("diag-peer", "CONNECTED (READ-ONLY)", "#4ade80");
      });

      // Strictly read-only viewer: only accept state snapshots from host
      conn.on("data", (data) => {
        if (typeof data === "string") {
          try { applyPayload(JSON.parse(data)); } catch {}
        } else if (data && typeof data === "object") {
          applyPayload(data);
        }
      });

      conn.on("close", () => {
        if (destroyed) return;
        setDiag("diag-peer", "RECONNECTING...", "#facc15");
        scheduleReconnect(targetMatchId);
      });

      conn.on("error", () => {
        if (destroyed) return;
        setDiag("diag-peer", "RETRYING...", "#facc15");
        scheduleReconnect(targetMatchId);
      });
    });

    peer.on("disconnected", () => {
      if (!destroyed) scheduleReconnect(targetMatchId);
    });

    peer.on("error", () => {
      if (!destroyed) {
        setDiag("diag-peer", "RETRYING...", "#facc15");
        scheduleReconnect(targetMatchId);
      }
    });
  }

  function scheduleReconnect(targetMatchId) {
    if (destroyed || reconnectTimer) return;
    reconnectTimer = setTimeout(async () => {
      reconnectTimer = null;
      if (!destroyed) {
        await connectToMatch(targetMatchId);
      }
    }, 3000);
  }

  function runPrismTestPreview() {
    testHud.hidden = false;
    setDiag("diag-bg", bgParam === "black" ? "BLACK (?bg=black)" : "TRANSPARENT", "#4ade80");

    let tick = 1;
    const sample = {
      seq: tick,
      overlayMode: "scoreboard",
      matchStatus: "live",
      tournament: { name: "PRISM OVERLAY TEST" },
      battingTeam: { name: "Bangladesh", shortCode: "BAN" },
      bowlingTeam: { name: "India", shortCode: "IND" },
      score: {
        runs: 248,
        wickets: 5,
        oversDisplay: "44.2",
        crr: "5.60",
        target: 312,
        rrr: "11.12",
        needRuns: 64,
        needBalls: 34,
        partnershipRuns: 48,
        partnershipBalls: 32,
        lastOverBalls: ["1", "4", "0", "2", "W", "1"]
      },
      striker: { name: "Shakib", runs: 72, balls: 54 },
      nonStriker: { name: "Mahmudullah", runs: 18, balls: 15 },
      currentBowler: { name: "Bumrah", wickets: 2, runsConceded: 42, oversDisplay: "8.2" },
      summary: {
        inningsLabel: "INNINGS 1 COMPLETED",
        fours: 20,
        sixes: 11,
        dotBalls: 34,
        topPartnership: "Shakib & Mahmudullah — 48 runs (32 balls)",
        extrasText: "7 (b 1, lb 2, w 3, nb 1)",
        overRunRates: [6, 8, 5, 11, 9, 12, 10, 14, 8, 13],
        batters: [
          { name: "Shakib", runs: 72, balls: 54, fours: 8, sixes: 3, sr: "133.3", isOut: false },
          { name: "Mahmudullah", runs: 18, balls: 15, fours: 2, sixes: 0, sr: "120.0", isOut: false }
        ],
        bowlers: [
          { name: "Bumrah", oversDisplay: "8.2", maidens: 0, runsConceded: 42, wickets: 2, eco: "5.04" }
        ],
        fallOfWickets: [
          { score: "1-52", batter: "Litton", over: "5.3" },
          { score: "2-124", batter: "Shanto", over: "12.1" }
        ]
      }
    };

    applyPayload(sample);

    if (matchId && isLocalServerOrigin()) {
      startLocalPolling(matchId);
    } else if (matchId) {
      connectToMatch(matchId);
    } else if (isLocalServerOrigin()) {
      setDiag("diag-worker", "LOCAL SERVER", "#4ade80");
      setDiag("diag-turn", "DIRECT LOOPBACK", "#4ade80");
      setDiag("diag-peer", "READY (SAMPLE)", "#4ade80");
    } else {
      // Loopback PeerJS self-test
      fetchRelayIceServers("prism-test").then((iceServers) => {
        if (typeof window.Peer !== "function") {
          setDiag("diag-peer", "PEERJS SDK ERROR", "#f87171");
          return;
        }
        const hasTurn = iceServers.some((s) => {
          const urls = Array.isArray(s?.urls) ? s.urls : [s?.urls || ""];
          return urls.some((u) => /^turns?:/i.test(String(u)));
        });
        const cfg = hasTurn
          ? { iceTransportPolicy: "relay", iceServers }
          : { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };
        const host = new window.Peer(undefined, { config: cfg });
        host.on("open", (id) => {
          setDiag("diag-peer", `SIGNAL OK (${id.slice(0, 6)}...)`, "#4ade80");
        });
        host.on("error", (err) => {
          setDiag("diag-peer", err?.type || "SIGNAL ERROR", "#facc15");
        });
      });
    }
  }

  let localPollTimer = null;
  let activeLocalViewId = "";

  function isLocalServerOrigin() {
    const host = window.location.hostname;
    return (
      window.location.protocol === "http:" &&
      (host === "127.0.0.1" ||
        host === "localhost" ||
        /^192\.168\./.test(host) ||
        /^10\./.test(host) ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(host))
    );
  }

  function startLocalPolling(targetMatchId) {
    if (!activeLocalViewId) {
      activeLocalViewId = Math.random().toString(36).slice(2, 12);
    }
    setDiag("diag-worker", "LOCAL SERVER", "#4ade80");
    setDiag("diag-turn", "DIRECT LOOPBACK", "#4ade80");
    setDiag("diag-peer", "CONNECTED (LOCAL)", "#4ade80");

    async function pollOnce() {
      if (destroyed) return;
      try {
        const res = await fetch(
          `/live-state?m=${encodeURIComponent(targetMatchId)}&v=${encodeURIComponent(activeLocalViewId)}`,
          { cache: "no-store" }
        );
        if (res.status === 403 || res.status === 410 || res.status === 404) {
          destroyed = true;
          hideAllLayers();
          if (localPollTimer) clearInterval(localPollTimer);
          return;
        }
        if (res.ok) {
          const data = await res.json();
          applyPayload(data);
        }
      } catch {
        setDiag("diag-peer", "RECONNECTING...", "#facc15");
      }
    }

    pollOnce();
    localPollTimer = setInterval(pollOnce, 400);
  }

  if (isTestMode) {
    runPrismTestPreview();
  } else if (matchId && isLocalServerOrigin()) {
    startLocalPolling(matchId);
  } else if (matchId) {
    connectToMatch(matchId);
  } else {
    hideAllLayers();
  }
})();
