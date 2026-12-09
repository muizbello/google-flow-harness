import { MAX_BYTES, parseMarkdown, projectUrl, validateQueue, nextIndex, reserveSubmission, resolveSubmission } from "./core.js";
import { runQueue } from "./runner.js";

const el = (id) => document.getElementById(id);
let busy = false;
let projects = [];

async function readQueue() {
  const { queue } = await chrome.storage.local.get("queue");
  return queue === undefined ? null : validateQueue(queue);
}

function notice(text, error = false) {
  el("message").textContent = text;
  el("message").dataset.error = String(error);
}

async function render() {
  let queue = null;
  try { queue = await readQueue(); }
  catch (error) { notice(error.message, true); }
  el("scenes").replaceChildren();
  el("title").textContent = queue?.title || "No scenes imported";
  el("progress").textContent = queue ? `${queue.scenes.filter((s) => s.status === "done").length} of ${queue.scenes.length} scenes complete` : "Choose a Markdown file to begin.";
  el("project").textContent = queue?.projectUrl ? "Linked to one Flow project. Return to that project to resume." : "Create a project from Flow home or use your open project.";
  for (const scene of queue?.scenes || []) {
    const item = document.createElement("li");
    item.dataset.status = scene.status;
    const details = document.createElement("details");
    const heading = document.createElement("summary");
    heading.textContent = scene.name;
    const prompt = document.createElement("pre");
    prompt.textContent = scene.prompt;
    const status = document.createElement("small");
    status.textContent = { pending: "Queued", review: "Check result in Flow", done: "Complete" }[scene.status];
    details.append(heading, prompt);
    item.append(details, status);
    el("scenes").append(item);
  }
  const index = queue ? nextIndex(queue) : -1;
  const review = index !== -1 && queue.scenes[index].status === "review";
  el("review").hidden = !review;
  el("send").disabled = busy || index === -1 || review || !el("settings").checked;
  el("run").disabled = busy || index === -1 || !el("settings").checked;
  el("create").disabled = busy || !queue || !!queue.projectUrl;
  el("settings").disabled = busy;
  el("load-projects").disabled = busy;
  el("project-picker").disabled = busy || !projects.length;
  el("open-project").disabled = busy || !projects.some((project) => project.url === el("project-picker").value);
  el("download-project").disabled = el("open-project").disabled;
  for (const id of ["file", "done", "retry"]) el(id).disabled = busy;
}

async function activeTab(requireProject = true) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url || new URL(tab.url).origin !== "https://flow.google.com") {
    throw new Error("Select your Google Flow tab first.");
  }
  if (requireProject) projectUrl(tab.url);
  return tab;
}

async function askFlow(tab, action, extra = {}) {
  let reply;
  try {
    reply = await chrome.tabs.sendMessage(tab.id, { source: "flow-scene-queue", action, ...extra });
  } catch {
    throw new Error("Could not reach Flow. Refresh its tab after installing the extension. Check any pending generation before retrying.");
  }
  if (!reply?.ok) throw new Error(reply?.error || "Flow returned no confirmation. Check its page before retrying.");
  return reply.data;
}

async function action(work) {
  if (busy) return;
  busy = true;
  try {
    // One writer across side panels; reserve before any potentially charged click.
    await navigator.locks.request("flow-scene-queue", { ifAvailable: true }, async (lock) => {
      if (!lock) throw new Error("Another extension panel is working. Wait for it to finish.");
      await render();
      await work();
    });
  } catch (error) {
    notice(error.message, true);
  } finally {
    busy = false;
    await render().catch((error) => notice(error.message, true));
  }
}

