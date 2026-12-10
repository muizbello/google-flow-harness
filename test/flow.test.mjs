import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";

const code = await readFile(new URL("../extension/flow.js", import.meta.url), "utf8");

function browser(options = {}) {
  let listener;
  let clicks = 0;
  let edits = 0;
  let menuClicks = 0;
  let downloads = 0;
  let menuOpen = !!options.menuOpen;
  let menuPolls = 0;
  let now = 1000;
  const images = [...(options.images || [])];
  const notices = [];
  const editor = {
    innerText: options.draft || "", isConnected: true,
    getClientRects: () => [1], focus() {},
    querySelector: () => options.reference ? {} : null
  };
  const button = {
    disabled: !!options.disabled, getClientRects: () => [1],
    getAttribute: () => null, matches: () => false,
    click() { clicks++; if (options.createdPath) location.pathname = options.createdPath; },
    innerText: "add New project"
  };
  const location = { origin: "https://flow.google.com", pathname: options.home ? "/" : "/project/abc-123", href: "https://flow.google.com/project/abc-123" };
  const more = {
    getClientRects: () => options.hiddenMenu ? [] : [1],
    matches: () => !!options.disabledMenu,
    getAttribute: (name) => name === "aria-expanded" ? String(menuOpen) : null,
    click() {
      menuClicks++;
      menuOpen = true;
      if (options.navigateOnMenu) location.pathname = "/project/other";
    }
  };
  const download = {
    getClientRects: () => options.hiddenDownload ? [] : [1],
    matches: () => !!options.disabledDownload,
    getAttribute: (name) => name === "aria-disabled" && options.ariaDisabledDownload ? "true" : null,
    querySelector: () => ({ textContent: " Download project " }),
    click() { downloads++; }
  };
  const unrelated = { ...download, querySelector: () => ({ textContent: "Delete project" }),
    click() { assert.fail("An unrelated menu action must never be clicked"); } };
  const context = {
    document: {
      querySelectorAll(selector) {
        if (selector === 'button[aria-label="More options"][aria-haspopup="menu"]') return options.noMenu ? [] : options.duplicateMenu ? [more, more] : [more];
        if (selector === '[role="menuitem"]') {
          if (!menuOpen || menuPolls++ < (options.menuDelay || 0)) return [];
          return options.noDownload ? [unrelated] : options.duplicateDownload ? [download, download, unrelated] : [unrelated, download];
        }
        if (selector === "flow-project-card") return options.projects || [];
        if (selector.startsWith('[role="textbox"]')) return options.duplicate ? [editor, editor] : [editor];
        if (selector === "img") return images;
        if (selector === '[role="alert"]') return notices;
        if (selector === 'button, [role="button"]') return options.noCreate ? [] : options.duplicateCreate ? [button, button] : [button];
        return selector.startsWith('button[type="submit"]') ? [button] : [];
      },
      createRange: () => ({ selectNodeContents() {} }),
      execCommand(command, ui, text) {
        assert.equal(command, "insertText");
        edits++;
        if (options.insertionFails) return false;
        editor.innerText = options.mismatch ? "Different text" : text;
        if (options.navigate) location.pathname = "/project/other";
        return true;
      }
    },
    window: { getSelection: () => ({ removeAllRanges() {}, addRange() {} }) },
    getComputedStyle: () => ({ visibility: "visible" }),
    location,
    URL, Date: { now: () => now },
    chrome: { runtime: { id: "test", onMessage: { addListener(fn) { listener = fn; } } } },
    setTimeout: (fn) => setTimeout(fn, 0)
  };
  vm.runInNewContext(code, context);
  return {
    send: (extra = {}) => new Promise((resolve) => listener({ source: "flow-scene-queue", action: "submit", prompt: "A beach.", projectUrl: "https://flow.google.com/project/abc-123", attemptId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", ...extra }, { id: "test" }, resolve)),
    clicks: () => clicks, edits: () => edits, menuClicks: () => menuClicks, downloads: () => downloads,
    images, notices, tick: () => { now += 1100; }
  };
}

test("download readiness is read-only and one request clicks the native export once", async () => {
  for (const options of [{}, { menuOpen: true }, { menuDelay: 2 }]) {
    const page = browser(options);
    const ready = await page.send({ action: "check-download" });
    assert.equal(ready.data.ready, true);
    assert.equal(page.menuClicks(), 0);
    assert.equal(page.downloads(), 0);
    const result = await page.send({ action: "download-project" });
    assert.equal(result.ok, true);
    assert.equal(result.data.requested, true);
    assert.equal(result.data.completed, undefined);
    assert.equal(page.menuClicks(), options.menuOpen ? 0 : 1);
    assert.equal(page.downloads(), 1);
    assert.equal(page.clicks(), 0);
    assert.equal(page.edits(), 0);
  }
});

test("downloads stop on unavailable or ambiguous controls and changed projects", async () => {
  for (const options of [{ home: true }, { noMenu: true }, { hiddenMenu: true }, { disabledMenu: true },
    { duplicateMenu: true }, { noDownload: true }, { hiddenDownload: true }, { disabledDownload: true },
    { ariaDisabledDownload: true }, { duplicateDownload: true }, { navigateOnMenu: true }]) {
    const page = browser(options);
    const result = await page.send({ action: "download-project" });
    assert.equal(result.ok, false, JSON.stringify(options));
    assert.ok(result.error);
    assert.equal(page.downloads(), 0);
    assert.equal(page.clicks(), 0);
  }
  const page = browser();
  assert.equal((await page.send({ action: "download-project", projectUrl: "https://flow.google.com/project/wrong" })).ok, false);
  assert.equal(page.menuClicks(), 0);
});

test("concurrent download requests cannot click twice or submit a generation", async () => {
  const page = browser({ menuDelay: 2 });
  const results = await Promise.all([page.send({ action: "download-project" }), page.send({ action: "download-project" }), page.send()]);
  assert.equal(results.filter((result) => result.ok).length, 1);
  assert.equal(page.downloads(), 1);
  assert.equal(page.clicks(), 0);
});

test("lists loaded named project cards, deduplicates URLs and ignores unsafe links", async () => {
  const card = (path, name) => ({ querySelector: (selector) => selector.startsWith("a[")
    ? { getAttribute: () => path } : { textContent: name } });
  const projects = [card("/project/a", " First "), card("/project/a/", "First"),
    card("/project/b", "First"), card("https://example.com/project/c", "External"),
    card("//example.com/project/c", "External"), card("javascript:alert(1)", "Script"),
    card("/project/c?token=secret", "Query"), card("/project/d", " ")];
  const page = browser({ home: true, projects });
  const reply = await page.send({ action: "list-projects" });
  assert.equal(reply.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(reply.data)), [
    { name: "First", url: "https://flow.google.com/project/a" },
    { name: "First", url: "https://flow.google.com/project/b" }
  ]);
  assert.equal(page.clicks(), 0);
  assert.equal(page.edits(), 0);
  assert.equal((await browser({ projects }).send({ action: "list-projects" })).ok, false);
});

test("inserts the exact prompt before clicking once, without claiming completion", async () => {
  const page = browser();
  const result = await page.send();
  assert.equal(result.ok, true);
  assert.equal(result.data.clicked, true);
  assert.equal(result.data.completed, undefined);
  assert.equal(page.edits(), 1);
  assert.equal(page.clicks(), 1);
});

function image(prompt = "A beach.", path = "new", options = {}) {
  const img = { currentSrc: `https://media.example/${path}`, complete: true, naturalWidth: 512, naturalHeight: 512, getClientRects: () => [1], ...options };
  img.parentElement = {
    querySelector: () => null,
    querySelectorAll(selector) {
      if (selector === "img") return [img];
      if (selector === "*") return [{ textContent: prompt }];
      return options.pending ? [{ getClientRects: () => [1] }] : [];
    }
  };
  return img;
}

test("only a new, loaded, matching prompt image stable across polls completes an attempt", async () => {
  const page = browser();
  await page.send();
  page.images.push(image());
  assert.equal((await page.send({ action: "status" })).data.state, "waiting");
  page.tick();
  assert.equal((await page.send({ action: "status" })).data.state, "complete");
  assert.equal(page.clicks(), 1);
});

test("existing images and rotating signed query strings never count as new results", async () => {
  const existing = image("A beach.", "existing?signature=old");
  const page = browser({ images: [existing] });
  await page.send();
  existing.currentSrc = "https://media.example/existing?signature=new";
  await page.send({ action: "status" });
  page.tick();
  assert.equal((await page.send({ action: "status" })).data.state, "waiting");
});

test("unrelated, unloaded and visibly pending images never complete a scene", async () => {
  for (const result of [image("Another prompt"), image("A beach.", "new", { complete: false }), image("A beach.", "new", { pending: true })]) {
    const page = browser();
    await page.send();
    page.images.push(result);
    await page.send({ action: "status" });
    page.tick();
    assert.equal((await page.send({ action: "status" })).data.state, "waiting");
  }
});

test("multiple matching outputs and new alerts stop automatic advancement", async () => {
  const page = browser();
  await page.send();
  page.images.push(image(), image("A beach.", "second"));
  assert.equal((await page.send({ action: "status" })).data.state, "unknown");
  page.notices.push({ textContent: "Generation failed", getClientRects: () => [1] });
  assert.equal((await page.send({ action: "status" })).data.state, "failed");
});

test("lost tracking or wrong attempt ID never implies success", async () => {
  const page = browser();
  assert.equal((await page.send({ action: "status" })).data.state, "unknown");
  await page.send();
  assert.equal((await page.send({ action: "status", attemptId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb" })).data.state, "unknown");
});

test("project creation only clicks one unambiguous home-page control", async () => {
  const home = browser({ home: true });
  assert.equal((await home.send({ action: "check-create-project" })).ok, true);
  assert.equal(home.clicks(), 0);
  assert.equal((await home.send({ action: "create-project" })).ok, true);
  assert.equal(home.clicks(), 1);
  for (const options of [{}, { home: true, noCreate: true }, { home: true, duplicateCreate: true }]) {
    const page = browser(options);
    assert.equal((await page.send({ action: "create-project" })).ok, false);
    assert.equal(page.clicks(), 0);
  }
});

test("the same attempt cannot be clicked a second time even after the first call finishes", async () => {
  const page = browser();
  await page.send();
  await new Promise(setImmediate);
  assert.equal((await page.send()).ok, false);
  assert.equal(page.clicks(), 1);
});

test("does not overwrite a draft or embedded reference", async () => {
  for (const options of [{ draft: "Keep this text" }, { reference: true }]) {
    const page = browser(options);
    assert.equal((await page.send()).ok, false);
    assert.equal(page.edits(), 0);
    assert.equal(page.clicks(), 0);
  }
});

test("never clicks after a disabled button, failed insertion, mismatch, navigation or ambiguous selector", async () => {
  for (const options of [{ disabled: true }, { insertionFails: true }, { mismatch: true }, { navigate: true }, { duplicate: true }]) {
    const page = browser(options);
    assert.equal((await page.send()).ok, false);
    assert.equal(page.clicks(), 0);
  }
});

test("rejects mismatched projects and invalid prompt payloads before editing", async () => {
  for (const message of [{ projectUrl: "https://flow.google.com/project/other" }, { prompt: "" }, { prompt: {} }, { prompt: "x".repeat(12001) }]) {
    const page = browser();
    assert.equal((await page.send(message)).ok, false);
    assert.equal(page.edits(), 0);
    assert.equal(page.clicks(), 0);
  }
});

test("simultaneous submissions produce only one click", async () => {
  const page = browser();
  const results = await Promise.all([page.send(), page.send()]);
  assert.equal(results.filter((result) => result.ok).length, 1);
  assert.equal(page.clicks(), 1);
});
