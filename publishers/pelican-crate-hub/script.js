export class PelicanCrateApp {
  static CATALOG_URL = new URL("./crate-catalog.json", import.meta.url);

  static async loadCatalog() {
    if (typeof fetch === "function" && typeof location !== "undefined") {
      const resp = await fetch(PelicanCrateApp.CATALOG_URL.href, { cache: "no-store" });
      if (!resp.ok) throw new Error(`Failed to fetch crate-catalog.json (${resp.status})`);
      return await resp.json();
    }
    const { readFile } = await import("node:fs/promises");
    return JSON.parse(await readFile(PelicanCrateApp.CATALOG_URL, "utf8"));
  }

  static async renderPage() {
    if (typeof document === "undefined") return;
    const list = document.getElementById("crate-list");
    const notice = document.getElementById("adapter-notice");
    if (!list) return;
    try {
      const data = await PelicanCrateApp.loadCatalog();
      if (notice && data.adapterNotice) notice.textContent = data.adapterNotice;
      list.innerHTML = data.cases
        .map(
          (c) => `
          <article class="card">
            <h3>${c.name} (<code>${c.id}</code>)</h3>
            <div class="kv"><strong>Record Type:</strong> ${c.recordType || "unknown"}</div>
            <div class="kv"><strong>Length (in):</strong> ${c.lengthIn ?? "OMITTED / UNKNOWN"}</div>
            <div class="kv"><strong>Width (in):</strong> ${c.widthIn ?? "OMITTED / UNKNOWN"}</div>
            <div class="kv"><strong>Height / Depth (in):</strong> ${c.heightIn ?? "OMITTED / UNKNOWN"}</div>
            <div class="kv"><strong>Weight:</strong> ${c.weightLbs != null ? `${c.weightLbs} lbs` : "UNKNOWN"}</div>
            <div class="kv"><strong>Source:</strong> ${(c.sourceUrls || []).join(", ") || "N/A"}</div>
            <div class="kv"><strong>Retrieved / Date:</strong> ${c.retrievedDate || c.publishedDate || "N/A"}</div>
          </article>`
        )
        .join("");
    } catch (err) {
      list.textContent = `Could not load catalog: ${err.message}`;
    }
  }

  static page = {
    async listCrates() {
      const data = await PelicanCrateApp.loadCatalog();
      return {
        contract: data.contract,
        publisher: data.publisher,
        adapterNotice: data.adapterNotice,
        retrievedDate: data.retrievedDate,
        retrievedAt: new Date().toISOString(),
        cases: data.cases,
      };
    },
  };
}

if (typeof document !== "undefined" && document.getElementById("crate-list")) {
  PelicanCrateApp.renderPage();
}
