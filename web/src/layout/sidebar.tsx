import { useState } from "react";
import {
  ChevronLeft,
  CircleUserRound,
  Database,
  KeyRound,
  LayoutDashboard,
  ListTodo,
  Menu,
  LogOut,
  Search,
  Server,
  ShieldCheck,
} from "lucide-react";
import type { Session, WorkspacePage } from "../api/client";
import { canVisitPage } from "../app/navigation";
import { Brand } from "./brand";

/** Sidebar groups storage tasks separately from administration. */
export function Sidebar({
  session,
  page,
  onNavigate,
  onSignOut,
  onSearch,
}: {
  /** Current user and allowed operations. */
  session: Session;
  /** Selected destination. */
  page: WorkspacePage;
  /** Opens a page and closes any bucket details. */
  onNavigate: (page: WorkspacePage) => void;
  /** Revokes the current session. */
  onSignOut: () => void;
  /** Opens quick search. */
  onSearch: () => void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const groups = [
    [
      "Storage",
      [
        ["buckets", Database, "Buckets"],
        ["overview", LayoutDashboard, "Overview"],
        ["jobs", ListTodo, "Operations"],
      ],
    ],
    [
      "Administration",
      [
        ["keys", KeyRound, "Access keys"],
        ["tokens", ShieldCheck, "Admin tokens"],
        ["cluster", Server, "Cluster"],
      ],
    ],
  ] as const;

  return (
    <aside
      className="sidebar"
      data-collapsed={collapsed}
      data-open={mobileOpen}
    >
      <div className="sidebar-heading">
        <Brand />
        <button
          className="icon-button sidebar-toggle"
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(!collapsed)}
        >
          <ChevronLeft size={17} />
        </button>
        <button
          className="icon-button menu-toggle"
          aria-expanded={mobileOpen}
          title="Toggle navigation"
          aria-label="Toggle navigation"
          onClick={() => setMobileOpen(!mobileOpen)}
        >
          <Menu size={20} />
        </button>
      </div>
      <nav aria-label="Workspace">
        <button
          title="Quick search"
          aria-label="Quick search"
          onClick={() => {
            setMobileOpen(false);
            onSearch();
          }}
        >
          <Search size={16} />
          <span>Quick search</span>
        </button>
        {groups.map(([group, items]) => {
          const visible = items.filter(([id]) => canVisitPage(session, id));
          if (!visible.length) return null;
          return (
            <div key={group}>
              {group === "Administration" && (
                <div className="nav-label">
                  <span>{group}</span>
                </div>
              )}
              {visible.map(([id, Icon, label]) => (
                <button
                  key={id}
                  title={label}
                  aria-label={label}
                  aria-current={page === id ? "page" : undefined}
                  onClick={() => {
                    setMobileOpen(false);
                    onNavigate(id);
                  }}
                >
                  <Icon size={16} />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          );
        })}
      </nav>
      <div className="profile">
        <button
          className="profile-link"
          title={session.user}
          aria-label={`My profile: ${session.user}`}
          aria-current={page === "profile" ? "page" : undefined}
          onClick={() => {
            setMobileOpen(false);
            onNavigate("profile");
          }}
        >
          <CircleUserRound size={19} />
          <span>{session.user}</span>
        </button>
        <button
          className="icon-button"
          title="Sign out"
          aria-label="Sign out"
          onClick={onSignOut}
        >
          <LogOut size={16} />
        </button>
      </div>
    </aside>
  );
}
