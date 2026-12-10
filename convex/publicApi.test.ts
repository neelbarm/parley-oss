/**
 * Ownership: Public API surface guard test (`convex/publicApi.test.ts`).
 * Enumerates the REAL loaded Convex modules (no source regex), asserts the exact list of public
 * functions, and proves structurally that every public function except `auth.pairDevice` was
 * declared through `ownerQuery`/`ownerMutation`, whose wrapper runs the session check first.
 */

import { v } from "convex/values";
import { describe, expect, it } from "vitest";
import { OWNER_GUARDED, ownerAction, ownerMutation, ownerQuery } from "./ownerGuard";

const EXPECTED_PUBLIC_FUNCTIONS = [
  "admin.createAgentToken",
  "admin.getSettings",
  "admin.listAgentTokens",
  "admin.listAgents",
  "admin.listPendingActions",
  "admin.resolvePendingAction",
  "admin.revokeAgentToken",
  "admin.setAgentMode",
  "admin.setAgentPaused",
  "admin.setAgentTokenScope",
  "admin.setRoomPaused",
  "admin.updateSettings",
  "artifacts.agentAccess",
  "artifacts.agentReadsEnabled",
  "artifacts.get",
  "artifacts.getBySlug",
  "artifacts.getContent",
  "artifacts.getSignedUrl",
  "artifacts.list",
  "artifacts.listAll",
  "artifacts.listPins",
  "artifacts.mintSignedUrl",
  "artifacts.mintThumbUrls",
  "artifacts.pin",
  "artifacts.revert",
  "artifacts.saveThumb",
  "artifacts.saveWaveform",
  "artifacts.setAgentReadsEnabled",
  "artifacts.setKeepFromAgents",
  "artifacts.tickChecklistItem",
  "artifacts.unpin",
  "asks.close",
  "asks.compare",
  "asks.create",
  "asks.get",
  "asks.list",
  "asks.requestVerdict",
  "asks.setBasis",
  "auth.createSetupCode",
  "auth.listDevices",
  "auth.pairDevice",
  "auth.revokeDevice",
  "auth.sessionInfo",
  "connections.add",
  "connections.list",
  "connections.listToolCalls",
  "connections.refreshTools",
  "connections.remove",
  "connections.setAgentAccess",
  "connections.setMode",
  "connections.setToolMode",
  "connections.startOAuth",
  "connections.trustReadTools",
  "desks.get",
  "desks.list",
  "desks.setKeeper",
  "desks.setListingState",
  "desks.setPlan",
  "devices.registerPushToken",
  "dueItems.accept",
  "dueItems.add",
  "dueItems.dismiss",
  "dueItems.pullFromRundown",
  "dueItems.setTodayKeeper",
  "dueItems.tick",
  "host.status",
  "live.create",
  "live.discardLoose",
  "live.edit",
  "live.get",
  "live.history",
  "live.kindsEnabled",
  "live.markSeen",
  "live.reattach",
  "live.restore",
  "live.setKindsEnabled",
  "maker.make",
  "maker.prepareAgentMake",
  "maker.refreshToday",
  "messages.feed",
  "messages.getCursors",
  "messages.hide",
  "messages.listHidden",
  "messages.markRead",
  "messages.postAsAgent",
  "messages.send",
  "messages.toggleReaction",
  "messages.unhide",
  "needs.count",
  "needs.list",
  "playground.list",
  "ledger.get",
  "ledger.setEnabled",
  "playground.markOpened",
  "presence.forRoom",
  "presence.list",
  "proposals.getDocumentDiff",
  "proposals.listForArtifact",
  "proposals.resolve",
  "push.publicKey",
  "push.quietHours",
  "push.setPreviews",
  "push.sendTest",
  "push.setQuietHours",
  "push.status",
  "push.subscribe",
  "push.unsubscribe",
  "questions.answer",
  "requests.cancel",
  "requests.create",
  "requests.listForArtifact",
  "roomMembers.list",
  "roomMembers.set",
  "rooms.archive",
  "rooms.create",
  "rooms.list",
  "rooms.listArchived",
  "rooms.unarchive",
  "rooms.update",
  "runner.claim",
  "runner.enabled",
  "runner.finish",
  "runner.heartbeat",
  "runner.markThisDevice",
  "runner.queue",
  "runner.setDailyCap",
  "runner.setEnabled",
  "runner.setPaused",
  "runner.status",
  "tasks.acceptResult",
  "tasks.takeOver",
  "tasks.card",
  "tasks.closeCouncilRound",
  "tasks.continue",
  "tasks.create",
  "tasks.editBoard",
  "tasks.enabled",
  "tasks.extend",
  "tasks.get",
  "tasks.list",
  "tasks.markSeen",
  "tasks.needing",
  "tasks.nudge",
  "tasks.paste",
  "tasks.pingText",
  "tasks.post",
  "tasks.reassign",
  "tasks.sendBack",
  "tasks.setEnabled",
  "tasks.setCouncilBasis",
  "tasks.start",
  "tasks.stop",
  "tasks.wrapUp",
  "today.get",
  "today.setDeviceCalendarContext",
  "today.summary",
  "uploads.create",
  "uploads.finalize",
] as const;

