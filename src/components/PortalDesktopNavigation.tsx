"use client";

import Link from "next/link";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

type DesktopPage =
  | "overview" | "classes" | "profile" | "simulator" | "chats"
  | "google-chat" | "school-announcements" | "announcements"
  | "submissions" | "my-submissions";

type DesktopSubject = {
  id: string;
  classId: string | null;
  code: string;
  title: string;
  term: string;
  academicYear: string;
  courseYear?: string | null;
};

type Props = {
  school: { slug: string; shortName: string; portalTitle: string; logoPath: string | null };
  isTeacher: boolean;
  isDemo?: boolean;
  isTenantManager?: boolean;
  isSchoolAdmin?: boolean;
  activePage: DesktopPage;
  pathname: string;
  activeClassId: string;
  activeTerm: string;
  academicYear: string;
  subjects: DesktopSubject[];
  pendingReviewCount?: number;
  activityBadgeCount?: number;
  onNavigate: (page: DesktopPage) => void;
  onNavigateSection: (section: "learning" | "grades") => void;
  onOpenClass: (subjectId: string) => void;
  onOpenHelp: () => void;
  onCustomize: () => void;
};

function Glyph({ name }: { name: string }) {
  const common = {
    width: 18,
    height: 18,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const
  };
  switch (name) {
    case "overview":
      return <svg {...common}><rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/></svg>;
    case "classes":
      return <svg {...common}><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21z"/><path d="M4 5.5v13A2.5 2.5 0 0 1 6.5 16H20M8 7h8M8 10h8"/></svg>;
    case "assistant":
      return <svg {...common}><path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="m19 15 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L17 18z"/></svg>;
    case "submissions":
      return <svg {...common}><path d="M12 3v12m0 0 4-4m-4 4-4-4"/><path d="M4 17v3h16v-3"/></svg>;
    case "summary":
      return <svg {...common}><path d="M4 19.5h16"/><path d="M6.5 16V11M12 16V5M17.5 16V8"/></svg>;
    case "chat":
      return <svg {...common}><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H7l-3.5 2v-5A7.5 7.5 0 1 1 20 11.5Z"/><path d="M8 10.5h8M8 14h5"/></svg>;
    case "announcement":
      return <svg {...common}><path d="m4 10 14-5v14L4 14z"/><path d="m7 15 2 5h4l-2-4M20 9v6"/></svg>;
    case "external":
      return <svg {...common}><path d="M13 5h6v6M19 5l-9 9"/><path d="M18 13v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>;
    case "admin":
      return <svg {...common}><path d="M12 3.5 19 6v5.5c0 4.3-2.8 7.4-7 9-4.2-1.6-7-4.7-7-9V6z"/><path d="m9 12 2 2 4-4"/></svg>;
    case "help":
      return <svg {...common}><circle cx="12" cy="12" r="9"/><path d="M9.7 9a2.4 2.4 0 1 1 4.5 1.2c-.7 1-2.2 1.2-2.2 2.8M12 16.7h.01"/></svg>;
    case "learning":
      return <svg {...common}><path d="m3.5 8 8.5-4 8.5 4-8.5 4z"/><path d="M6 9.2v5.1c3.7 3 8.3 3 12 0V9.2M20.5 8v7"/></svg>;
    case "grades":
      return <svg {...common}><path d="M4 19.5h16"/><path d="M6.5 16V11M12 16V5M17.5 16V8"/></svg>;
    case "profile":
      return <svg {...common}><circle cx="12" cy="8" r="3.5"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/></svg>;
    case "customize":
      return <svg {...common}><path d="m12 3 1.4 5.1L18 10l-4.6 1.9L12 17l-1.4-5.1L6 10l4.6-1.9z"/><path d="m19 15 .7 2.3L22 18l-2.3.7L19 21l-.7-2.3L16 18l2.3-.7z"/></svg>;
    case "collapse":
      return <svg {...common}><path d="m14.5 5-7 7 7 7"/></svg>;
    case "expand":
      return <svg {...common}><path d="m9.5 5 7 7-7 7"/></svg>;
    default:
      return <svg {...common}><circle cx="12" cy="12" r="8"/></svg>;
  }
}

