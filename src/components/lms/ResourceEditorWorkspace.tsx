"use client";

import { ActivityStudioWorkspace, type ActivityStudioProps } from "./ActivityStudioWorkspace";

export function ResourceEditorWorkspace(props: ActivityStudioProps) {
  return <ActivityStudioWorkspace {...props} kind="RESOURCE" />;
}
