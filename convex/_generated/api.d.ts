/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as admin from "../admin.js";
import type * as agentExcerpts from "../agentExcerpts.js";
import type * as agentVisibility from "../agentVisibility.js";
import type * as artifacts from "../artifacts.js";
import type * as asks from "../asks.js";
import type * as auth from "../auth.js";
import type * as budget from "../budget.js";
import type * as connections from "../connections.js";
import type * as connectionsCrypto from "../connectionsCrypto.js";
import type * as connectionsGateway from "../connectionsGateway.js";
import type * as connectionsModel from "../connectionsModel.js";
import type * as crons from "../crons.js";
import type * as desks from "../desks.js";
import type * as devices from "../devices.js";
import type * as dueItems from "../dueItems.js";
import type * as excerptBackfill from "../excerptBackfill.js";
import type * as gateway from "../gateway.js";
import type * as host from "../host.js";
import type * as hostActions from "../hostActions.js";
import type * as hostEngine from "../hostEngine.js";
import type * as http from "../http.js";
import type * as ledger from "../ledger.js";
import type * as live from "../live.js";
import type * as liveModel from "../liveModel.js";
import type * as loopRules from "../loopRules.js";
import type * as maker from "../maker.js";
import type * as mcp from "../mcp.js";
import type * as mcpClient from "../mcpClient.js";
import type * as messages from "../messages.js";
import type * as migrations from "../migrations.js";
import type * as needs from "../needs.js";
import type * as ownerGuard from "../ownerGuard.js";
import type * as playground from "../playground.js";
import type * as playgroundModel from "../playgroundModel.js";
import type * as presence from "../presence.js";
import type * as proposals from "../proposals.js";
import type * as push from "../push.js";
import type * as pushCrypto from "../pushCrypto.js";
import type * as pushNode from "../pushNode.js";
import type * as pushPlan from "../pushPlan.js";
import type * as questions from "../questions.js";
import type * as requests from "../requests.js";
import type * as room from "../room.js";
import type * as roomMembers from "../roomMembers.js";
import type * as rooms from "../rooms.js";
import type * as runner from "../runner.js";
import type * as runnerQueue from "../runnerQueue.js";
import type * as sealed from "../sealed.js";
import type * as signedTokens from "../signedTokens.js";
import type * as storageAccounting from "../storageAccounting.js";
import type * as storageReconcile from "../storageReconcile.js";
import type * as taskGateway from "../taskGateway.js";
import type * as taskResult from "../taskResult.js";
import type * as taskTurns from "../taskTurns.js";
import type * as taskWrites from "../taskWrites.js";
import type * as tasks from "../tasks.js";
import type * as today from "../today.js";
import type * as uploadInspectNode from "../uploadInspectNode.js";
import type * as uploadInspection from "../uploadInspection.js";
import type * as uploads from "../uploads.js";
import type * as validation from "../validation.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  admin: typeof admin;
  agentExcerpts: typeof agentExcerpts;
  agentVisibility: typeof agentVisibility;
  artifacts: typeof artifacts;
  asks: typeof asks;
  auth: typeof auth;
  budget: typeof budget;
  connections: typeof connections;
  connectionsCrypto: typeof connectionsCrypto;
  connectionsGateway: typeof connectionsGateway;
  connectionsModel: typeof connectionsModel;
  crons: typeof crons;
  desks: typeof desks;
  devices: typeof devices;
  dueItems: typeof dueItems;
  excerptBackfill: typeof excerptBackfill;
  gateway: typeof gateway;
  host: typeof host;
  hostActions: typeof hostActions;
  hostEngine: typeof hostEngine;
  http: typeof http;
  ledger: typeof ledger;
  live: typeof live;
  liveModel: typeof liveModel;
  loopRules: typeof loopRules;
  maker: typeof maker;
  mcp: typeof mcp;
  mcpClient: typeof mcpClient;
  messages: typeof messages;
  migrations: typeof migrations;
  needs: typeof needs;
  ownerGuard: typeof ownerGuard;
  playground: typeof playground;
  playgroundModel: typeof playgroundModel;
  presence: typeof presence;
  proposals: typeof proposals;
  push: typeof push;
  pushCrypto: typeof pushCrypto;
  pushNode: typeof pushNode;
  pushPlan: typeof pushPlan;
  questions: typeof questions;
  requests: typeof requests;
  room: typeof room;
  roomMembers: typeof roomMembers;
  rooms: typeof rooms;
  runner: typeof runner;
  runnerQueue: typeof runnerQueue;
  sealed: typeof sealed;
  signedTokens: typeof signedTokens;
  storageAccounting: typeof storageAccounting;
  storageReconcile: typeof storageReconcile;
  taskGateway: typeof taskGateway;
  taskResult: typeof taskResult;
  taskTurns: typeof taskTurns;
  taskWrites: typeof taskWrites;
  tasks: typeof tasks;
  today: typeof today;
  uploadInspectNode: typeof uploadInspectNode;
  uploadInspection: typeof uploadInspection;
  uploads: typeof uploads;
  validation: typeof validation;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
