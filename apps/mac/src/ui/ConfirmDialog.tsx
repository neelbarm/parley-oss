// Ownership: one confirm dialog: centred over the scrim, overlay surface, `elevation.sheet`, radius 16, 20 px padding,
// 420 wide; title, one or two callout sentences, buttons right-aligned. A destructive confirm (the default) has no primary: the
// confirming button is secondary with a danger label, Cancel is first and focused, so Return never confirms. Escape and the scrim cancel.
import { Dialog } from "@base-ui/react/dialog";
import { useCallback, useState, type ReactNode } from "react";
import { toast } from "sonner";

export type ConfirmRequest = {
  title: string;
  description: string;
  confirmLabel: string;
  run: () => Promise<void> | void;
  success?: string;
  failure?: string;
  /** Destructive (the default): the confirm is a secondary button with a danger label. `false` makes it the one primary. */
  destructive?: boolean;
};

export function ConfirmDialog({
  request,
  busy,
  onCancel,
  onConfirm,
}: {
  request: ConfirmRequest | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const destructive = request?.destructive ?? true;
  return (
    <Dialog.Root open={request !== null} onOpenChange={(o) => !o && !busy && onCancel()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-scrim" />
        <Dialog.Popup className="dialog" role="alertdialog" data-destructive={destructive || undefined}>
          <Dialog.Title className="dialog-title">{request?.title}</Dialog.Title>
          <Dialog.Description className="dialog-text">{request?.description}</Dialog.Description>
          <div className="dialog-actions">
            <button type="button" className="btn-well" autoFocus onClick={onCancel} disabled={busy}>
              Cancel
            </button>
            <button type="button" className={destructive ? "btn-well btn-destructive" : "btn-primary"} onClick={onConfirm} disabled={busy}>
              {request?.confirmLabel}
            </button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function useConfirm(): { ask: (r: ConfirmRequest) => void; node: ReactNode } {
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const [busy, setBusy] = useState(false);
  const confirm = useCallback(async () => {
    if (!request || busy) return;
    setBusy(true);
    try {
      await request.run();
      if (request.success) toast(request.success);
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : (request.failure ?? "That didn't work. Try again."));
    } finally {
      setBusy(false);
      setRequest(null);
    }
  }, [request, busy]);
  return {
    ask: setRequest,
    node: <ConfirmDialog request={request} busy={busy} onCancel={() => setRequest(null)} onConfirm={() => void confirm()} />,
  };
}
