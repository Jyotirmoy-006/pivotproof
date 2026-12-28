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
      const doorway = data.venue?.doorway || {};
      const corridor = data.venue?.corridor || {};
      const fmt = (v) => (v == null ? "Unknown (not published)" : `${v}"`);
      const missing = (data.missingDimensions || [])
        .map((m) => {
          const ep = m.endpoints ? ` — measure: ${m.endpoints.a} to ${m.endpoints.b}` : "";
          return `<li><strong>${m.label}:</strong> ${m.reason}${ep}</li>`;
        })
        .join("");
      const sources = (data.sources || [])
        .map((s) => `<li><strong>${s.historical ? "[HISTORICAL] " : "[CURRENT] "}</strong>${s.title} (${s.date}) — <a href="${s.url}" target="_blank" rel="noopener">${s.url}</a></li>`)
        .join("");
      box.innerHTML = `
        <div class="kv"><strong>Contract:</strong> ${data.contract}</div>
        <div class="kv"><strong>Record type:</strong> ${data.recordType}</div>
        <div class="kv"><strong>Record label:</strong> ${data.historicalLabel}</div>
        <div class="kv"><strong>Retrieved:</strong> ${data.retrievedDate}</div>
        <div class="kv"><strong>Doorway (${doorway.label || "documented"}):</strong> ${fmt(doorway.widthIn)} × ${fmt(doorway.heightIn)}</div>
        <div class="kv"><strong>Corridor W1 (approach):</strong> ${fmt(corridor.approachWidthIn)}</div>
        <div class="kv"><strong>Corridor W2 (post-doorway / turning):</strong> ${fmt(corridor.afterWidthIn)}</div>
        <div class="kv"><strong>Ceiling height:</strong> ${fmt(corridor.ceilingHeightIn)}</div>
        <div class="missing-box">
          <strong>Missing Route Dimensions (explicit null — never inferred):</strong>
          <ul>${missing || "<li>None listed.</li>"}</ul>
        </div>
        <h3>Source Documents</h3>
        <ul>${sources || "<li>No source URLs provided.</li>"}</ul>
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
        adapterNotice: data.adapterNotice,
        historical: data.historical,
        recordType: data.recordType,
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
