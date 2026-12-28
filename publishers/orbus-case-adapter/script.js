export class CasePublisherApp {
  static SPECS_URL = new URL("./specs.json", import.meta.url);

  static async loadSpecs() {
    if (typeof fetch === "function" && typeof location !== "undefined") {
      const resp = await fetch(CasePublisherApp.SPECS_URL.href, { cache: "no-store" });
      if (!resp.ok) throw new Error(`Failed to fetch specs.json (${resp.status})`);
      return await resp.json();
    }
    const { readFile } = await import("node:fs/promises");
    return JSON.parse(await readFile(CasePublisherApp.SPECS_URL, "utf8"));
  }

  static async renderPage() {
    if (typeof document === "undefined") return;
    const list = document.getElementById("case-list");
    const notice = document.getElementById("adapter-notice");
    if (!list) return;
    try {
      const data = await CasePublisherApp.loadSpecs();
      if (notice && data.adapterNotice) notice.textContent = data.adapterNotice;
      list.innerHTML = data.cases
        .map(
          (c) => `
          <article class="card">
            <h3>${c.name} (<code>${c.id}</code>)</h3>
            <div class="kv"><strong>Exterior:</strong> ${c.exactLabels["Exterior Size Dimensions"]}</div>
            <div class="kv"><strong>Shipping Box:</strong> ${c.exactLabels["Shipping Dimensions"]}</div>
            <div class="kv"><strong>Interior:</strong> ${c.exactLabels["Interior Size Dimensions"]}</div>
            <div class="kv"><strong>Weight:</strong> ${c.exactLabels["Approximate Shipping Weight"]}</div>
            <div class="kv"><strong>Normalized (in):</strong> ${c.lengthIn}" L × ${c.widthIn}" W × ${c.heightIn}" H</div>
            <div class="kv"><strong>Sources:</strong> ${c.sourceUrls.map((u) => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`).join(", ")}</div>
            <div class="kv"><strong>Date:</strong> ${c.publishedDate}</div>
          </article>`
        )
        .join("");
    } catch (err) {
      list.textContent = `Could not load specs: ${err.message}`;
    }
  }

  static page = {
    async getCatalog() {
      const data = await CasePublisherApp.loadSpecs();
      return {
        publisherNetwork: data.publisherNetwork,
        adapterNotice: data.adapterNotice,
        retrievedDate: data.retrievedDate,
        retrievedAt: new Date().toISOString(),
        cases: data.cases,
      };
    },
  };
}

if (typeof document !== "undefined" && document.getElementById("case-list")) {
  CasePublisherApp.renderPage();
}
