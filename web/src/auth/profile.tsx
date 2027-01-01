import {
  ChevronDown,
  CircleUserRound,
  KeyRound,
  LogOut,
  Palette,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Session } from "../api/client";
import { CredentialKind } from "../api/domain";
import { useTheme } from "../layout/theme-picker";
import { DialogPanel } from "../ui/dialog";

/** AccountMenu keeps account actions available without leaving the current page. */
export function AccountMenu({
  session,
  onSignOut,
}: {
  /** Signed-in credential and its permissions. */
  session: Session;
  /** Ends the current session. */
  onSignOut: () => void;
}) {
  const theme = useTheme();
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [panel, setPanel] = useState<
    "menu" | "Preferences" | "Credential details" | null
  >(null);
  const open = panel === "menu";
  const admin = session.mode === CredentialKind.Admin;

  useEffect(() => {
    if (!open) return;
    // Close the menu when a click or keyboard focus moves outside it.
    function dismiss(event: Event) {
      if (!container.current?.contains(event.target as Node)) setPanel(null);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open]);

  return (
    <div
      className="profile"
      ref={container}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          setPanel(null);
          trigger.current?.focus();
        }
      }}
    >
      <button
        className="profile-link"
        ref={trigger}
        title={session.user}
        aria-label={`Account: ${session.user}`}
        aria-expanded={open}
        onClick={() => setPanel(open ? null : "menu")}
      >
        <CircleUserRound size={19} />
        <span>{session.user}</span>
        <ChevronDown size={15} />
      </button>
      {open && (
        <div className="account-menu" role="group" aria-label="Account actions">
          <p>Signed in as {session.user}</p>
          <button onClick={() => setPanel("Preferences")}>
            <Palette size={16} />
            Preferences
          </button>
          <button onClick={() => setPanel("Credential details")}>
            <KeyRound size={16} />
            Credential details
          </button>
          <hr />
          <button
            onClick={() => {
              setPanel(null);
              onSignOut();
            }}
          >
            <LogOut size={16} />
            Sign out
          </button>
        </div>
      )}
      {panel && panel !== "menu" && (
        <DialogPanel
          title={panel}
          returnFocus={trigger.current}
          onClose={() => setPanel(null)}
        >
          {panel === "Preferences" ? (
            <div className="settings-form account-preferences">
              <label>
                Theme
                <select
                  value={theme.selected}
                  disabled={!theme.names.length || theme.busy}
                  onChange={(event) => void theme.change(event.target.value)}
                >
                  {theme.names.map((name) => (
                    <option key={name}>{name}</option>
                  ))}
                </select>
              </label>
              <p className="settings-note">
                Appearance is saved in this browser and your current session.
              </p>
              {theme.error && (
                <p role="alert" className="object-error">
                  {theme.error}
                </p>
              )}
            </div>
          ) : (
            <dl className="account-details">
              <dt>Signed in as</dt>
              <dd>{session.user}</dd>
              <dt>Authentication</dt>
              <dd>{admin ? "Garage admin token" : "Garage S3 access key"}</dd>
              {admin && (
                <>
                  <dt>Allowed operations</dt>
                  <dd>
                    {session.scope?.includes("*")
                      ? "All operations"
                      : session.scope?.join(", ") || "None"}
                  </dd>
                </>
              )}
            </dl>
          )}
        </DialogPanel>
      )}
    </div>
  );
}
