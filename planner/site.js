import { RoutePlannerApp } from "./state.js";
import { DEPLOYMENT_CONFIG } from "./deployment-config.js";

export class AssistantMount {
  static GREETING =
    "I coordinate your bulky-delivery route check using the Cognizant Open Agentic Web protocol. Click 'Verify Peers via Cognizant Protocol' or ask me to fetch Orbus case dimensions and historical Albany Capital Center facts (each peer opens a consent card before contact).";

  static DIALOGS = {
    reset_route_state: {
      title: "Reset peer records and measurements?",
      sentence:
        "This clears consented peer provenance, trace evidence, and any entered tabletop corridor measurements back to initial defaults.",
      confirm: "Reset route state",
      decline: "Keep current records",
    },
  };

  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      AssistantMount.engine = booted.engine;
      AssistantMount.defaultReview = booted.engine.onActionConfirm;
      booted.engine.onActionConfirm = AssistantMount.review;
      AssistantMount.defaultConsent = booted.engine.onConsent;
      booted.engine.onConsent = AssistantMount.consent;

      // Capture real browser-side peer execution & consent evidence from the runtime TraceBus
      booted.engine.trace.addEventListener("event", ({ detail: evt }) => {
        if (!evt || evt.phase === "update") return;
        const k = String(evt.kind || "");
        if (k === "model_call" && evt.phase === "end") {
          const isRealByok = Boolean(evt.verifiedReal && booted.engine.byokKey && booted.engine.byokKey !== "demo");
          RoutePlannerApp.state.inferenceMode = isRealByok
            ? {
                kind: "real-model-byok",
                label: `Real Model Inference (BYOK via ${evt.routerHost || "external router"}, model: ${evt.respModel || evt.model})`,
              }
            : {
                kind: "deterministic-local-router",
                label: `Deterministic Local Router (${evt.routerHost || DEPLOYMENT_CONFIG.routerHost}, model: ${evt.model || DEPLOYMENT_CONFIG.routerModel} — no neural LLM inference)`,
              };
        }
        if (
          ["remote_fetch", "consent", "tool", "model_call", "action_catalog", "compile"].some((p) =>
            k.includes(p)
          ) ||
          evt.peerOrigin ||
          evt.tool
        ) {
          RoutePlannerApp.recordTraceEvent({
            eventType: `${evt.kind}:${evt.phase}`,
            origin: evt.origin || "",
            peerOrigin: evt.peerOrigin || evt.url || "",
            tool: evt.tool || "",
            status: evt.status || evt.decision || "",
            detail: evt.resultPreview || evt.network || evt.model || evt.error || "",
          });
        }
      });

      AssistantMount.syncInferenceBadge(booted.engine);