export default function PortalDesktopNavigation({
  school,
  isTeacher,
  isDemo = false,
  isTenantManager = false,
  isSchoolAdmin = false,
  activePage,
  pathname,
  activeClassId,
  activeTerm,
  academicYear,
  subjects,
  pendingReviewCount = 0,
  activityBadgeCount = 0,
  onNavigate,
  onNavigateSection,
  onOpenClass,
  onOpenHelp,
  onCustomize
}: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const [classesOpen, setClassesOpen] = useState(false);
  const classesId = useId();
  const classesTriggerRef = useRef<HTMLButtonElement>(null);
  const classesRootRef = useRef<HTMLDivElement>(null);

  // Read persisted preference in a layout effect so the correct rail width is
  // applied before the first hydrated browser paint (the server stays deterministic).
  useLayoutEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem("saga-desktop-sidebar-collapsed") === "true");
    } catch {
      setCollapsed(false);
    }
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem("saga-desktop-sidebar-collapsed", String(collapsed));
    } catch {
      // The sidebar remains fully usable when browser storage is unavailable.
    }
  }, [collapsed]);

  useEffect(() => {
    if (!classesOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setClassesOpen(false);
        classesTriggerRef.current?.focus();
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!classesRootRef.current?.contains(event.target as Node)) setClassesOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [classesOpen]);

  useEffect(() => {
    setClassesOpen(false);
  }, [pathname]);

  const classPageActive = activePage === "classes" || Boolean(activeClassId);
  const teacherSummaryHref = "/" + encodeURIComponent(school.slug) + "/teacher-summary";
  const teacherSummaryActive = pathname === teacherSummaryHref || pathname.startsWith(teacherSummaryHref + "/");
  const tenantLabel = isTenantManager ? "Tenant Management" : "School Administration";
  const logoSrc = school.logoPath
    ? "/api/media?pathname=" + encodeURIComponent(school.logoPath)
    : "/favicon.svg";

  function itemClass(active: boolean) {
    return "portal-sidebar-item" + (active ? " is-active" : "");
  }

  return (
    <aside
      className={"portal-desktop-sidebar" + (collapsed ? " is-collapsed" : "")}
      aria-label="Portal navigation sidebar"
      data-sidebar-collapsed={collapsed ? "true" : "false"}
    >
      <div className="portal-sidebar-brand-row">
        <Link
          className="portal-sidebar-brand"
          href={"/" + encodeURIComponent(school.slug) + "/overview"}
          title={school.shortName + " SAGA Portal"}
          aria-label={school.shortName + " SAGA Portal overview"}
        >
          <img src={logoSrc} alt="" width="38" height="38"/>
          <span className="portal-sidebar-brand-copy">
            <strong>{school.shortName}</strong>
            <small>{school.portalTitle || "SAGA PORTAL"}</small>
          </span>
        </Link>
        <button
          type="button"
          className="portal-sidebar-collapse"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-controls="portal-desktop-primary-navigation"
          aria-expanded={!collapsed}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          onClick={() => { setClassesOpen(false); setCollapsed(value => !value); }}
        >
          <Glyph name={collapsed ? "expand" : "collapse"}/>
        </button>
      </div>

      <nav id="portal-desktop-primary-navigation" className="portal-sidebar-nav" aria-label="Primary navigation">
        <section className="portal-sidebar-group" aria-label="Workspace">
          <h2 className="portal-sidebar-group-label" aria-hidden={collapsed}>Workspace</h2>
          <button type="button" className={itemClass(activePage === "overview")} aria-label="Overview" title="Overview" data-tooltip="Overview" aria-current={activePage === "overview" ? "page" : undefined} onClick={() => onNavigate("overview")}>
            <Glyph name="overview"/><span className="portal-sidebar-item-label">Overview</span>
          </button>

          {isTeacher && <div className={"portal-sidebar-classes" + (classesOpen ? " is-open" : "")} ref={classesRootRef}>
            <button
              ref={classesTriggerRef}
              type="button"
              className={itemClass(classPageActive) + " portal-sidebar-class-toggle"}
              aria-label="My Classes"
              title="My Classes"
              data-tooltip="My Classes"
              aria-haspopup="true"
              aria-expanded={classesOpen}
              aria-current={classPageActive ? "page" : undefined}
              aria-controls={classesId}
              onClick={() => setClassesOpen(value => !value)}
            >
              <Glyph name="classes"/>
              <span className="portal-sidebar-item-label">My Classes</span>
              <span className="portal-sidebar-chevron" aria-hidden="true">⌄</span>
            </button>
            {classesOpen && <div id={classesId} className="portal-sidebar-classes-panel" role="group" aria-label={"Classes for " + activeTerm + ", " + academicYear}>
              <div className="portal-sidebar-classes-period">
                <span>ACTIVE PERIOD</span>
                <strong>{activeTerm} · {academicYear}</strong>
              </div>
              {subjects.length > 0 ? subjects.map(subject => (
                <button
                  key={subject.id}
                  type="button"
                  className={"portal-sidebar-class-link" + (activeClassId === subject.id ? " is-active" : "")}
                  aria-current={activeClassId === subject.id ? "page" : undefined}
                  onClick={() => { setClassesOpen(false); onOpenClass(subject.id); }}
                >
                  <span><b>{subject.code}</b><small>{subject.title}</small></span>
                  <em>{subject.classId || subject.courseYear || "Open class"}</em>
                </button>
              )) : <div className="portal-sidebar-classes-empty">No classes for this active period.</div>}
            </div>}
          </div>}

          {isTeacher && activePage === "classes" && activeClassId && (
            <Link
              href={`/${encodeURIComponent(school.slug)}/academic-assistant?class=${encodeURIComponent(activeClassId)}`}
              className={itemClass(false)}
              aria-label="Virtual Assistant"
              title="Virtual Assistant"
              data-tooltip="Virtual Assistant"
            >
              <Glyph name="assistant"/><span className="portal-sidebar-item-label">Virtual Assistant</span>
            </Link>
          )}

          {isTeacher ? <>
            <button type="button" className={itemClass(activePage === "submissions")} aria-label="Submissions" title="Submissions" data-tooltip="Submissions" aria-current={activePage === "submissions" ? "page" : undefined} onClick={() => onNavigate("submissions")}>
              <Glyph name="submissions"/><span className="portal-sidebar-item-label">Submissions</span>
              {pendingReviewCount > 0 && <span className="portal-sidebar-badge" aria-label={pendingReviewCount + " pending reviews"}>{pendingReviewCount > 99 ? "99+" : pendingReviewCount}</span>}
            </button>
            <Link href={teacherSummaryHref} className={itemClass(teacherSummaryActive)} aria-label="Teacher Summary" title="Teacher Summary" data-tooltip="Teacher Summary" aria-current={teacherSummaryActive ? "page" : undefined}>
              <Glyph name="summary"/><span className="portal-sidebar-item-label">Teacher Summary</span>
            </Link>
          </> : <>
            <button type="button" className={itemClass(activePage === "my-submissions")} aria-label="My Submissions" title="My Submissions" data-tooltip="My Submissions" aria-current={activePage === "my-submissions" ? "page" : undefined} onClick={() => onNavigate("my-submissions")}>
              <Glyph name="submissions"/><span className="portal-sidebar-item-label">My Submissions</span>
            </button>
            <button type="button" className={itemClass(false)} aria-label="Learning" title="Learning" data-tooltip="Learning" onClick={() => onNavigateSection("learning")}>
              <Glyph name="learning"/><span className="portal-sidebar-item-label">Learning</span>
              {activityBadgeCount > 0 && <span className="portal-sidebar-badge" aria-label={activityBadgeCount + " pending learning activities"}>{activityBadgeCount > 99 ? "99+" : activityBadgeCount}</span>}
            </button>
            <button type="button" className={itemClass(false)} aria-label="Grades" title="Grades" data-tooltip="Grades" onClick={() => onNavigateSection("grades")}>
              <Glyph name="grades"/><span className="portal-sidebar-item-label">Grades</span>
            </button>
            <button type="button" className={itemClass(activePage === "simulator")} aria-label="Grade Simulator" title="Grade Simulator" data-tooltip="Grade Simulator" aria-current={activePage === "simulator" ? "page" : undefined} onClick={() => onNavigate("simulator")}>
              <Glyph name="summary"/><span className="portal-sidebar-item-label">Grade Simulator</span>
            </button>
            <Link href="/learn" className={itemClass(pathname.startsWith("/learn"))} aria-label="Learning Hub" title="Learning Hub" data-tooltip="Learning Hub" aria-current={pathname.startsWith("/learn") ? "page" : undefined}>
              <Glyph name="learning"/><span className="portal-sidebar-item-label">Learning Hub</span>
            </Link>
            <button type="button" className={itemClass(false)} aria-label="Customize" title="Customize" data-tooltip="Customize" onClick={onCustomize}>
              <Glyph name="customize"/><span className="portal-sidebar-item-label">Customize</span>
            </button>
            <button type="button" className={itemClass(activePage === "announcements")} aria-label="Class Announcements" title="Class Announcements" data-tooltip="Class Announcements" aria-current={activePage === "announcements" ? "page" : undefined} onClick={() => onNavigate("announcements")}>
              <Glyph name="announcement"/><span className="portal-sidebar-item-label">Class Announcements</span>
            </button>
          </>}
        </section>

        <section className="portal-sidebar-group" aria-label="Communication">
          <h2 className="portal-sidebar-group-label" aria-hidden={collapsed}>Communication</h2>
          {!isDemo && <>
            <button type="button" className={itemClass(activePage === "chats")} aria-label="Portal Chat" title="Portal Chat" data-tooltip="Portal Chat" aria-current={activePage === "chats" ? "page" : undefined} onClick={() => onNavigate("chats")}>
              <Glyph name="chat"/><span className="portal-sidebar-item-label">Portal Chat</span>
            </button>
            <button type="button" className={itemClass(activePage === "school-announcements")} aria-label="School Announcements" title="School Announcements" data-tooltip="School Announcements" aria-current={activePage === "school-announcements" ? "page" : undefined} onClick={() => onNavigate("school-announcements")}>
              <Glyph name="announcement"/><span className="portal-sidebar-item-label">School Announcements</span>
            </button>
            <a className="portal-sidebar-item" href="https://chat.google.com/" target="_blank" rel="noopener noreferrer" aria-label="Google Chat (opens in a new tab)" title="Google Chat" data-tooltip="Google Chat">
              <Glyph name="external"/><span className="portal-sidebar-item-label">Google Chat</span><span className="portal-sidebar-external-mark" aria-hidden="true">↗</span>
            </a>
            <button type="button" className={"portal-sidebar-sub-action" + (activePage === "google-chat" ? " is-active" : "")} aria-label={isTeacher ? "Manage Spaces" : "Class Space Links"} aria-current={activePage === "google-chat" ? "page" : undefined} title={isTeacher ? "Manage class Google Chat Spaces" : "View linked class Spaces"} data-tooltip={isTeacher ? "Manage Spaces" : "Class Space Links"} onClick={() => onNavigate("google-chat")}>
              <Glyph name="admin"/><span className="portal-sidebar-sub-action-label">{isTeacher ? "Manage Spaces" : "Class Space Links"}</span>
            </button>
          </>}
        </section>

        {isTeacher && (isTenantManager || isSchoolAdmin) && <section className="portal-sidebar-group" aria-label="Administration">
          <h2 className="portal-sidebar-group-label" aria-hidden={collapsed}>Administration</h2>
          <a href="/manage" className={itemClass(pathname === "/manage" || pathname.startsWith("/manage/"))} aria-label={tenantLabel} title={tenantLabel} data-tooltip={tenantLabel} aria-current={pathname === "/manage" || pathname.startsWith("/manage/") ? "page" : undefined}>
            <Glyph name="admin"/><span className="portal-sidebar-item-label">{tenantLabel}</span>
          </a>
        </section>}
      </nav>

      <div className="portal-sidebar-footer">
        <button type="button" className="portal-sidebar-item portal-sidebar-help" aria-label="Help & Guides" title="Help & Guides" data-tooltip="Help & Guides" onClick={onOpenHelp}>
          <Glyph name="help"/><span className="portal-sidebar-item-label">Help &amp; Guides</span>
        </button>
      </div>
    </aside>
  );
}
