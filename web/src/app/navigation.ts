import { AdminOperation } from "../api/admin-operation";
import { CredentialKind } from "../api/domain";
import { allows, type Session, type WorkspacePage } from "../api/client";

// pageTitle returns the heading for a workspace page.
export function pageTitle(page: WorkspacePage): string {
  return {
    overview: "Overview",
    cluster: "Cluster",
    buckets: "Buckets",
    jobs: "Background operations",
    keys: "Access keys",
    tokens: "Admin tokens",
    profile: "My profile",
  }[page];
}

// canVisitPage checks which workspace destinations this Garage credential can use.
export function canVisitPage(session: Session, page: WorkspacePage): boolean {
  switch (page) {
    case "overview":
      return session.mode === CredentialKind.Admin;
    case "cluster":
      return allows(session, AdminOperation.GetClusterStatus);
    case "keys":
      return allows(session, AdminOperation.ListKeys);
    case "tokens":
      return allows(session, AdminOperation.ListAdminTokens);
    default:
      return true;
  }
}
