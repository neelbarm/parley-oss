// Ownership: The council view's pure words and rules (TM3/TW3): the card line, the roll-call per round, who Close round would name
// absent, the time left, the sealed line, the answers a round holds, each member's round-one pick, and the buttons a council's pause
// offers (never Hand to… or Wrap up, which the server refuses for a council).
import { createDemoTasks } from "../data/tasks/demo";
import type { TaskPage } from "../data/tasks/types";
import { answersOf, closeSentence, councilBlock, councilButtons, councilCardLine, councilRoundWord, missingNow, picksOf, rollCall, sealedLine, timeLeft } from "../room/councilWords";

function pageOf(seed: string, title: string): TaskPage {
  const b = createDemoTasks({ now: Date.now(), seed: seed as never });
  let id = "";
  b.watchList(null, (l) => (id = l.find((x) => x.title === title)!.id))();
  let page: TaskPage | null = null;
  b.watchPage(id, (p) => (page = p))();
  return page!;
}

describe("the card line", () => {
  it("reads 'Round 2 of 3 · critiques · 1 of 2 in' from the card's counts alone", () => {
    expect(councilCardLine({ phase: 2, answered: 1, expected: 2 })).toBe("Round 2 of 3 · critiques · 1 of 2 in");
    expect(councilCardLine({ phase: 1, answered: 0, expected: 3 })).toBe("Round 1 of 3 · answers · 0 of 3 in");
    expect(councilCardLine({ phase: 3, answered: 0, expected: 1 })).toBe("Round 3 of 3 · verdict · 0 of 1 in");
    expect([1, 2, 3].map((p) => councilRoundWord(p as 1 | 2 | 3))).toEqual(["answers", "critiques", "verdict"]);
  });
});

describe("the roll-call", () => {
  it("round 2 of a council with one absent member: who is in, who is out, who was never asked", () => {
    const { task, log } = pageOf("council-2", "Rent or buy the camera");
    const r1 = rollCall(task, 1, log);
    expect(r1.map((r) => [r.handle, r.state])).toEqual([["muse", "in"], ["instinct", "in"], ["dots", "absent"]]);
    expect(r1.find((r) => r.handle === "muse")!.at).toEqual(expect.any(Number));
    const r2 = rollCall(task, 2, log);
    expect(r2.map((r) => [r.handle, r.state])).toEqual([["muse", "in"], ["instinct", "out"], ["dots", "notAsked"]]);
    expect(rollCall(task, 3, log).map((r) => [r.handle, r.state])).toEqual([["muse", "later"]]);
  });

  it("names who Close round would name absent, and says so in words", () => {
    const { task } = pageOf("council-2", "Rent or buy the camera");
    expect(missingNow(task)).toEqual(["instinct"]);
    expect(closeSentence(task)).toBe("Instinct has not answered. Closing round 2 names Instinct absent.");
    const one = pageOf("council-1", "Which NAS backup tool?").task;
    expect(closeSentence(one)).toBe("Duet has not answered. Closing round 1 names Duet absent.");
    const three = pageOf("council-3", "Move the launch to January?").task;
    expect(closeSentence(three)).toBe("Duet has not filed the verdict. Closing round 3 stops the clock and the task waits on you.");
  });
});

describe("the time left", () => {
  it("counts down, and never goes negative or freezes", () => {
    const now = 1_000_000;
    expect(timeLeft(now + 72 * 60_000 + 5_000, now)).toMatchObject({ text: "1:12:05", over: false });
    expect(timeLeft(now + 12 * 60_000 + 5_000, now)).toMatchObject({ text: "12:05", over: false });
    expect(timeLeft(now + 5_000, now)).toMatchObject({ text: "0:05", over: false });
    expect(timeLeft(now + 72 * 60_000, now).spoken).toBe("1 hour 12 minutes left");
    expect(timeLeft(now + 60_000, now).spoken).toBe("1 minute left");
    expect(timeLeft(now - 5, now)).toMatchObject({ over: true, text: "" });
    expect(timeLeft(now - 3_600_000, now).over).toBe(true);
  });
});

describe("the sealed line", () => {
  it("is true: sealed in rounds 1 and 2, open once round 3 begins or the task ends", () => {
    expect(sealedLine(pageOf("council-1", "Which NAS backup tool?").task, 1)).toBe("Sealed: no agent can read another's answer. You can read every answer.");
    expect(sealedLine(pageOf("council-2", "Rent or buy the camera").task, 2)).toBe("Sealed from the agents until round 3. You can read every answer.");
    expect(sealedLine(pageOf("council-3", "Move the launch to January?").task, 1)).toBe("Round 3 has begun, so the agents can read these now.");
    expect(sealedLine(pageOf("council-review", "Standing desk or not").task, 2)).toBe("The council is over, so the agents can read these now.");
  });
});

describe("answers, picks and buttons", () => {
  it("answers hold the whole text from the thread, with the log number the basis needs", () => {
    const { log, thread } = pageOf("council-2", "Rent or buy the camera");
    const a1 = answersOf({ log, thread }, 1);
    expect(a1.map((a) => a.actor)).toEqual(["muse", "instinct"]);
    expect(a1[0]!.text.length).toBeGreaterThan(280);
    expect(a1[0]!.n).toEqual(expect.any(Number));
    expect(answersOf({ log, thread }, 2).map((a) => a.actor)).toEqual(["muse"]);
  });

  it("picks are one line per member from round one, and name an absent member plainly", () => {
    const { task, log, thread } = pageOf("council-review", "Standing desk or not");
    const picks = picksOf(task, log, thread);
    expect(picks.map((p) => p.handle)).toEqual(["muse", "instinct"]);
    expect(picks.every((p) => p.line !== null && p.line.length <= 140 && !p.line.includes("\n"))).toBe(true);
    expect(picks.find((p) => p.basis)?.handle).toBe("instinct");
    const absent = picksOf(pageOf("council-2", "Rent or buy the camera").task, pageOf("council-2", "Rent or buy the camera").log, []);
    expect(absent.find((p) => p.handle === "dots")).toMatchObject({ line: null, absent: true });
  });

  it("a paused council offers Continue and Stop, never Hand to… or Wrap up", () => {
    const ask = pageOf("council-ask", "Which city for the March trip?").task;
    expect(councilButtons(ask).map((b) => b.label)).toEqual(["Open round 2", "Stop the task"]);
    expect(councilBlock(ask)!.title).toBe("Round 2 is ready. Continue?");
    for (const reason of ["nobody", "refusals"] as const) {
      const buttons = councilButtons({ ...ask, waitReason: reason });
      expect(buttons.map((b) => b.id)).toEqual(["continue", "stop"]);
      expect(buttons.map((b) => b.id)).not.toContain("hand-to");
      expect(buttons.map((b) => b.id)).not.toContain("wrap-up");
    }
    expect(councilBlock({ ...ask, waitReason: "nobody" })!.title).toBe("Nobody answered round 1.");
  });
});
