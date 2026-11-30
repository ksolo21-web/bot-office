import { BOTS, TEAM, STATES, BOT_BY_ID } from "./config.js";

function teamColor(id) {
  return TEAM[BOT_BY_ID[id].team].color;
}

function fmtTime(iso) {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Detroit" });
  } catch {
    return "";
  }
}

export function createHud({ onSelect, onFilter }) {
  const roster = document.getElementById("roster");
  const feed = document.getElementById("feed");
  const inspector = document.getElementById("inspector");
  const filters = document.getElementById("filters");

  filters.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-filter]");
    if (!btn) return;
    for (const b of filters.querySelectorAll("button")) b.classList.toggle("on", b === btn);
    onFilter(btn.dataset.filter);
  });

  roster.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-id]");
    if (chip) onSelect(chip.dataset.id);
  });

  function renderRoster(status, selected, filter) {
    roster.innerHTML = "";
    const list = BOTS.filter((b) => {
      if (filter === "all") return true;
      if (filter === "havenline") return b.team === "havenline" || b.team === "lead";
      if (filter === "oakx") return b.team === "oakx" || b.team === "compliance";
      if (filter === "compliance") return b.team === "compliance";
      return true;
    });
    for (const b of list) {
      const rec = (status.bots && status.bots[b.id]) || {};
      const st = rec.state || "idle";
      const meta = STATES[st] || STATES.idle;
      const el = document.createElement("div");
      el.className = "chip" + (selected === b.id ? " on" : "");
      el.dataset.id = b.id;
      el.innerHTML = `
        <img src="${b.portrait}" alt="" />
        <div>
          <div class="nm" style="color:${TEAM[b.team].color}">${b.name} <span class="rl">· ${b.role}</span></div>
          <div class="st"><b style="color:${meta.chip}">${meta.label}</b> · ${escapeHtml(rec.task || "—")}</div>
        </div>`;
      roster.appendChild(el);
    }
  }

  function renderFeed(status) {
    feed.innerHTML = "";
    const items = (status.feed || []).slice().sort((a, b) => (a.t < b.t ? 1 : -1));
    for (const item of items) {
      const bot = BOT_BY_ID[item.bot];
      const el = document.createElement("div");
      el.className = "feed-item";
      const color = bot ? TEAM[bot.team].color : "#8aa0b8";
      el.innerHTML = `
        <div class="sw" style="background:${color}"></div>
        <div>
          <div><span class="who">${bot ? bot.name : item.bot}</span><span class="when">${fmtTime(item.t)}</span></div>
          <div class="msg">${escapeHtml(item.text || "")}</div>
        </div>`;
      feed.appendChild(el);
    }
  }

  function renderInspector(id, status) {
    if (!id) {
      inspector.classList.remove("open");
      inspector.innerHTML = "";
      return;
    }
    const b = BOT_BY_ID[id];
    const rec = (status.bots && status.bots[id]) || {};
    const st = rec.state || "idle";
    const meta = STATES[st] || STATES.idle;
    inspector.classList.add("open");
    inspector.style.setProperty("--accent", TEAM[b.team].color);
    inspector.innerHTML = `
      <button class="close" type="button" aria-label="Close">×</button>
      <div class="hero">
        <img src="${b.portrait}" alt="${b.name}" />
        <div>
          <div class="name">${b.name}</div>
          <div class="role">${b.role}</div>
          <div class="state"><b style="color:${meta.chip}">${meta.label}</b></div>
          <div class="rl" style="margin-top:6px;color:var(--muted);font-size:11px">Meshy ${b.meshy}</div>
        </div>
      </div>
      <div class="task">${escapeHtml(rec.task || "No current task")}</div>`;
    inspector.querySelector(".close").onclick = () => onSelect(null);
  }

  return { renderRoster, renderFeed, renderInspector };
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export { teamColor };