el("load-projects").addEventListener("click", () => action(async () => {
  projects = [];
  el("project-picker").replaceChildren();
  const data = await askFlow(await activeTab(false), "list-projects");
  if (!Array.isArray(data)) throw new Error("Flow returned an invalid project list. Refresh Flow and try again.");
  projects = data.map((project) => {
    if (!project || typeof project.name !== "string" || !project.name.trim()) throw new Error("Flow returned a project without a name.");
    return { name: project.name, url: projectUrl(project.url) };
  });
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = projects.length ? "Choose a project" : "No projects loaded";
  el("project-picker").append(placeholder);
  for (const project of projects) {
    const option = document.createElement("option");
    option.value = project.url;
    option.textContent = project.name;
    el("project-picker").append(option);
  }
  el("project-picker").value = "";
  notice(`Loaded ${projects.length} projects. Scroll Flow home to load more, then refresh this list.`);
}));

el("project-picker").addEventListener("change", () => render().catch((error) => notice(error.message, true)));
el("open-project").addEventListener("click", () => action(async () => {
  const selected = projects.find((project) => project.url === el("project-picker").value);
  if (!selected) throw new Error("Select a loaded project first.");
  await chrome.tabs.create({ url: projectUrl(selected.url), active: true });
  el("settings").checked = false;
  notice(`Opened ${selected.name} in a new tab. The saved scene queue has not been changed.`);
}));

