# PivotProof — Devpost Copy & < 2-Minute Narration Script

---

## 1. Devpost Submission Copy

### Project Name
**PivotProof — Bulky-Delivery Route Planner**

### Tagline
Deterministic rigid-body delivery route verification and "show me what to measure" guidance over the Cognizant Open Agentic Web.

### Live Public URLs (Cognizant Open Agentic Web)
- **Main Route Planner:** https://pivotproof-planner-nu.vercel.app
- **Orbus OCF Case Adapter (Team-Operated):** https://pivotproof-orbus.vercel.app/orbus_case_adapter
- **Albany Capital Center Venue Adapter (Historical 2023 — Team-Operated):** https://pivotproof-acc.vercel.app/acc_venue_adapter
- **External 3rd Case Publisher (Pelican Crate Hub, Contract `pivotproof-case-supplier/v1`):** https://pivotproof-pelican.vercel.app/pelican_crate_hub
- **Deterministic Route Router (`pivotproof/deterministic-route-router-v1`):** https://pivotproof-router.vercel.app
- **Source Repository:** https://github.com/Jyotirmoy-006/pivotproof

### Inspiration
An exhibitor's delivery coordinator rarely gets a clean blueprint on move-in day. They receive a freight case spec sheet from one vendor, a historical venue PDF listing a loading doorway but omitting corridor widths after the door, and a narrow 90-degree turn nobody measured yet. Standard fit calculators refuse to run until every hallway width is typed in, or silently fail without proving why. PivotProof answers two concrete questions: **can this upright rigid rectangular case pass the route cleanly**, and **which single missing measurement changes the verdict?**

### What It Does
1. **Cross-Origin Cognizant Peer Composition:** From `https://pivotproof-planner-nu.vercel.app`, the coordinator reviews explicit Cognizant browser consent cards before contacting separately hosted Case Supplier (`pivotproof-orbus.vercel.app`), Historical Venue (`pivotproof-acc.vercel.app`), or any unfamiliar contract-compliant 3rd supplier (`pivotproof-pelican.vercel.app`) by URL — with zero planner or router code changes. Declining consent or losing a peer purges stale data and leaves dependent checks `UNRESOLVED`.
2. **Deterministic Doorway & Right-Angle Turn Verification:** Evaluates doorway clearance separately from the complete 90-degree turn. Uses adaptive continuous swept verification (anti-tunneling between poses) paired with an independent analytical corner-lock lower bound (`46.93"` necessary vs. `46.94"` planner-verified sufficient for an Orbus OCF `51"×39"×24"` crate at `W1=46"` with `0.5"` tolerance) to distinguish `DEMONSTRATED`, `OBSTRUCTION_PROVED`, and `UNRESOLVED`.
3. **Uncertainty-Aware Coordinator Decision ("Remeasure This Span"):** Instead of trusting a single point number, PivotProof evaluates the stated observation interval at full outward precision and across the supported corridor domain (`1"–600"`). Borderline intervals spanning `46.93"`–`46.94"` surface **`Remeasure this span`** while keeping midpoint replay active; tightening the reading cleanly with a `1:12` scale ruler upgrades the decision to **`Demonstrated across stated interval`**.
4. **Camera-Optional Tabletop AR + 2D Co-Registered Fallback:** Supports live webcam 4-corner planar marker tracking on the tabletop plane alongside a clearly labeled synthetic `47.04"` fixed-wall frame, manual ruler scale conversion (`1:10`, `1:12`, `1:16` in `in`/`cm`), and an always-visible 2D engineering blueprint.

### How We Built It
- **Agentic Web Protocol (`MVP Profile 0.3` / `nsdeploy` Browser Runtime):** Pure declarative HOCON/JSON networks compiled to static bundles with CORS headers, `sandbox-worker.js` CSP, action bridges (`bridge/bridge-actions.js`), visitor consent gates, and `website_*` local/bridge tool schemas.
- **Deterministic Geometry & Planner (`planner/`):** Zero-dependency ES modules for `SE(2)` continuous swept clearance, analytical corner-lock bounds, exact BigInt decimal outward interval endpoints, SVG engineering blueprint, 3D/AR canvas viewer, and 4-corner planar homography tracker.
- **Portable Five-Origin Deployment (`scripts/apply_deployment.mjs`, `scripts/deploy_vercel.mjs`):** Single JSON config propagates origins across manifests, compiled networks, `links.json`, bridge `CALLERS`, client config, and router discovery. Supports both the publisher-funded deterministic OpenAI-compatible router (`pivotproof-router.vercel.app`) and visitor BYOK models via `⚙ AI model settings`.

### Verification & Honest Scope Boundaries
- **34/34 automated tests passing**, including a real 5-service HTTPS socket rehearsal and production zero-loopback audit.
- **4/4 live sites passing Cognizant Stage 1 `check_site.mjs` and `check_partner.mjs`** over public Vercel HTTPS (`P2` live router verification included).
- **Honest Limits Disclosed:** Published venue figures cite the historical April 2023 Lucky Leaf Expo / Albany Capital Center manual (omitting corridor turns cleanly without inventing values); live webcam physical marker accuracy and human first-attempt usability trials remain unverified pending physical hardware studies.

---

## 2. Entrant-Narrated Demo Script (Under 2 Minutes | ~245 Words | ~1m 45s)

**[0:00–0:15 | Open `https://pivotproof-planner-nu.vercel.app`]**
> "Hi, I'm Jyotirmoy. Imagine coordinating freight move-in for an expo booth. Your exhibitor shipping case has published dimensions, and the venue's 2023 exhibitor manual lists the doorway—but never lists the corridor width after the turn. PivotProof helps you verify what actually clears, and shows the exact span you need to measure."

**[0:15–0:40 | Click `Verify Peers via Cognizant Protocol` -> click `Allow` on both consent cards]**
> "First, PivotProof connects to two separately hosted Cognizant Open Agentic Web peers—an Orbus case adapter and the historical 2023 Albany Capital Center adapter—each gated by browser consent. Notice immediately: the documented 114-by-92-inch doorway clears cleanly, while the complete modeled turn stays `UNRESOLVED` because corridors W1 and W2 are genuinely missing from the manual. We never guess missing walls."

**[0:40–1:10 | Click `Open Tabletop Scenario` -> `Open Labeled Example (AR Frame — No Camera)` -> `Sample 1: Mark Fixed Wall on Example Frame`]**
> "Opening our tabletop scenario with W1 set to 46 inches highlights the controlling A-to-B span and computes a planner-verified threshold of 46.94 inches. Using our clearly labeled camera-optional synthetic frame on the tabletop plane, picking that fixed wall produces 47.18 inches plus-or-minus 0.29 inches. Because the interval straddles the 46.93-inch corner-lock boundary, PivotProof says **Remeasure this span**—while letting you scrub the midpoint path replay."

**[1:10–1:40 | Click `Sample 2: Apply Example Ruler Refinement (1:12)` -> click `Play Replay`, then briefly paste/fill `https://pivotproof-pelican.vercel.app/pelican_crate_hub` -> `Connect & Fetch`]**
> "Refining that exact same wall with a 3.92-inch ruler reading at 1-to-12 scale narrows the interval to 46.98 through 47.10 inches—contained inside our first reading—flipping the decision to **Demonstrated across stated interval** with continuous anti-tunneling replay. Finally, because this runs on the open `pivotproof-case-supplier/v1` contract, you can paste a third independent publisher URL at runtime, review fresh consent, and recompute immediately with zero planner code changes. Thanks!"
