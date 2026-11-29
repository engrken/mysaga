"use client";

import { useState, type CSSProperties } from "react";
import type { StudentPortalPreferences } from "./types";
import DraggableGlassWindow from "./DraggableGlassWindow";
import PortalCustomizer from "./PortalCustomizer";
import { useStudentAccentBridge } from "./useStudentAccentBridge";

export default function StudentAppearanceWindow({
  preferences,
  onChange,
  onReset,
  requested,
  onRequestHandled,
  demoMode = false
}: {
  preferences: StudentPortalPreferences;
  onChange: (next: StudentPortalPreferences) => void;
  onReset: () => void;
  requested: boolean;
  onRequestHandled: () => void;
  demoMode?: boolean;
}) {
  const [minimized, setMinimized] = useState(true);
  const [front, setFront] = useState(false);
  useStudentAccentBridge(preferences.accent);
  const pagePreferences: StudentPortalPreferences = { ...preferences, layout: "snapped" };
  const updatePagePreferences = (next: StudentPortalPreferences) =>
    onChange({ ...next, layout: preferences.layout });

  const updatePosition = (panelPosition: StudentPortalPreferences["panelPosition"]) => {
    onChange({ ...preferences, panelPosition });
  };
  const minimizePanel = () => {
    setMinimized(true);
    if (requested) onRequestHandled();
  };
  const expandPanel = () => {
    setMinimized(false);
    setFront(true);
    if (requested) onRequestHandled();
  };

  return <div
    id="student-appearance-window-host"
    className="student-appearance-window-host"
    style={{ "--student-panel-z": front ? 48 : 42 } as CSSProperties}
  >
    <DraggableGlassWindow
      title="Customize appearance"
      minimizedLabel="Customize appearance"
      minimized={minimized && !requested}
      onMinimize={minimizePanel}
      onExpand={expandPanel}
      position={preferences.panelPosition}
      onPositionChange={updatePosition}
      onActivate={() => setFront(true)}
    >
      <PortalCustomizer preferences={pagePreferences} onChange={updatePagePreferences} onReset={onReset} allowFreeform={false}/>
      <p className="student-appearance-window-note">
        {demoMode
          ? "Demo changes are temporary and stay in this session."
          : "Your choices are saved in this browser for your student account."}
      </p>
    </DraggableGlassWindow>
  </div>;
}
