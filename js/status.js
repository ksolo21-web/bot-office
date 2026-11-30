export async function loadStatus() {
  const primary = window.OFFICE_STATUS_URL || "status.json";
  const fallback = window.OFFICE_STATUS_FALLBACK || "status.json";
  const urls = [primary];
  if (fallback && fallback !== primary) urls.push(fallback);
  let lastErr;
  for (const base of urls) {
    try {
      const joiner = base.includes("?") ? "&" : "?";
      const res = await fetch(base + joiner + "ts=" + Date.now(), { cache: "no-store" });
      if (!res.ok) throw new Error("status " + res.status);
      const data = await res.json();
      if (data && data.files && data.files["status.json"] && data.files["status.json"].content) {
        return JSON.parse(data.files["status.json"].content);
      }
      return data;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error("status unavailable");
}

export function pollStatus(onData, everyMs) {
  const interval = everyMs ?? Number(window.OFFICE_STATUS_INTERVAL_MS) || 2000;
  let last = "";
  const tick = async () => {
    try {
      const data = await loadStatus();
      const key = JSON.stringify(data);
      if (key !== last) {
        last = key;
        onData(data);
      }
    } catch (err) {
      console.warn("status poll failed", err);
    }
  };
  tick();
  const timer = setInterval(tick, interval);
  return () => clearInterval(timer);
}
