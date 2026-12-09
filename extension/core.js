export const MAX_BYTES = 256 * 1024;

export function parseMarkdown(text) {
  if (typeof text !== "string" || new TextEncoder().encode(text).length > MAX_BYTES) {
    throw new Error("Choose a Markdown file smaller than 256 KB.");
  }
  let title = "";
  const scenes = [];
  const names = new Set();
  for (const line of text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) throw new Error("Use plain scene text, without code fences.");
    if (line.startsWith("# ")) {
      if (title || scenes.length) throw new Error("Use one project heading at the beginning.");
      title = line.slice(2).trim();
      if (!title) throw new Error("The project heading needs a name.");
    } else if (line.startsWith("## ")) {
      if (!title) throw new Error("Start the file with # Project name.");
      const name = line.slice(3).trim();
      if (!name || names.has(name)) throw new Error("Give every scene a unique, nonempty heading.");
      names.add(name);
      scenes.push({ name, prompt: "", status: "pending" });
    } else if (scenes.length) {
      scenes.at(-1).prompt += `${line}\n`;
    } else if (line.trim()) {
      throw new Error("Put prompt text below a ## Scene heading.");
    }
  }
  if (!title || !scenes.length) throw new Error("Include # Project name and at least one ## Scene heading.");
  if (scenes.length > 100) throw new Error("Import at most 100 scenes per queue.");
  for (const scene of scenes) {
    scene.prompt = scene.prompt.trim();
    if (!scene.prompt || scene.prompt.length > 12000) {
      throw new Error(`Scene '${scene.name}' needs a prompt between 1 and 12,000 characters.`);
    }
  }
  return { version: 1, title, projectUrl: null, scenes };
}

export function projectUrl(value) {
  const url = new URL(value);
  if (url.origin !== "https://flow.google.com" || url.username || url.password || !/^\/project\/[a-zA-Z0-9-]+\/?$/.test(url.pathname)) {
    throw new Error("Open a Google Flow project in the active tab first.");
  }
  return url.origin + url.pathname.replace(/\/$/, "");
}

export function validateQueue(queue) {
  if (!queue || queue.version !== 1 || typeof queue.title !== "string" || !queue.title.trim()
      || !Array.isArray(queue.scenes) || !queue.scenes.length || queue.scenes.length > 100
      || !(queue.projectUrl === null || typeof queue.projectUrl === "string")) {
    throw new Error("Saved queue is invalid. Import the original Markdown again.");
  }
  if (queue.projectUrl !== null && projectUrl(queue.projectUrl) !== queue.projectUrl) {
    throw new Error("Saved project address is invalid.");
  }
  if (queue.creation !== undefined && (!queue.creation || !Number.isInteger(queue.creation.tabId)
      || queue.creation.tabId < 0 || !Number.isFinite(queue.creation.startedAt))) {
    throw new Error("Saved project creation state is invalid.");
  }
  const names = new Set();
  let foundPending = false;
  let reviewCount = 0;
  for (const scene of queue.scenes) {
    if (!scene || typeof scene.name !== "string" || !scene.name.trim() || names.has(scene.name)
        || typeof scene.prompt !== "string" || !scene.prompt.trim() || scene.prompt.length > 12000
        || !["pending", "review", "done"].includes(scene.status)) {
      throw new Error("Saved scene data is invalid. Import the original Markdown again.");
    }
    names.add(scene.name);
    if (scene.attemptId !== undefined && (typeof scene.attemptId !== "string" || !/^[a-f0-9-]{36}$/.test(scene.attemptId)
        || !Number.isFinite(scene.startedAt))) throw new Error("Saved generation attempt is invalid.");
    if (scene.status === "done" && (foundPending || reviewCount)) throw new Error("Saved scene order is invalid.");
    if (scene.status === "review") {
      if (foundPending || ++reviewCount > 1 || !queue.projectUrl) throw new Error("Saved submission state is invalid.");
    }
    if (scene.status === "pending") foundPending = true;
  }
  return queue;
}

export function nextIndex(queue) {
  validateQueue(queue);
  return queue.scenes.findIndex((scene) => scene.status !== "done");
}

export function reserveSubmission(queue, url) {
  const index = nextIndex(queue);
  if (index === -1) throw new Error("All scenes are complete.");
  if (queue.scenes[index].status !== "pending") throw new Error("Check the previous submission in Flow first.");
  const target = projectUrl(url);
  if (queue.projectUrl && queue.projectUrl !== target) throw new Error("Return to this queue's original Flow project.");
  const updated = structuredClone(queue);
  updated.projectUrl = target;
  updated.scenes[index].status = "review";
  updated.scenes[index].attemptId = crypto.randomUUID();
  updated.scenes[index].startedAt = Date.now();
  return updated;
}

export function resolveSubmission(queue, completed) {
  const index = nextIndex(queue);
  if (typeof completed !== "boolean" || index === -1 || queue.scenes[index].status !== "review") {
    throw new Error("There is no submission awaiting review.");
  }
  const updated = structuredClone(queue);
  updated.scenes[index].status = completed ? "done" : "pending";
  if (!completed) {
    delete updated.scenes[index].attemptId;
    delete updated.scenes[index].startedAt;
  }
  return updated;
}