el("download-project").addEventListener("click", () => action(async () => {
  const selected = projects.find((project) => project.url === el("project-picker").value);
  if (!selected) throw new Error("Select a loaded project first.");
  const url = projectUrl(selected.url);
  const tab = await chrome.tabs.create({ url, active: true });
  el("settings").checked = false;
  notice(`Opening ${selected.name} for download. Keep the panel and new tab open.`);
  let ready = false;
  for (let poll = 0; poll < 30; poll++) {
    const current = await chrome.tabs.get(tab.id);
    if (current.status === "complete") {
      if (projectUrl(current.url) !== url) throw new Error("The download tab changed projects. No download was requested.");
      let reply;
      try {
        reply = await chrome.tabs.sendMessage(tab.id, { source: "flow-scene-queue", action: "check-download", projectUrl: url });
      } catch {
        // Only this read-only readiness check can retry while the content script loads.
        reply = null;
      }
      if (reply && !reply.ok) throw new Error(reply.error || "Could not check Flow's download controls.");
      if (reply?.data?.ready === true) { ready = true; break; }
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (!ready) throw new Error("Flow's download controls did not become ready. No download was requested. Check the new tab and your sign-in.");
  let result;
  try { result = await askFlow(tab, "download-project", { projectUrl: url }); }
  catch (error) { throw new Error(`${error.message} Check Chrome's downloads before retrying; no automatic retry will be sent.`); }
  if (result?.requested !== true) throw new Error("The download request was not confirmed. Check Chrome's downloads before retrying.");
  notice(`Download requested for ${selected.name}. Check Chrome's downloads for progress and completion. Keep the Flow tab open while it prepares the file.`);
}));

el("file").addEventListener("change", () => action(async () => {
  const file = el("file").files[0];
  if (!file) return;
  if (file.size > MAX_BYTES || !/\.(md|markdown)$/i.test(file.name)) throw new Error("Choose a .md or .markdown file smaller than 256 KB.");
  const queue = parseMarkdown(await file.text());
  const { queue: saved } = await chrome.storage.local.get("queue");
  if (saved && !window.confirm("Replace the saved queue? Any unfinished Flow generation will remain in Flow; this queue's progress will be discarded.")) return;
  await chrome.storage.local.set({ queue });
  el("settings").checked = false;
  notice(`Imported ${queue.scenes.length} scenes. Create or open the intended project in Flow.`);
}));

el("send").addEventListener("click", () => action(async () => {
  if (!el("settings").checked) throw new Error("Check image mode and output settings in Flow first.");
  const queue = await readQueue();
  if (!queue) throw new Error("Import a scene file first.");
  const tab = await activeTab();
  const reserved = reserveSubmission(queue, tab.url);
  const scene = reserved.scenes[nextIndex(reserved)];
  await chrome.storage.local.set({ queue: reserved });
  await askFlow(tab, "submit", { projectUrl: reserved.projectUrl, prompt: scene.prompt, attemptId: scene.attemptId });
  notice("Generate was clicked. Wait for the image in Flow, then mark this scene complete.");
}));

el("run").addEventListener("click", () => action(async () => {
  if (!el("settings").checked) throw new Error("Check image mode, x1 output, tile details and clear-prompt settings first.");
  const tab = await activeTab();
  await chrome.storage.local.set({ pauseRequested: false });
  const outcome = await runQueue({
    url: tab.url,
    load: readQueue,
    save: (queue) => chrome.storage.local.set({ queue }),
    paused: async () => !!(await chrome.storage.local.get("pauseRequested")).pauseRequested,
    submit: (scene, url) => askFlow(tab, "submit", { projectUrl: url, prompt: scene.prompt, attemptId: scene.attemptId }),
    inspect: (attemptId, url) => askFlow(tab, "status", { projectUrl: url, attemptId }),
    now: Date.now,
    wait: () => new Promise((resolve) => setTimeout(resolve, 1000)),
    progress: (text) => notice(text)
  });
  notice(outcome === "complete" ? "All scenes are complete." : "Queue paused. An already submitted generation may still finish in Flow.");
}));

el("pause").addEventListener("click", async () => {
  try {
    await chrome.storage.local.set({ pauseRequested: true });
    notice("Pause requested. An already submitted generation is not cancelled.");
  } catch (error) { notice(`Could not save the pause request: ${error.message}`, true); }
});

el("create").addEventListener("click", () => action(async () => {
  let queue = await readQueue();
  if (!queue || queue.projectUrl || queue.scenes.some((scene) => scene.status !== "pending")) throw new Error("Import a fresh queue before creating its project.");
  if (!queue.creation) {
    const tab = await activeTab(false);
    if (new URL(tab.url).pathname !== "/") throw new Error("Open Flow home in the active tab, then click Create project.");
    await askFlow(tab, "check-create-project");
    queue = { ...queue, creation: { tabId: tab.id, startedAt: Date.now() } };
    await chrome.storage.local.set({ queue });
    try { await askFlow(tab, "create-project"); }
    catch (error) { notice(`${error.message} Checking whether the project opened; no second click will be sent.`, true); }
  }
  notice("Waiting for the new project to open…");
  for (let poll = 0; poll < 30; poll++) {
    const tab = await chrome.tabs.get(queue.creation.tabId);
    let url = null;
    try { url = projectUrl(tab.url); }
    catch { /* The creation page is not yet a project. */ }
    if (url) {
      queue.projectUrl = url;
      delete queue.creation;
      await chrome.storage.local.set({ queue });
      el("settings").checked = false;
      notice("Project created and linked. Check image settings, Show tile details and Clear prompt on submit, then run the queue. Rename the project in Flow if desired.");
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("Project creation was not confirmed. Check Flow and finish any creation dialog. Click Create project again to recheck the same tab without creating a duplicate.");
}));

async function resolve(completed) {
  const queue = await readQueue();
  const tab = await activeTab();
  if (!queue || projectUrl(tab.url) !== queue.projectUrl) throw new Error("Return to this queue's original Flow project to check its result.");
  if (!completed && !window.confirm("Only retry if you checked that Flow did not start this generation. A retry can spend credits again. Allow retry?")) return;
  await chrome.storage.local.set({ queue: resolveSubmission(queue, completed) });
  notice(completed ? "Scene marked complete. Send the next scene when ready." : "Retry enabled. Clear any remaining prompt in Flow before sending again.");
}

el("done").addEventListener("click", () => action(() => resolve(true)));
el("retry").addEventListener("click", () => action(() => resolve(false)));
el("settings").addEventListener("change", () => render().catch((error) => notice(error.message, true)));
el("diagnostics").addEventListener("click", async () => {
  try {
    const data = await askFlow(await activeTab(false), "diagnostics");
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "flow-page-diagnostics.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notice("Diagnostics saved. Review visible labels before sharing the file.");
  } catch (error) { notice(error.message, true); }
});
chrome.storage.onChanged.addListener(() => render().catch((error) => notice(error.message, true)));
render().catch((error) => notice(error.message, true));