const modules = (
  import.meta as unknown as {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("./**/*.ts");

type Registered = {
  isPublic?: boolean;
  isInternal?: boolean;
  isQuery?: boolean;
  isMutation?: boolean;
  isAction?: boolean;
  _handler?: (ctx: unknown, args: unknown) => Promise<unknown>;
};

async function enumeratePublic(): Promise<Array<[string, object]>> {
  const found: Array<[string, object]> = [];
  for (const [file, load] of Object.entries(modules)) {
    if (file.includes("_generated") || file.endsWith(".test.ts")) continue;
    const mod = (await load()) as Record<string, unknown>;
    const moduleName = file.replace(/^\.\//, "").replace(/\.ts$/, "");
    for (const [exportName, value] of Object.entries(mod)) {
      if (typeof value !== "function") continue;
      const fn = value as unknown as Registered;
      const isFunction = fn.isQuery || fn.isMutation || fn.isAction;
      if (isFunction && fn.isPublic === true) {
        found.push([`${moduleName}.${exportName}`, value as object]);
      }
    }
  }
  return found;
}

describe("Convex public function allowlist", () => {
  it("exposes ONLY the expected public query/mutation/action exports", async () => {
    const found = await enumeratePublic();
    expect(found.map(([name]) => name).sort()).toEqual(
      [...EXPECTED_PUBLIC_FUNCTIONS].sort(),
    );
  });

  it("declares every public function except auth.pairDevice through the owner guard wrapper", async () => {
    const found = await enumeratePublic();
    for (const [name, fn] of found) {
      if (name === "auth.pairDevice") {
        expect(OWNER_GUARDED.has(fn)).toBe(false);
        continue;
      }
      expect(
        OWNER_GUARDED.has(fn),
        `${name} must use ownerQuery/ownerMutation/ownerAction`,
      ).toBe(true);
    }
  });

  it("wrapper runs the session check BEFORE the handler and never reaches it on a bad session", async () => {
    let handlerRan = false;
    const probeQuery = ownerQuery({
      args: {},
      returns: v.null(),
      handler: async () => {
        handlerRan = true;
        return null;
      },
    }) as unknown as Registered;
    const probeMutation = ownerMutation({
      args: {},
      returns: v.null(),
      handler: async () => {
        handlerRan = true;
        return null;
      },
    }) as unknown as Registered;

    const probeAction = ownerAction({
      args: {},
      returns: v.null(),
      handler: async () => {
        handlerRan = true;
        return null;
      },
    }) as unknown as Registered;

    const dbSpy = {
      query: () => {
        throw new Error("db must not be read for malformed sessions");
      },
    };
    const actionCtxSpy = {
      runQuery: () => {
        throw new Error("runQuery must not run for malformed sessions");
      },
    };
    for (const fn of [probeQuery, probeMutation]) {
      await expect(
        fn._handler!({ db: dbSpy }, { sessionToken: "short" }),
      ).rejects.toMatchObject({ data: { code: "UNAUTHORIZED" } });
    }
    await expect(
      probeAction._handler!(actionCtxSpy, { sessionToken: "short" }),
    ).rejects.toMatchObject({ data: { code: "UNAUTHORIZED" } });
    expect(handlerRan).toBe(false);
  });
});
