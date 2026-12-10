// Ownership: Settings → "Agents can…": the two owner switches, each a row with one honest sentence and a switch.
// Tasks (`tasks.setEnabled`) and agent document reads (`artifacts.setAgentReadsEnabled`). Both start off, both are the owner's alone.
import { useState } from "react";
import { toast } from "sonner";
import { Switch } from "../../ui/controls";
import { Group, Row } from "./rows";
import { useAgentReadsSwitch, useTasksPort, useTasksSwitch } from "../tasks/useTasks";
import { useKindsSwitch, useObjectsPort } from "../live/useLiveObject";

export const TASKS_SENTENCE =
  "Give a task to several agents. They take turns and hand work to each other under a budget you set, and the result waits for you to accept it. While this is off, agents can't take task turns; tasks already running wait until you turn it back on.";
export const LIVE_SENTENCE =
  "Make maps, boards and lists in Playground. Agents in a room can add to them; what they add arrives marked new, and a change to your words waits for your answer. While this is off nothing new can be made; the ones you have still open.";
export const AGENT_READS_SENTENCE = "Agents in a room can read the text documents there, except ones you keep from agents.";

function Switched({ label, detail, value, set }: { label: string; detail: string; value: boolean | undefined; set: (on: boolean) => Promise<void> }) {
  // Shows the tap at once; the server's answer replaces it, and a refusal puts the old value back.
  const [pending, setPending] = useState<boolean | null>(null);
  const shown = pending ?? value ?? false;
  return (
    <Row label={label} detail={detail}>
      <Switch
        checked={shown}
        disabled={value === undefined}
        label={label}
        onChange={(on) => {
          setPending(on);
          set(on)
            .catch((e: Error) => toast.error(e.message || "Couldn't change that. Try again."))
            .finally(() => setPending(null));
        }}
      />
    </Row>
  );
}

export function LabsSection() {
  const port = useTasksPort();
  const tasks = useTasksSwitch();
  const reads = useAgentReadsSwitch();
  const objects = useObjectsPort();
  const kinds = useKindsSwitch();
  if (!port && !objects) {
    return (
      <p className="fine" data-testid="labs-unavailable">
        These switches arrive with the next update of the server.
      </p>
    );
  }
  return (
    <>
      <Group label="Agents can…">
        {port ? <Switched label="Work on tasks together" detail={TASKS_SENTENCE} value={tasks} set={(on) => port.setEnabled(on)} /> : null}
        {port ? <Switched label="Read your documents" detail={AGENT_READS_SENTENCE} value={reads} set={(on) => port.setAgentReads(on)} /> : null}
        {objects ? <Switched label="Maps, boards and lists" detail={LIVE_SENTENCE} value={kinds} set={(on) => objects.setEnabled(on)} /> : null}
      </Group>
      <p className="fine">All of these start off. Only you can change them.</p>
    </>
  );
}
