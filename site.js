// Mounts the official Open Agentic Web browser runtime on Three Green Lights, Two GPUs.
import { AuditorApp } from "./script.js";
import { ChatFollow } from "./chat-follow.js";

function buildConfirmDialog(cfg, fields) {
  const dialog = document.createElement("dialog");
  dialog.className = "assistant-review";

  const heading = document.createElement("h2");
  heading.textContent = cfg.title;
  const sentence = document.createElement("p");
  sentence.textContent = cfg.sentence;

  const dl = document.createElement("dl");
  for (const [label, value] of fields) {
    const dt = document.createElement("dt");
    dt.textContent = String(label);
    const dd = document.createElement("dd");
    dd.textContent = String(value);
    dl.append(dt, dd);
  }

  const confirmBtn = document.createElement("button");
  confirmBtn.type = "button";
  confirmBtn.value = "confirm";
  confirmBtn.textContent = cfg.confirm;

  const declineBtn = document.createElement("button");
  declineBtn.type = "button";
  declineBtn.value = "decline";
  declineBtn.className = "assistant-decline";
  declineBtn.textContent = cfg.decline;

  dialog.append(heading, sentence, dl, confirmBtn, declineBtn);
  return { dialog, confirmBtn, declineBtn };
}

export class AssistantMount {
  static GREETING = "I am the Joint Commitment Auditor for Three Green Lights, Two GPUs. Ask me to audit the live cross-origin snapshots from Aurora GPU Pod and Boreal Compute Grid, relax Kernel Bench to PCIe and re-verify, or replay any offline fail-closed fault scenario.";

  static DIALOGS = {
    propose_batch_dispatch: {
      title: "Dispatch simulated verified GPU batch?",
      sentence: "This confirms the verified 1-to-1 job allocation below. It is completely simulated: no real GPUs are booked or billed.",
      confirm: "Confirm simulated dispatch",
      decline: "Cancel dispatch",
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
      ChatFollow.start(document.querySelector("#agent-app"));
      const needsKey = AssistantMount.needsKey(booted.engine);
      status.textContent = needsKey
        ? "Live cross-origin auditor & offline replay lab above work immediately with no key. For LLM chat & partner agent delegation, open ⚙ AI model settings → Connect with OpenRouter (free tier) or paste a BYOK key."
        : "Open Agentic Web assistant connected.";
      if (!needsKey) AssistantMount.greet();
      return booted.engine;
    } catch (error) {
      status.textContent = "Assistant runtime could not load. The deterministic matcher, Hall witness graph, and verifier above remain functional.";
      console.error("Commitment auditor assistant startup failed", error);
      return null;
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
    const pageOrigin = new URL(document.URL).origin;
    const own = items.length === 1 && items[0].origin === pageOrigin;
    if (own && Object.hasOwn(AssistantMount.DIALOGS, items[0].action)) {
      const check = AuditorApp.checkBatchDispatch(items[0].arguments || {});
      if (!check.ok) throw new Error(check.reason);
      const confirmed = await new Promise((resolve) => {
        const fields = [
          ["Batch", check.batch_name],
          ["Window", check.window_id],
          ["Verifier", "VERIFIED FEASIBLE"],
          ...Object.entries(check.assignment || {}),
        ];
        const { dialog, confirmBtn, declineBtn } = buildConfirmDialog(
          AssistantMount.DIALOGS[items[0].action],
          fields
        );
        confirmBtn.addEventListener("click", () => dialog.close("confirm"));
        declineBtn.addEventListener("click", () => dialog.close("decline"));
        dialog.addEventListener("close", () => {
          dialog.remove();
          resolve(dialog.returnValue === "confirm");
        });
        document.body.append(dialog);
        dialog.showModal();
      });
      document.querySelector("#ns-input")?.focus();
      return confirmed;
    }
    return AssistantMount.defaultReview(items);
  }

  static async consent(info) {
    return AssistantMount.defaultConsent(info);
  }
}

if (typeof window !== "undefined") {
  await AssistantMount.start();
}
