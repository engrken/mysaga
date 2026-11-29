"use client";

import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";

import styles from "./PortalCustomizer.module.css";
import "./student-wallpapers.css";
import {
  STUDENT_PORTAL_ACCENTS,
  STUDENT_PORTAL_DEFAULTS,
  STUDENT_PORTAL_LOOKS,
  findActiveStudentLook,
  studentThemeSupportsWallpaper,
  type StudentPortalPreferences,
  type StudentGlassTheme,
  type StudentWallpaper,
  type StudentAccent,
  type StudentLayoutMode,
  type StudentLook,
  type StudentModuleKey,
  safeStudentBackgroundUrl
} from "./types";

const themes: Array<{ id: StudentGlassTheme; label: string; note: string }> = [
  { id: "light-glass", label: "Default Light Glass", note: "Bright, frosted panels" },
  { id: "dark-glass", label: "Soft Midnight Blue Glass", note: "Easy on the eyes at night" },
  { id: "classic", label: "Classic Original Theme", note: "Flat and familiar" }
];

const wallpapers: Array<{ id: Exclude<StudentWallpaper, "custom">; label: string }> = [
  { id: "sunlit", label: "Sunlit Study Room" },
  { id: "cafe", label: "Blurred Café" },
  { id: "silk", label: "Minimal Silk" },
  { id: "mesh", label: "Mesh Gradient" },
  { id: "none", label: "Plain" }
];

const moduleOptions: Array<{ key: StudentModuleKey; label: string; note: string }> = [
  { key: "metrics", label: "KPI cards", note: "Average, attendance and pending items" },
  { key: "insights", label: "Class insights", note: "Attendance and grade snapshots" },
  { key: "courses", label: "Active courses", note: "Courses and weekly schedule" }
];

const layoutOptions: Array<{ id: StudentLayoutMode; label: string; note: string }> = [
  { id: "snapped", label: "Snapped grid", note: "Tidy, always aligned" },
  { id: "freeform", label: "Freeform windows", note: "Drag modules anywhere" }
];

const URL_CHECK_TIMEOUT_MS = 10000;
const UNDO_WINDOW_MS = 9000;

type UrlStatus = "idle" | "checking" | "applied" | "invalid" | "failed";

function Choice({
  name,
  checked,
  disabled,
  onSelect,
  className,
  title,
  children
}: {
  name: string;
  checked: boolean;
  disabled?: boolean;
  onSelect: () => void;
  className?: string;
  title?: string;
  children: ReactNode;
}) {
  return <label className={`${styles.choice}${className ? ` ${className}` : ""}`} title={title}>
    <input className={styles.choiceInput} type="radio" name={name} checked={checked} disabled={disabled} onChange={onSelect}/>
    <span className={styles.choiceBody}>{children}</span>
  </label>;
}

function Wallpaper({ theme, wallpaper, imageUrl, className }: {
  theme: StudentGlassTheme;
  wallpaper: StudentWallpaper;
  imageUrl?: string;
  className?: string;
}) {
  const style = imageUrl ? ({ "--wp-image": `url("${imageUrl}")` } as CSSProperties) : undefined;
  return <span className={`${styles.wp}${className ? ` ${className}` : ""}`} data-theme={theme} data-wp={wallpaper} style={style} aria-hidden="true"/>;
}

function LivePreview({ preferences }: { preferences: StudentPortalPreferences }) {
  const imageUrl = preferences.wallpaper === "custom" ? safeStudentBackgroundUrl(preferences.customBackgroundUrl) : "";
  const { metrics, insights, courses } = preferences.modules;
  return <div className={styles.preview} aria-hidden="true">
    <Wallpaper theme={preferences.theme} wallpaper={preferences.wallpaper} imageUrl={imageUrl} className={styles.previewBackdrop}/>
    <div className={styles.previewContent}>
      <div className={styles.pvHeader}><span className={styles.pvTitle}/><span className={styles.pvPill}/></div>
      {metrics && <div className={styles.pvKpis}><span/><span/><span/></div>}
      {insights && <div className={styles.pvInsights}><span style={{ height: "42%" }}/><span style={{ height: "68%" }}/><span style={{ height: "54%" }}/><span style={{ height: "86%" }}/><span style={{ height: "62%" }}/></div>}
      {courses && <div className={styles.pvCourses}><span/><span/></div>}
      {!metrics && !insights && !courses && <p className={styles.pvEmpty}>All modules hidden</p>}
    </div>
  </div>;
}

