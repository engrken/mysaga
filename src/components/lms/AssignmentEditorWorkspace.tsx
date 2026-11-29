"use client";

import {
  LegacyActivityEditorWorkspace,
  type LegacyActivityEditorWorkspaceProps
} from "./LegacyActivityEditorWorkspace";

export function AssignmentEditorWorkspace(props: LegacyActivityEditorWorkspaceProps) {
  return <LegacyActivityEditorWorkspace kind="ASSIGNMENT" {...props} />;
}
