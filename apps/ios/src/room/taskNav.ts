// Ownership: Where a task's controls go from inside the room (the card's buttons, "Make a task from this", "New task…"), provided by the
// room screen so the thread's parts stay free of the router (and testable without it). Outside a room provider they do nothing.
import { createContext, useContext } from "react";

export type TaskNav = {
  /** Opens a task's page; `query` carries `ping`, `hand` or `sendBack` from a card button. */
  openTask: (taskId: string, query?: Record<string, string>) => void;
  /** Opens the create sheet, from a message when one is given. */
  newTask: (fromMessageId?: string) => void;
  /** Opens a document in the normal viewer (a finished task's result card). */
  openArtifact: (artifactId: string) => void;
  /** "Start a map from this": the create sheet with the message (or messages, comma-separated) as the first thoughts. */
  newMap?: (fromMessageIds: string) => void;
};

export const TaskNavContext = createContext<TaskNav>({ openTask: () => undefined, newTask: () => undefined, openArtifact: () => undefined });
export const useTaskNav = (): TaskNav => useContext(TaskNavContext);
