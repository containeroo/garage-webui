import type { ComponentProps, ReactNode } from "react";
import { DialogPanel } from "./ui/dialog";

// CredentialForm keeps credential editors in the same scrollable dialog layout.
export function CredentialForm({
  title, onClose, onSubmit, children, actions,
}: {
  /** Accessible dialog title. */
  title: string;
  /** Dismisses the editor. */
  onClose: () => void;
  /** Saves the editable credential settings. */
  onSubmit: NonNullable<ComponentProps<"form">["onSubmit"]>;
  /** Fields and permission controls. */
  children: ReactNode;
  /** Buttons shown below the scrollable fields. */
  actions: ReactNode;
}) {
  return (
    <DialogPanel title={title} onClose={onClose} className="token-dialog">
      <form className="token-form" onSubmit={onSubmit}>
        <div className="token-form-scroll">{children}</div>
        <div className="modal-actions token-form-actions">{actions}</div>
      </form>
    </DialogPanel>
  );
}
