(() => {
  const EDITOR = '[role="textbox"][contenteditable="true"][aria-label="What do you want to create?"]';
  const GENERATE = 'button[type="submit"][aria-label="Start generation"]';
  let busy = false;
  let attempt = null;
  const compact = (text) => text.replace(/\s+/g, " ").trim();

  function imageKey(image) {
    try {
      const url = new URL(image.currentSrc || image.src, location.href);
      // Query strings can rotate without a new image; never use them as evidence of a new result.
      return ["https:", "blob:"].includes(url.protocol) ? url.origin + url.pathname : null;
    } catch { return null; }
  }

  function alerts() {
    return [...document.querySelectorAll('[role="alert"]')].filter(visible).map((el) => compact(el.textContent)).filter(Boolean);
  }

  function imageResult(prompt, baseline) {
    const matches = [];
    for (const image of document.querySelectorAll("img")) {
      const key = imageKey(image);
      if (!key || baseline.has(key) || !visible(image) || !image.complete || image.naturalWidth < 128 || image.naturalHeight < 128) continue;
      let card = image.parentElement;
      for (let depth = 0; card && depth < 7; depth++, card = card.parentElement) {
        if (card.querySelector(EDITOR) || card.querySelectorAll("img").length !== 1 || card.querySelector("video")) break;
        const parts = [...card.querySelectorAll("*")];
        if (parts.length > 200) break;
        if (!parts.some((part) => compact(part.textContent || "") === compact(prompt))) continue;
        const waiting = [...card.querySelectorAll('[role="progressbar"], [aria-busy="true"], mat-progress-spinner, mat-spinner')].some(visible);
        if (!waiting) matches.push(key);
        break;
      }
    }
    return [...new Set(matches)];
  }

  function generationStatus(message) {
    assertProject(message.projectUrl);
    if (!attempt || message.attemptId !== attempt.id || attempt.projectUrl !== message.projectUrl) {
      return { state: "unknown", message: "Generation tracking was lost or the Flow tab reloaded. Check the image manually; nothing will be resubmitted." };
    }
    if (attempt.state === "complete") return { state: "complete" };
    if (attempt.state !== "clicked") return { state: "unknown", message: "The Generate click was not confirmed. Inspect Flow before allowing a retry." };
    const newAlert = alerts().find((text) => !attempt.alerts.has(text));
    if (newAlert) return { state: "failed", message: `Flow displayed an alert: ${newAlert.slice(0, 200)}` };
    const matches = imageResult(attempt.prompt, attempt.baseline);
    if (matches.length > 1) return { state: "unknown", message: "Multiple new matching images appeared. Check x1 output and confirm this scene manually." };
    if (matches.length === 1 && matches[0] === attempt.candidate && Date.now() - attempt.candidateAt >= 1000) {
      attempt.state = "complete";
      return { state: "complete" };
    }
    if (matches[0] !== attempt.candidate) {
      attempt.candidate = matches[0];
      attempt.candidateAt = Date.now();
    }
    return { state: "waiting" };
  }

  function createProject(click = true) {
    if (location.pathname !== "/") throw new Error("Open Flow's home page before creating a project.");
    const buttons = [...document.querySelectorAll('button, [role="button"]')].filter(visible).filter((button) => {
      const label = compact(button.getAttribute("aria-label") || button.innerText).replace(/^(?:\+|add)\s*/i, "");
      return /^new project$/i.test(label);
    });
    if (buttons.length !== 1 || buttons[0].matches(":disabled") || buttons[0].getAttribute("aria-disabled") === "true") {
      throw new Error("Could not identify one enabled New project button. Save page diagnostics from Flow's home page.");
    }
    if (click) buttons[0].click();
    return { clicked: click };
  }

  function listProjects() {
    if (location.pathname !== "/") throw new Error("Open Flow home to load its project list.");
    const projects = new Map();
    for (const card of document.querySelectorAll("flow-project-card")) {
      const link = card.querySelector('a[aria-label="Open project"]');
      const path = link?.getAttribute("href");
      const name = compact(card.querySelector(".project-title-text")?.textContent || "");
      if (!path || !/^\/project\/[a-zA-Z0-9-]+\/?$/.test(path) || !name) continue;
      const url = location.origin + path.replace(/\/$/, "");
      projects.set(url, { name, url });
    }
    return [...projects.values()];
  }

  function visible(element) {
    return element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";
  }

  function projectMenu(expected) {
    assertProject(expected);
    const buttons = [...document.querySelectorAll('button[aria-label="More options"][aria-haspopup="menu"]')].filter(visible);
    if (buttons.length > 1) throw new Error("More than one More options menu is visible. No download was requested.");
    const button = buttons[0];
    return button && !button.matches(":disabled") && button.getAttribute("aria-disabled") !== "true" ? button : null;
  }

  async function downloadProject(message) {
    const menu = projectMenu(message.projectUrl);
    if (!menu) throw new Error("The project's More options button is not ready. No download was requested.");
    if (menu.getAttribute("aria-expanded") !== "true") menu.click();
    for (let poll = 0; poll < 50; poll++) {
      assertProject(message.projectUrl);
      const items = [...document.querySelectorAll('[role="menuitem"]')].filter(visible).filter((item) =>
        compact(item.querySelector(".label")?.textContent || item.getAttribute("aria-label") || "") === "Download project");
      if (items.length > 1) throw new Error("Multiple Download project controls are visible. No download was requested.");
      if (items.length === 1) {
        const item = items[0];
        if (item.matches(":disabled") || item.getAttribute("aria-disabled") === "true") {
          throw new Error("Flow has disabled Download project. No download was requested.");
        }
        item.click();
        return { requested: true };
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error("Download project did not appear. No download was requested. Save page diagnostics with the menu open.");
  }

  function onlyVisible(selector) {
    const found = [...document.querySelectorAll(selector)].filter(visible);
    if (found.length !== 1) throw new Error("Could not identify exactly one Flow editor and Generate button. Close dialogs and try again.");
    return found[0];
  }

  function assertProject(expected) {
    const actual = location.origin + location.pathname.replace(/\/$/, "");
    if (location.origin !== "https://flow.google.com" || !/^\/project\/[a-zA-Z0-9-]+\/?$/.test(location.pathname)
        || actual !== expected) throw new Error("The active Flow project changed. Nothing was submitted.");
  }

  const normalize = (text) => text.replace(/\r\n?/g, "\n").trim();

  async function submit(message) {
    if (typeof message.prompt !== "string" || !message.prompt.trim() || message.prompt.length > 12000) {
      throw new Error("Invalid scene prompt.");
    }
    assertProject(message.projectUrl);
    if (typeof message.attemptId !== "string" || !/^[a-f0-9-]{36}$/.test(message.attemptId)) throw new Error("Missing generation attempt ID. Reload the extension and Flow tab.");
    if (attempt?.id === message.attemptId) throw new Error("This generation was already attempted. Check its result instead of resubmitting.");
    const editor = onlyVisible(EDITOR);
    onlyVisible(GENERATE);
    // Never overwrite an existing draft or embedded reference.
    if (editor.innerText.trim() || editor.querySelector('img, [contenteditable="false"]')) {
      throw new Error("The Flow prompt is not empty. Save or clear its draft before sending this scene.");
    }
    editor.focus();
    const selection = window.getSelection();
    if (!selection) throw new Error("Could not focus Flow's prompt editor.");
    const range = document.createRange();
    range.selectNodeContents(editor);
    selection.removeAllRanges();
    selection.addRange(range);
    // shortcut: Chrome insertText preserves editor input behavior; replace if Flow stops accepting it.
    if (!document.execCommand("insertText", false, message.prompt)) {
      throw new Error("Flow did not accept prompt insertion. Nothing was submitted.");
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
    assertProject(message.projectUrl);
    if (!editor.isConnected || onlyVisible(EDITOR) !== editor || normalize(editor.innerText) !== normalize(message.prompt)) {
      throw new Error("Flow's prompt does not match the scene. Nothing was submitted.");
    }
    const button = onlyVisible(GENERATE);
    if (button.disabled || button.getAttribute("aria-disabled") === "true" || button.matches(":disabled")) {
      throw new Error("Flow's Generate button is disabled. Check the prompt and settings in Flow.");
    }
    attempt = {
      id: message.attemptId, projectUrl: message.projectUrl, prompt: message.prompt, state: "prepared",
      baseline: new Set([...document.querySelectorAll("img")].map(imageKey).filter(Boolean)),
      alerts: new Set(alerts()), candidate: undefined, candidateAt: 0
    };
    button.click();
    attempt.state = "clicked";
    return { clicked: true };
  }

  function diagnostics() {
    const controls = [...document.querySelectorAll('button, [role="textbox"], [role="radio"], [role="combobox"], [role="option"], [role="tab"], [role="progressbar"], [role="status"], [role="alert"], [aria-busy="true"]')]
      .filter(visible)
      .filter((element) => !/google account/i.test(element.getAttribute("aria-label") || ""))
      .slice(0, 200)
      .map((element) => ({
        tag: element.tagName.toLowerCase(),
        role: element.getAttribute("role"),
        label: element.getAttribute("aria-label"),
        text: element.getAttribute("role") === "textbox" ? "[prompt omitted]" : element.innerText.slice(0, 160),
        disabled: element.matches(":disabled") || element.getAttribute("aria-disabled") === "true",
        busy: element.getAttribute("aria-busy"),
        checked: element.getAttribute("aria-checked"),
        selected: element.getAttribute("aria-selected"),
        classes: String(element.className).slice(0, 250)
      }));
    const images = [...document.querySelectorAll("img")].filter(visible).slice(0, 60).map((img) => {
      const parents = [];
      let parent = img.parentElement;
      for (let depth = 0; parent && depth < 5; depth++, parent = parent.parentElement) {
        parents.push({ tag: parent.tagName.toLowerCase(), classes: String(parent.className).slice(0, 200),
          imageCount: parent.querySelectorAll("img").length,
          matchesCurrentPrompt: !!attempt && compact(parent.textContent || "").includes(compact(attempt.prompt)) });
      }
      return { loaded: img.complete, width: img.naturalWidth, height: img.naturalHeight, parents };
    });
    return { page: location.pathname.startsWith("/project/") ? "project" : "home", controls, images,
      tracking: attempt ? { state: attempt.state, matches: imageResult(attempt.prompt, attempt.baseline).length } : null };
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || !message || message.source !== "flow-scene-queue") return false;
    if (["diagnostics", "list-projects"].includes(message.action)) {
      try { respond({ ok: true, data: message.action === "list-projects" ? listProjects() : diagnostics() }); }
      catch (error) { respond({ ok: false, error: error.message }); }
      return false;
    }
    if (["status", "create-project", "check-create-project"].includes(message.action)) {
      try { respond({ ok: true, data: message.action === "status" ? generationStatus(message) : createProject(message.action === "create-project") }); }
      catch (error) { respond({ ok: false, error: error.message }); }
      return false;
    }
    if (message.action === "check-download") {
      try { respond({ ok: true, data: { ready: !!projectMenu(message.projectUrl) } }); }
      catch (error) { respond({ ok: false, error: error.message }); }
      return false;
    }
    if (!["submit", "download-project"].includes(message.action)) return false;
    if (busy) {
      respond({ ok: false, error: "A Flow action is already in progress. Check Flow before retrying." });
      return false;
    }
    busy = true;
    (message.action === "download-project" ? downloadProject(message) : submit(message))
      .then((data) => respond({ ok: true, data }))
      .catch((error) => respond({ ok: false, error: error.message }))
      .finally(() => { busy = false; });
    return true;
  });
})();
