// Mounts the official Open Agentic Web browser runtime on Boreal Compute Grid.
import { BorealProvider } from "./script.js";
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
    dt.textContent = label;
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
  static GREETING = "I am the Boreal Compute Grid capacity agent. Ask me for minimal-disclosure GPU slot tokens for window 2027-01-15T14:00Z/2h, check my snapshot version and authorization state, or test a simulated demo hold.";

  static DIALOGS = {
    lock_demo_hold: {
      title: "Place simulated GPU demo hold?",
      sentence: "This places a simulated local hold on one opaque slot token. No real compute is reserved or charged.",
      confirm: "Place simulated hold",
      decline: "Do not hold",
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
        ? "Assistant ready — connect OpenRouter (free tier) or add your BYOK key in AI model settings below."
        : "Assistant connected to Boreal Compute Grid.";
      if (!needsKey) AssistantMount.greet();
      return booted.engine;
    } catch (error) {
      status.textContent = "Assistant could not load. You can still inspect snapshots and fault toggles above.";
      console.error("Boreal assistant startup failed", error);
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
      const check = BorealProvider.checkDemoHold(items[0].arguments || {});
      if (!check.ok) throw new Error(check.reason);
      const confirmed = await new Promise((resolve) => {
        const { dialog, confirmBtn, declineBtn } = buildConfirmDialog(
          AssistantMount.DIALOGS[items[0].action],
          [
            ["Job", check.job_id],
            ["Opaque Slot", check.slot_token],
            ["Window", check.window_id],
            ["Snapshot Version", check.snapshot_version],
          ]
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
