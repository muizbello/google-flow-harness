import { nextIndex, projectUrl, reserveSubmission, resolveSubmission } from "./core.js";

// The panel holds the cross-window lock for this entire run; progress is saved before every click.
export async function runQueue(io) {
  while (!await io.paused()) {
    let queue = await io.load();
    const index = nextIndex(queue);
    if (index === -1) return "complete";
    if (queue.projectUrl && queue.projectUrl !== projectUrl(io.url)) {
      throw new Error("Return to this queue's original Flow project.");
    }
    if (queue.scenes[index].status === "pending") {
      queue = reserveSubmission(queue, io.url);
      await io.save(queue);
      if (await io.paused()) return "paused";
      await io.submit(queue.scenes[index], queue.projectUrl);
    }
    const scene = queue.scenes[index];
    if (!scene.attemptId) throw new Error("This earlier submission has no tracking record. Check it in Flow and mark its result manually.");
    io.progress(`Waiting for scene ${index + 1} of ${queue.scenes.length}: ${scene.name}`);
    while (true) {
      if (await io.paused()) return "paused";
      const result = await io.inspect(scene.attemptId, queue.projectUrl);
      if (result?.state === "complete") {
        await io.save(resolveSubmission(queue, true));
        break;
      }
      if (result?.state !== "waiting") {
        throw new Error(result?.message || "Cannot confirm this generation. Check its result in Flow.");
      }
      if (io.now() - scene.startedAt >= 10 * 60 * 1000) {
        throw new Error("No matching completed image was detected within 10 minutes. Check Flow before retrying; credits may already have been spent.");
      }
      await io.wait();
    }
  }
  return "paused";
}