      const needsKey = AssistantMount.needsKey(booted.engine);
      if (status) {
        status.textContent = needsKey
          ? "Assistant needs your AI provider key. Add it in AI model settings below."
          : "Cognizant browser runtime active (publisher-funded deterministic local router; BYOK supported in AI model settings).";
      }
      if (!needsKey) {
        AssistantMount.greet();
      }
      return booted.engine;
    } catch (error) {
      if (status) {
        status.textContent = "The assistant could not load. You can still use the planner controls directly.";
      }
      console.error("Assistant startup failed", error);
      return null;
    }
  }

  static syncInferenceBadge(engine) {
    const hasByok = Boolean(engine.byokKey && engine.byokKey !== "demo");
    RoutePlannerApp.state.inferenceMode = hasByok
      ? {
          kind: "real-model-byok",
          label: `Real Model Inference (BYOK active: ${engine.modelOverride || "visitor-selected model"})`,
        }
      : {
          kind: "deterministic-local-router",
          label: `Deterministic Local Router (${DEPLOYMENT_CONFIG.routerHost}, ${DEPLOYMENT_CONFIG.routerModel} — no neural LLM inference)`,
        };
    RoutePlannerApp.notify();
  }

  /**
   * Bind an external Case Supplier network URL onto the Cognizant runtime's
   * `external_case_supplier` symbolic link slot, clearing any remembered session
   * consent or localStorage link cache so visitor consent is freshly reviewed.
   */
  static bindExternalSupplierLink(rawUrl) {
    const engine = AssistantMount.engine;
    if (!engine?.top?.network) return;
    const net = engine.top.network;
    const key = `nsdeploy-link-v1::${engine.top.base}::${net.name}::external_case_supplier`;
    try {
      localStorage.removeItem(key);
    } catch {}
    if (rawUrl) {
      net.setLink("external_case_supplier", rawUrl);
      try {
        const origin = new URL(rawUrl).origin;
        engine.consent.delete(origin);
      } catch {}
    } else if (net.links) {
      delete net.links.external_case_supplier;
    }
  }

  static needsKey(engine) {
    return !engine.mockLLM && !engine.publisherFundedLLM && (!engine.byokKey || engine.byokKey === "demo");
  }

  static greet() {
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) first.textContent = AssistantMount.GREETING;
  }

  static async review(items) {
    let confirmed = false;
    const pageOrigin = new URL(document.URL).origin;
    if (items.length > 1) {
      for (const item of items) {
        if (item.origin === pageOrigin && Object.hasOwn(AssistantMount.DIALOGS, item.action)) {
          throw new Error(
            `Nothing ran. "${AssistantMount.DIALOGS[item.action].confirm}" needs its own confirmation.`
          );
        }
      }
    }
    const own = items.length === 1 && items[0].origin === pageOrigin;
    if (own && Object.hasOwn(AssistantMount.DIALOGS, items[0].action)) {
      const content = AssistantMount.dialogContent(items[0]);
      confirmed = await new Promise(AssistantMount.openDialog.bind(null, content));
    } else {
      confirmed = await AssistantMount.defaultReview(items);
    }
    AssistantMount.keepFocusInChat();
    return confirmed;
  }

  static async consent(info) {
    RoutePlannerApp.recordTraceEvent({
      eventType: "consent_prompted",
      peerOrigin: info.peerOrigin,
      tool: info.peerLabel,
      status: "waiting_for_visitor",
      detail: info.requestText || "",
    });
    const answer = AssistantMount.defaultConsent(info);
    AssistantMount.mirrorConsentAtConnectionPoint(info);
    AssistantMount.focusConsentCard();
    const decision = await answer;
    AssistantMount.clearMirroredConsent();
    RoutePlannerApp.recordTraceEvent({
      eventType: "consent_decision",
      peerOrigin: info.peerOrigin,
      tool: info.peerLabel,
      status: decision,
      detail:
        decision === "decline"
          ? "Visitor declined contact — zero requests sent to peer."
          : "Visitor approved cross-origin peer fetch and browser execution.",
    });
    AssistantMount.keepFocusInChat();
    return decision;
  }

  static mirrorConsentAtConnectionPoint(info) {
    const host = document.getElementById("supplier-consent-host");
    if (!host) return;
    const cards = document.querySelectorAll("#ns-msgs .ns-consent");
    const card = cards[cards.length - 1];
    if (!card) return;

    const btns = [...card.querySelectorAll("button")];
    const wrap = document.createElement("div");
    wrap.className = "live-consent-card";
    wrap.setAttribute("role", "group");
    wrap.setAttribute("aria-label", `Consent required for ${info.peerLabel || info.peerOrigin}`);

    const title = document.createElement("div");
    title.style.fontWeight = "800";
    title.style.color = "#0f766e";
    title.textContent = `Supplier / Peer Consent Required: ${info.peerLabel || info.peerOrigin}`;

    const meta = document.createElement("div");
    meta.style.marginTop = "4px";
    meta.style.color = "#334155";
    meta.textContent = `Origin: ${info.peerOrigin || ""} — ${info.requestText || "Allow this request?"}`;

    const actions = document.createElement("div");
    actions.className = "live-consent-actions";
    for (const origBtn of btns) {
      const mirrorBtn = document.createElement("button");
      mirrorBtn.type = "button";
      const label = origBtn.textContent.trim();
      mirrorBtn.textContent = label;
      mirrorBtn.className = /allow/i.test(label) ? "btn-mini teal-mini" : "btn-mini";
      mirrorBtn.addEventListener("click", () => {
        origBtn.click();
      });
      actions.appendChild(mirrorBtn);
    }

    wrap.append(title, meta, actions);
    host.replaceChildren(wrap);
  }

  static clearMirroredConsent() {
    const host = document.getElementById("supplier-consent-host");
    if (host) host.replaceChildren();
  }

  static focusConsentCard() {
    const cards = document.querySelectorAll("#ns-msgs .ns-consent");
    const card = cards[cards.length - 1];
    const title = card ? card.querySelector(".ns-consent-title") : null;
    if (!title) return;
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", title.textContent);
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest("#agent-app")) return;
    title.tabIndex = -1;
    title.focus();
  }

  static dialogContent(item) {
    return {
      ...AssistantMount.DIALOGS[item.action],
      details: RoutePlannerApp.page.checkReset(),
      exact: `${item.action} on ${item.origin} (${item.effect})\n${JSON.stringify(item.arguments, null, 2)}`,
    };
  }

  static openDialog(content, resolve) {
    const dialog = document.createElement("dialog");
    dialog.className = "assistant-review";
    dialog.setAttribute("aria-labelledby", "assistant-review-title");
    const heading = document.createElement("h2");
    heading.id = "assistant-review-title";
    heading.textContent = content.title;
    const sentence = document.createElement("p");
    sentence.textContent = content.sentence;
    const actions = document.createElement("div");
    actions.className = "assistant-review-actions";
    const decline = document.createElement("button");
    decline.type = "button";
    decline.className = "secondary";
    decline.textContent = content.decline;
    const confirm = document.createElement("button");
    confirm.type = "button";
    confirm.className = "primary";
    confirm.textContent = content.confirm;
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(ok);
    };
    decline.addEventListener("click", () => finish(false));
    confirm.addEventListener("click", () => finish(true));
    dialog.addEventListener("cancel", (e) => {
      e.preventDefault();
      finish(false);
    });
    actions.append(decline, confirm);
    dialog.append(heading, sentence, actions);
    document.body.append(dialog);
    dialog.showModal();
    heading.tabIndex = -1;
    heading.focus();
  }

  static keepFocusInChat() {
    const input = document.querySelector("#ns-input");
    if (input && !document.activeElement?.closest("input, select, button, textarea")) {
      input.focus();
    }
  }
}

if (typeof document !== "undefined" && document.querySelector("#agent-app")) {
  AssistantMount.start();
}
