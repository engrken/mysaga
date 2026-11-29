"use client";

import { ActivityStudioWorkspace, type ActivityStudioProps } from "./ActivityStudioWorkspace";

export function AssignmentEditorWorkspace(props: ActivityStudioProps) {
  return <ActivityStudioWorkspace {...props} kind="ASSIGNMENT" />;
}