export default function PortalCustomizer({
  preferences,
  onChange,
  onReset,
  allowFreeform = true
}: {
  preferences: StudentPortalPreferences;
  onChange: (next: StudentPortalPreferences) => void;
  onReset: () => void;
  allowFreeform?: boolean;
}) {
  const uid = useId();
  const latest = useRef(preferences);
  useEffect(() => { latest.current = preferences; });

  const update = (patch: Partial<StudentPortalPreferences>) => onChange({ ...latest.current, ...patch });
  const updateModule = (name: StudentModuleKey, checked: boolean) =>
    update({ modules: { ...latest.current.modules, [name]: checked } });

  const wallpapersEnabled = studentThemeSupportsWallpaper(preferences.theme);
  const accentColor = STUDENT_PORTAL_ACCENTS[preferences.accent].color;
  const activeLook = findActiveStudentLook(preferences);
  const savedImageUrl = safeStudentBackgroundUrl(preferences.customBackgroundUrl);
  const visibleModules = moduleOptions.filter(item => preferences.modules[item.key]).length;

  /* ----- custom wallpaper image: validate, test-load, then apply ----- */
  const [draftUrl, setDraftUrl] = useState(preferences.customBackgroundUrl);
  const [urlStatus, setUrlStatus] = useState<UrlStatus>("idle");
  const checkToken = useRef(0);
  // Keep the text box in step with the saved URL (apply, remove, reset, undo) without an effect.
  const [syncedUrl, setSyncedUrl] = useState(preferences.customBackgroundUrl);
  if (syncedUrl !== preferences.customBackgroundUrl) {
    setSyncedUrl(preferences.customBackgroundUrl);
    setDraftUrl(preferences.customBackgroundUrl);
  }
  useEffect(() => () => { checkToken.current += 1; }, []);

  const applyDraftUrl = () => {
    const raw = draftUrl.trim();
    if (!raw) { setUrlStatus("idle"); return; }
    const safe = safeStudentBackgroundUrl(raw);
    if (!safe) { setUrlStatus("invalid"); return; }
    const token = ++checkToken.current;
    setUrlStatus("checking");
    const probe = new window.Image();
    probe.referrerPolicy = "no-referrer";
    const finish = (status: UrlStatus) => {
      window.clearTimeout(timer);
      probe.onload = null;
      probe.onerror = null;
      if (token !== checkToken.current) return;
      setUrlStatus(status);
      if (status === "applied") update({ wallpaper: "custom", customBackgroundUrl: safe });
    };
    const timer = window.setTimeout(() => finish("failed"), URL_CHECK_TIMEOUT_MS);
    probe.onload = () => finish("applied");
    probe.onerror = () => finish("failed");
    probe.src = safe;
  };

  const removeCustomImage = () => {
    checkToken.current += 1;
    setDraftUrl("");
    setUrlStatus("idle");
    update({
      customBackgroundUrl: "",
      wallpaper: latest.current.wallpaper === "custom" ? STUDENT_PORTAL_DEFAULTS.wallpaper : latest.current.wallpaper
    });
  };

  const onUrlKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") { event.preventDefault(); applyDraftUrl(); }
    if (event.key === "Escape") { setDraftUrl(preferences.customBackgroundUrl); setUrlStatus("idle"); }
  };

  const urlMessage: Record<UrlStatus, string> = {
    idle: "Use a public HTTPS image. The image URL is saved only in this browser.",
    checking: "Checking that the image loads…",
    applied: "Wallpaper applied.",
    invalid: "Links must start with https://",
    failed: "That image could not be loaded. Check that the link is public and points straight to an image file."
  };

  /* ----- reset with a short undo window ----- */
  const [undoSnapshot, setUndoSnapshot] = useState<StudentPortalPreferences | null>(null);
  useEffect(() => {
    if (!undoSnapshot) return;
    const timer = window.setTimeout(() => setUndoSnapshot(null), UNDO_WINDOW_MS);
    return () => window.clearTimeout(timer);
  }, [undoSnapshot]);

  const resetAll = () => {
    const before = latest.current;
    onReset();
    if (JSON.stringify(before) !== JSON.stringify(STUDENT_PORTAL_DEFAULTS)) setUndoSnapshot(before);
  };
  const undoReset = () => {
    if (!undoSnapshot) return;
    onChange(undoSnapshot);
    setUndoSnapshot(null);
  };

  const applyLook = (look: StudentLook) => update({ theme: look.theme, wallpaper: look.wallpaper, accent: look.accent });

  return <div className={styles.root} data-theme={preferences.theme} style={{ "--c-accent": accentColor } as CSSProperties}>
    <LivePreview preferences={preferences}/>

    <fieldset className={styles.group}>
      <legend className={styles.label}>Quick looks</legend>
      <div className={styles.looks}>
        {STUDENT_PORTAL_LOOKS.map(look => <button key={look.id} type="button" className={styles.look} aria-pressed={activeLook?.id === look.id} onClick={() => applyLook(look)}>
          <Wallpaper theme={look.theme} wallpaper={look.wallpaper} className={styles.lookSwatch}/>
          <span className={styles.lookDot} style={{ background: STUDENT_PORTAL_ACCENTS[look.accent].color }} aria-hidden="true"/>
          <span className={styles.lookName}>{look.label}</span>
        </button>)}
      </div>
    </fieldset>

    <fieldset className={styles.group}>
      <legend className={styles.label}>Theme &amp; glass mode</legend>
      <div className={styles.stack} role="radiogroup" aria-label="Portal theme">
        {themes.map(item => <Choice key={item.id} name={`${uid}-theme`} checked={preferences.theme === item.id} onSelect={() => update({ theme: item.id })} className={styles.row}>
          <Wallpaper theme={item.id} wallpaper={item.id === "classic" ? "none" : "mesh"} className={styles.rowSwatch}/>
          <span className={styles.rowText}><b>{item.label}</b><small>{item.note}</small></span>
        </Choice>)}
      </div>
    </fieldset>

    <div className={styles.group} role="group" aria-labelledby={`${uid}-wallpaper-label`}>
      <div id={`${uid}-wallpaper-label`} className={styles.label}>Ambient wallpaper</div>
      {!wallpapersEnabled && <p className={styles.notice}>
        Classic uses a flat background, so wallpapers are paused.{" "}
        <button type="button" className={styles.link} onClick={() => update({ theme: "light-glass" })}>Switch to Light Glass</button>
      </p>}
      <fieldset className={`${styles.group} ${styles.bare}`} disabled={!wallpapersEnabled}>
      <div className={styles.tiles} role="radiogroup" aria-label="Ambient wallpaper">
        {wallpapers.map(item => <Choice key={item.id} name={`${uid}-wallpaper`} checked={preferences.wallpaper === item.id} onSelect={() => update({ wallpaper: item.id })} className={styles.tile}>
          <Wallpaper theme={preferences.theme} wallpaper={item.id} className={styles.tileThumb}/>
          <span className={styles.tileLabel}>{item.label}</span>
        </Choice>)}
        {savedImageUrl && <Choice name={`${uid}-wallpaper`} checked={preferences.wallpaper === "custom"} onSelect={() => update({ wallpaper: "custom" })} className={styles.tile}>
          <Wallpaper theme={preferences.theme} wallpaper="custom" imageUrl={savedImageUrl} className={styles.tileThumb}/>
          <span className={styles.tileLabel}>My image</span>
        </Choice>}
      </div>
      <div className={styles.field}>
        <label htmlFor={`${uid}-image`}>Custom image URL</label>
        <div className={styles.fieldRow}>
          <input
            id={`${uid}-image`}
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            value={draftUrl}
            placeholder="https://example.com/background.jpg"
            aria-invalid={urlStatus === "invalid" || urlStatus === "failed"}
            aria-describedby={`${uid}-image-help`}
            onChange={event => { setDraftUrl(event.target.value); if (urlStatus !== "checking") setUrlStatus("idle"); }}
            onKeyDown={onUrlKeyDown}
          />
          <button type="button" className={styles.apply} onClick={applyDraftUrl} disabled={!draftUrl.trim() || urlStatus === "checking"}>{urlStatus === "checking" ? "Checking…" : "Apply"}</button>
        </div>
        <p id={`${uid}-image-help`} className={`${styles.help}${urlStatus === "invalid" || urlStatus === "failed" ? ` ${styles.helpError}` : ""}`} role="status">{urlMessage[urlStatus]}</p>
        {savedImageUrl && <button type="button" className={styles.link} onClick={removeCustomImage}>Remove my image</button>}
      </div>
      </fieldset>
    </div>

    <fieldset className={styles.group}>
      <legend className={styles.label}>Accent color</legend>
      <div className={styles.swatches} role="radiogroup" aria-label="Accent color palette">
        {(Object.entries(STUDENT_PORTAL_ACCENTS) as Array<[StudentAccent, { label: string; color: string }]>).map(([id, item]) =>
          <label key={id} className={styles.swatch} title={item.label}>
            <input className={styles.choiceInput} type="radio" name={`${uid}-accent`} checked={preferences.accent === id} onChange={() => update({ accent: id })} aria-label={item.label}/>
            <span className={styles.swatchDot} style={{ background: item.color }}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/></svg></span>
          </label>
        )}
      </div>
      <p className={styles.help}>{STUDENT_PORTAL_ACCENTS[preferences.accent].label}</p>
    </fieldset>

    <fieldset className={styles.group}>
      <legend className={styles.label}>Modules &amp; layout</legend>
      <div className={styles.stack}>
        {moduleOptions.map(item => <label key={item.key} className={styles.switchRow}>
          <span className={styles.rowText}><b>{item.label}</b><small>{item.note}</small></span>
          <input type="checkbox" role="switch" className={styles.switchInput} checked={preferences.modules[item.key]} onChange={event => updateModule(item.key, event.target.checked)}/>
          <span className={styles.switchTrack} aria-hidden="true"/>
        </label>)}
      </div>
      {visibleModules === 0 && <p className={styles.notice} role="status">Every module is hidden, so your overview will be empty.</p>}
      {visibleModules < moduleOptions.length && <button type="button" className={styles.link} onClick={() => update({ modules: { metrics: true, insights: true, courses: true } })}>Show all modules</button>}

      <div className={styles.subLabel}>Layout mode</div>
      <div className={styles.stack} role="radiogroup" aria-label="Layout mode">
        {layoutOptions.map(({ id: value, label, note }) =>
          <Choice
            key={value}
            name={`${uid}-layout`}
            checked={preferences.layout === value}
            disabled={!allowFreeform && value === "freeform"}
            title={!allowFreeform && value === "freeform" ? "Freeform windows are available only on Academic Overview." : undefined}
            onSelect={() => update({ layout: value })}
          >
            <span className={styles.layoutGlyph} data-mode={value} aria-hidden="true"><span/><span/><span/><span/></span>
            <span className={styles.rowText}><b>{label}</b><small>{note}</small></span>
          </Choice>
        )}
      </div>
      <p className={styles.help}>{allowFreeform
        ? "In Freeform mode, drag the small handle above each overview module to reposition it. On smaller screens, modules return to the stacked layout."
        : "Freeform window positioning is available only on Academic Overview. This page keeps a structured, snapped layout."}</p>
    </fieldset>

    <div className={styles.resetArea}>
      <button type="button" className={styles.reset} onClick={resetAll}>↺ Reset to Original</button>
      <p className={styles.help}>Restore the default light-glass theme, wallpaper, ocean accent, visible modules, and panel position.</p>
      {undoSnapshot && <div className={styles.undo} role="status">
        <span>Back to the original look.</span>
        <button type="button" onClick={undoReset}>Undo</button>
      </div>}
    </div>
  </div>;
}
