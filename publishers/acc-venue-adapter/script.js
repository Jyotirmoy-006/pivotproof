export class VenuePublisherApp {
  static SPECS_URL = new URL("./venue-specs.json", import.meta.url);

  static async loadSpecs() {
    if (typeof fetch === "function" && typeof location !== "undefined") {
      const resp = await fetch(VenuePublisherApp.SPECS_URL.href, { cache: "no-store" });
      if (!resp.ok) throw new Error(`Failed to fetch venue-specs.json (${resp.status})`);
      return await resp.json();
    }
    const { readFile } = await import("node:fs/promises");
    return JSON.parse(await readFile(VenuePublisherApp.SPECS_URL, "utf8"));
  }

  static async renderPage() {
    if (typeof document === "undefined") return;
    const box = document.getElementById("venue-facts");
    const notice = document.getElementById("adapter-notice");
    if (!box) return;
    try {
      const data = await VenuePublisherApp.loadSpecs();
      if (notice && data.adapterNotice) notice.textContent = data.adapterNotice;
      const dims = Object.entries(data.venue.exactPublishedDimensions)
        .map(([k, v]) => `<div class="kv"><strong>${k}:</strong> ${v}</div>`)
        .join("");
      const missing = data.missingDimensions
        .map((m) => `<li><strong>${m.label}:</strong> ${m.reason}</li>`)
        .join("");
      const sources = data.sources
        .map((s) => `<li><strong>${s.historical ? "[HISTORICAL] " : ""}</strong>${s.title} (${s.date}) — <a href="${s.url}" target="_blank" rel="noopener">${s.url}</a></li>`)
        .join("");
      box.innerHTML = `
        <div class="kv"><strong>Historical Status:</strong> ${data.historicalLabel}</div>
        <div class="kv"><strong>Loading Dock:</strong> ${data.venue.loadingDockAddress}</div>
        ${dims}
        <div class="missing-box">
          <strong>Documented Missing Route Dimensions (Not Published — Never Inferred):</strong>
          <ul>${missing}</ul>
        </div>
        <h3>Source Documents</h3>
        <ul>${sources}</ul>
      `;
    } catch (err) {
      box.textContent = `Could not load venue specs: ${err.message}`;
    }
  }

  static page = {
    async getVenueFacts() {
      const data = await VenuePublisherApp.loadSpecs();
      return {
        contract: data.contract,
        publisherNetwork: data.publisherNetwork,
        recordType: data.recordType,
        adapterNotice: data.adapterNotice,
        historical: data.historical,
        historicalLabel: data.historicalLabel,
        retrievedDate: data.retrievedDate,
        retrievedAt: new Date().toISOString(),
        sources: data.sources,
        venue: data.venue,
        missingDimensions: data.missingDimensions,
        nonClaims: data.nonClaims,
      };
    },
  };
}

if (typeof document !== "undefined" && document.getElementById("venue-facts")) {
  VenuePublisherApp.renderPage();
}
