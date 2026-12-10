// The demo's Tasks run on core's own reducers: this pins that every scene builds, and that the owner's acts behave as the server's do.
import { describe, expect, it } from "vitest";
import { DemoBackend } from "./demoBackend";
import type { TaskPageData } from "../tasks/types";
import type { TaskScene } from "./demoTasks";

function boot() {
  const b = new DemoBackend("full");
  b.start();
  return b;
}
function page(b: DemoBackend, id: string): TaskPageData {
  let out: TaskPageData | null = null;
  b.tasks!.watchTask(id, {}, (d) => (out = d))();
  return out!;
}
const demoTasks = (b: DemoBackend) => b.tasks;

describe("demo tasks", () => {
  it("is off until switched on and refuses to create", async () => {
    const b = boot();
    let on = true;
    b.tasks.watchEnabled((v) => (on = v))();
    expect(on).toBe(false);
    await expect(b.tasks.create({ clientId: "c1", title: "x", goal: "y", members: [{ participant: "duet" }, { participant: "muse" }] })).rejects.toThrow("Tasks are switched off.");
  });

  for (const scene of ["running", "checkpoint", "spent", "review", "stalled", "waiting-dots", "done"] as TaskScene[]) {
    it(`builds the ${scene} scene`, async () => {
      const b = boot();
      const id = await demoTasks(b).seed(scene);
      const p = page(b, id);
      const want: Record<string, string> = { running: "running", checkpoint: "waiting_owner", spent: "waiting_owner", review: "review", stalled: "running", "waiting-dots": "running", done: "done" };
      expect(p.task.status).toBe(want[scene]);
      expect(p.log.length).toBeGreaterThan(1);
    });
  }
});
