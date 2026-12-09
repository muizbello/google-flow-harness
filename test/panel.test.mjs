import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";
import * as core from "../extension/core.js";
import { runQueue } from "../extension/runner.js";

const source = (await readFile(new URL("../extension/panel.js", import.meta.url), "utf8")).replace(/^import .*;\r?\n/gm, "");
const markdown = "# Film\n## First\nA beach.\n## Second\nA boat.";

async function panel(options = {}) {
  let saved = Object.hasOwn(options, "saved") ? options.saved : core.parseMarkdown(markdown);
  let sends = 0;
  let locked = false;
  let paused = false;
  let creates = 0;
  const opened = [];
  let tabUrl = options.home ? "https://flow.google.com/" : "https://flow.google.com/project/abc-123";
  const elements = new Map();
  const element = () => ({
    dataset: {}, handlers: {}, checked: true, files: [], children: [],
    addEventListener(event, fn) { this.handlers[event] = fn; },
    append(...children) { this.children.push(...children); },
    replaceChildren() { this.children = []; }
  });
  const get = (id) => {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  };
  const context = {
    ...core,
    runQueue,
    document: { getElementById: get, createElement: element },
    window: { confirm: () => true },
    navigator: { locks: { async request(name, settings, work) {
      if (locked) return work(null);
      locked = true;
      try { return await work({}); } finally { locked = false; }
    } } },
    chrome: {
      storage: {
        local: {
          async get() { return { queue: structuredClone(saved), pauseRequested: paused }; },
          async set(value) {
            if (options.failSave) throw new Error("Storage unavailable");
            if (value.queue) saved = structuredClone(value.queue);
            if (value.pauseRequested !== undefined) paused = value.pauseRequested;
          }
        },
        onChanged: { addListener() {} }
      },
      tabs: {
        async create(settings) { opened.push(settings); },
        async query() { return [{ id: 1, url: tabUrl }]; },
        async get() { return { id: 1, url: tabUrl }; },
        async sendMessage(id, message) {
          if (message.action === "list-projects") return { ok: true, data: options.projects || [] };
          if (message.action === "check-create-project") return options.noCreate ? { ok: false, error: "New project button missing" } : { ok: true };
          if (message.action === "create-project") {
            assert.equal(saved.creation.tabId, 1);
            creates++;
            tabUrl = "https://flow.google.com/project/new-project";
            if (options.loseCreateReply) throw new Error("Navigation lost the reply");
            return { ok: true, data: { clicked: true } };
          }
          if (message.action === "status") return { ok: true, data: { state: "complete" } };
          assert.equal(saved.scenes.find((scene) => scene.attemptId === message.attemptId).status, "review", "reserve must be durable before contacting Flow");
          sends++;
          if (options.failTransport) throw new Error("Disconnected");
          return { ok: true, data: { clicked: true } };
        }
      }
    },
    URL, Blob, setTimeout
  };
  vm.runInNewContext(source, context);
  await new Promise(setImmediate);
  return {
    get, sends: () => sends, saved: () => saved, creates: () => creates, opened,
    click: (id) => get(id).handlers.click(),
    async import() {
      get("file").files = [{ name: "scenes.md", size: markdown.length, text: async () => markdown }];
      await get("file").handlers.change();
    }
  };
}

test("project picker opens only a loaded project without rebinding the saved queue", async () => {
  const saved = core.reserveSubmission(core.parseMarkdown(markdown), "https://flow.google.com/project/original");
  const projects = [{ name: "<b>First</b>", url: "https://flow.google.com/project/selected" }];
  const app = await panel({ home: true, projects, saved });
  await app.click("open-project");
  assert.equal(app.opened.length, 0);
  await app.click("load-projects");
  assert.equal(app.get("project-picker").children[1].textContent, "<b>First</b>");
  app.get("project-picker").value = "https://example.com/project/selected";
  await app.click("open-project");
  assert.equal(app.opened.length, 0);
  app.get("project-picker").value = projects[0].url;
  await app.click("open-project");
  assert.equal(app.opened[0].url, projects[0].url);
  assert.equal(app.opened[0].active, true);
  assert.deepEqual(app.saved(), saved);
  assert.equal(app.sends(), 0);
  assert.equal(app.get("settings").checked, false);
});

test("project picker rejects invalid lists and remains disabled for an empty list", async () => {
  for (const projects of [[], {}, [{ name: "Bad", url: "https://example.com/project/a" }], [{ name: "", url: "https://flow.google.com/project/a" }]]) {
    const app = await panel({ home: true, projects });
    await app.click("load-projects");
    assert.equal(app.get("project-picker").disabled, true);
    assert.equal(app.get("open-project").disabled, true);
    assert.equal(app.opened.length, 0);
  }
});

test("panel saves review state before contacting Flow and never advances from a click reply", async () => {
  const app = await panel();
  await app.click("send");
  assert.equal(app.sends(), 1);
  assert.equal(app.saved().scenes[0].status, "review");
  assert.equal(app.get("send").disabled, true);
  await app.click("send");
  assert.equal(app.sends(), 1);
  await app.click("done");
  assert.equal(app.saved().scenes[0].status, "done");
  assert.equal(app.saved().scenes[1].status, "pending");
});

test("a storage failure prevents any generation request", async () => {
  const app = await panel({ failSave: true });
  await app.click("send");
  assert.equal(app.sends(), 0);
  assert.equal(app.saved().scenes[0].status, "pending");
  assert.match(app.get("message").textContent, /Storage unavailable/);
});

test("a lost reply leaves the scene reserved, and only explicit retry clears it", async () => {
  const app = await panel({ failTransport: true });
  await app.click("send");
  assert.equal(app.saved().scenes[0].status, "review");
  await app.click("send");
  assert.equal(app.sends(), 1);
  await app.click("retry");
  assert.equal(app.saved().scenes[0].status, "pending");
});

test("corrupt saved data does not prevent importing a replacement queue", async () => {
  const app = await panel({ saved: { version: -1 } });
  assert.equal(app.get("send").disabled, true);
  await app.import();
  assert.equal(app.saved().version, 1);
  assert.equal(app.saved().scenes.length, 2);
  assert.equal(app.get("settings").checked, false);
});

test("simultaneous panel clicks send only once", async () => {
  const app = await panel();
  await Promise.all([app.click("send"), app.click("send")]);
  assert.equal(app.sends(), 1);
});

test("Run queue connects the panel to sequential tracked submissions", async () => {
  const app = await panel();
  await app.click("run");
  assert.equal(app.sends(), 2);
  assert.deepEqual(app.saved().scenes.map((scene) => scene.status), ["done", "done"]);
  assert.equal(app.get("run").disabled, true);
});

test("project creation is reserved, reconciles a lost reply, and binds the new project", async () => {
  const app = await panel({ home: true, loseCreateReply: true });
  await app.click("create");
  assert.equal(app.creates(), 1);
  assert.equal(app.saved().projectUrl, "https://flow.google.com/project/new-project");
  assert.equal(app.saved().creation, undefined);
  assert.equal(app.get("settings").checked, false);
  await app.click("create");
  assert.equal(app.creates(), 1);
});

test("a missing creation control fails before reserving or clicking", async () => {
  const app = await panel({ home: true, noCreate: true });
  await app.click("create");
  assert.equal(app.saved().creation, undefined);
  assert.equal(app.creates(), 0);
});
