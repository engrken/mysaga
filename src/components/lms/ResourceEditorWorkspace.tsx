"use client";

import {
  LegacyActivityEditorWorkspace,
  type LegacyActivityEditorWorkspaceProps
} from "./LegacyActivityEditorWorkspace";

export function ResourceEditorWorkspace(props: LegacyActivityEditorWorkspaceProps) {
  return <LegacyActivityEditorWorkspace kind="RESOURCE" {...props} />;
}
