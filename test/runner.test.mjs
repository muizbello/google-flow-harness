import test from "node:test";
import assert from "node:assert/strict";
import { parseMarkdown, reserveSubmission } from "../extension/core.js";
import { runQueue } from "../extension/runner.js";

function setup(options = {}) {
  let queue = options.queue || parseMarkdown("# Film\n## One\nA beach.\n## Two\nA boat.");
  let submits = 0;
  let inspections = 0;
  let paused = false;
  let time = Date.now();
  const io = {
    url: "https://flow.google.com/project/abc-123",
    load: async () => structuredClone(queue),
    save: async (value) => { if (options.failSave) throw new Error("Save failed"); queue = structuredClone(value); },
    paused: async () => paused,
    submit: async (scene) => {
      assert.equal(queue.scenes.find((s) => s.attemptId === scene.attemptId).status, "review");
      submits++;
      if (options.pauseOnSubmit) paused = true;
      if (options.failSend) throw new Error("Reply lost");
    },
    inspect: async () => {
      inspections++;
      return options.result || { state: "complete" };
    },
    wait: async () => { time += 600001; },
    now: () => time,
    progress() {}
  };
  return { io, queue: () => queue, submits: () => submits, inspections: () => inspections, resume: () => { paused = false; } };
}

test("automatic runner submits in sequence and saves each result", async () => {
  const run = setup();
  assert.equal(await runQueue(run.io), "complete");
  assert.equal(run.submits(), 2);
  assert.deepEqual(run.queue().scenes.map((s) => s.status), ["done", "done"]);
});

test("unknown and failed outcomes never submit the next scene", async () => {
  for (const result of [{ state: "unknown", message: "Tracking lost" }, { state: "failed", message: "Generation failed" }, {}]) {
    const run = setup({ result });
    await assert.rejects(runQueue(run.io));
    assert.equal(run.submits(), 1);
    assert.equal(run.queue().scenes[0].status, "review");
    assert.equal(run.queue().scenes[1].status, "pending");
  }
});

test("timeout preserves the charged attempt for manual review", async () => {
  const run = setup({ result: { state: "waiting" } });
  await assert.rejects(runQueue(run.io), /10 minutes/);
  assert.equal(run.submits(), 1);
  assert.equal(run.queue().scenes[0].status, "review");
});

test("pause leaves in-flight work reserved and resume inspects it without repeating it", async () => {
  const run = setup({ pauseOnSubmit: true });
  assert.equal(await runQueue(run.io), "paused");
  assert.equal(run.submits(), 1);
  assert.equal(run.inspections(), 0);
  run.resume();
  assert.equal(await runQueue(run.io), "paused");
  assert.equal(run.submits(), 2);
  assert.equal(run.queue().scenes[0].status, "done");
});

test("storage failure prevents a click and a lost reply never permits automatic retry", async () => {
  const failedSave = setup({ failSave: true });
  await assert.rejects(runQueue(failedSave.io), /Save failed/);
  assert.equal(failedSave.submits(), 0);
  const lost = setup({ failSend: true, result: { state: "unknown" } });
  await assert.rejects(runQueue(lost.io), /Reply lost/);
  await assert.rejects(runQueue(lost.io));
  assert.equal(lost.submits(), 1);
});

test("old supervised reviews and a different project cannot be auto-resubmitted", async () => {
  const queue = reserveSubmission(parseMarkdown("# Film\n## One\nA beach."), "https://flow.google.com/project/abc-123");
  delete queue.scenes[0].attemptId;
  delete queue.scenes[0].startedAt;
  const legacy = setup({ queue });
  await assert.rejects(runQueue(legacy.io), /no tracking record/);
  assert.equal(legacy.submits(), 0);
  const other = setup({ queue });
  other.io.url = "https://flow.google.com/project/other";
  await assert.rejects(runQueue(other.io), /original Flow project/);
});
