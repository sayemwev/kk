(() => {
  const params = new URLSearchParams(window.location.search);
  const directMatchId = (params.get("m") || "").trim();
  if (directMatchId) {
    const dest = new URL("./overlay.html", window.location.href);
    dest.searchParams.set("m", directMatchId);
    dest.searchParams.set("bg", params.get("bg") || "black");
    window.location.replace(dest.toString());
    return;
  }

  const cfg = window.KHELAR_KHATA_CONFIG || {};
  const workerBaseUrl = (cfg.workerBaseUrl || "").replace(/\/+$/, "");

  const matchesList = document.getElementById("matches-list");
  const emptyMatches = document.getElementById("empty-matches");
  const statusNote = document.getElementById("status-note");
  const errorMsg = document.getElementById("error-msg");
  const refreshBtn = document.getElementById("refresh-btn");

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

  function showError(msg) {
    errorMsg.textContent = msg;
    errorMsg.hidden = false;
  }

  function clearError() {
    errorMsg.hidden = true;
    errorMsg.textContent = "";
  }

  async function fetchMatches() {
    if (isLocalServerOrigin()) {
      const res = await fetch("/matches", { cache: "no-store" });
      if (!res.ok) throw new Error(`Local server error (${res.status})`);
      return await res.json();
    }

    if (!workerBaseUrl || workerBaseUrl.includes("YOUR-SUBDOMAIN")) {
      throw new Error("Remote Worker URL is not configured yet in config.js.");
    }

    const res = await fetch(`${workerBaseUrl}/matches`, {
      method: "GET",
      cache: "no-store"
    });

    if (!res.ok) {
      throw new Error(`Worker error (${res.status})`);
    }
    return await res.json();
  }

  function buildViewerUrl(matchId, blackBg) {
    const url = new URL("./overlay.html", window.location.href);
    url.searchParams.set("m", matchId);
    if (blackBg) {
      url.searchParams.set("bg", "black");
    }
    return url.toString();
  }

  function renderMatches(items) {
    matchesList.innerHTML = "";
    if (!Array.isArray(items) || items.length === 0) {
      emptyMatches.hidden = false;
      statusNote.textContent = "0 live matches right now";
      return;
    }

    emptyMatches.hidden = true;
    statusNote.textContent = `${items.length} live ${items.length === 1 ? "match" : "matches"} available — click any match to watch`;

    items.forEach((m, index) => {
      const serialNum = m.serial || (index + 1);
      const watchUrl = buildViewerUrl(m.matchId, true);
      const prismUrl = buildViewerUrl(m.matchId, false);

      const card = document.createElement("div");
      card.className = "match-item";

      const metaLink = document.createElement("a");
      metaLink.className = "match-meta match-click-area";
      metaLink.href = watchUrl;

      const title = document.createElement("div");
      title.className = "match-title";

      const serialBadge = document.createElement("span");
      serialBadge.className = "serial-badge";
      serialBadge.textContent = `#${serialNum}`;

      const dot = document.createElement("span");
      dot.className = "live-dot";

      const titleText = m.title || `${m.battingTeam || "Team A"} vs ${m.bowlingTeam || "Team B"}`;
      title.appendChild(serialBadge);
      title.appendChild(dot);
      title.appendChild(document.createTextNode(titleText));

      const sub = document.createElement("div");
      sub.className = "match-sub";
      const parts = [m.tournamentName || "Live Match", m.scoreSummary || ""].filter(Boolean);
      sub.textContent = parts.join(" • ");

      metaLink.appendChild(title);
      metaLink.appendChild(sub);

      const actions = document.createElement("div");
      actions.className = "match-actions";

      const watchBtn = document.createElement("a");
      watchBtn.className = "btn-primary";
      watchBtn.href = watchUrl;
      watchBtn.textContent = "Watch Live Score";

      const shareBtn = document.createElement("button");
      shareBtn.type = "button";
      shareBtn.className = "btn-secondary";
      shareBtn.textContent = "Copy Share Link";
      shareBtn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(watchUrl);
          shareBtn.textContent = "Link Copied!";
          setTimeout(() => { shareBtn.textContent = "Copy Share Link"; }, 1600);
        } catch {
          shareBtn.textContent = "Copy failed";
        }
      });

      const prismBtn = document.createElement("button");
      prismBtn.type = "button";
      prismBtn.className = "btn-ghost";
      prismBtn.textContent = "PRISM Link";
      prismBtn.title = "Transparent background overlay link for PRISM Live Studio";
      prismBtn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(prismUrl);
          prismBtn.textContent = "Copied!";
          setTimeout(() => { prismBtn.textContent = "PRISM Link"; }, 1600);
        } catch {
          prismBtn.textContent = "Copy failed";
        }
      });

      actions.appendChild(watchBtn);
      actions.appendChild(shareBtn);
      actions.appendChild(prismBtn);

      card.appendChild(metaLink);
      card.appendChild(actions);
      matchesList.appendChild(card);
    });
  }

  async function loadAndRender() {
    clearError();
    refreshBtn.disabled = true;
    try {
      const data = await fetchMatches();
      renderMatches(data.matches || []);
    } catch (err) {
      statusNote.textContent = "Could not load live matches";
      emptyMatches.hidden = true;
      showError(err.message || "Unable to fetch live matches.");
    } finally {
      refreshBtn.disabled = false;
    }
  }

  refreshBtn.addEventListener("click", loadAndRender);
  loadAndRender();
  setInterval(loadAndRender, 6000);
})();
