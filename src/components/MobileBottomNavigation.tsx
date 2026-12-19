"use client";

import { useEffect, useState } from "react";

type PortalPage = "overview" | "classes" | "profile" | "simulator" | "chats" | "google-chat" | "school-announcements" | "announcements" | "submissions" | "my-submissions";
type StudentSection = "learning" | "grades";

type MobileBottomNavigationProps = {
  isTeacher: boolean;
  communicationsUatEnabled?: boolean;
  activePage: PortalPage;
  moreExpanded: boolean;
  onNavigate: (page: PortalPage) => void;
  onNavigateSection: (section: StudentSection) => void;
  onOpenMore: () => void;
  activityBadgeCount?: number;
  pendingReviewCount?: number;
};

type NavigationItem = {
  label: string;
  page?: PortalPage;
  section?: StudentSection;
  icon: "home" | "classes" | "chats" | "profile" | "updates" | "grades";
  badgeCount?: number;
};

function NavigationIcon({ name }: { name: NavigationItem["icon"] | "more" }) {
  const common = {
    viewBox: "0 0 24 24",
    width: 21,
    height: 21,
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const
  };

  switch (name) {
    case "home":
      return <svg {...common}><path d="m3.5 10 8.5-7 8.5 7"/><path d="M5.5 9v11h5v-6h3v6h5V9"/></svg>;
    case "classes":
      return <svg {...common}><path d="M4 4.5h12.5A2.5 2.5 0 0 1 19 7v13H6.5A2.5 2.5 0 0 0 4 22z"/><path d="M4 4.5V20a2 2 0 0 0 2 2"/><path d="M8 8h7M8 11.5h7"/></svg>;
    case "chats":
      return <svg {...common}><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H7l-3.5 2v-5A7.5 7.5 0 1 1 20 11.5Z"/><path d="M8 11h8M8 14.5h5"/></svg>;
    case "profile":
      return <svg {...common}><circle cx="12" cy="8" r="3.5"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/></svg>;
    case "updates":
      return <svg {...common}><path d="M18 9a6 6 0 0 0-12 0c0 7-2.5 7-2.5 9h17C20.5 16 18 16 18 9Z"/><path d="M10 21h4"/></svg>;
    case "grades":
      return <svg {...common}><path d="M4 19.5h16"/><path d="M6.5 16V11M12 16V5M17.5 16V8"/></svg>;
    default:
      return <svg {...common}><circle cx="5" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.2" fill="currentColor" stroke="none"/></svg>;
  }
}

export default function MobileBottomNavigation({
  isTeacher,
  communicationsUatEnabled = false,
  activePage,
  moreExpanded,
  onNavigate,
  onNavigateSection,
  onOpenMore,
  activityBadgeCount = 0,
  pendingReviewCount = 0
}: MobileBottomNavigationProps) {
  const [activeSection, setActiveSection] = useState<StudentSection | null>(null);
  useEffect(() => {
    if (isTeacher || activePage !== "overview") {
      setActiveSection(null);
      return;
    }
    const learning = document.getElementById("student-lms-section");
    const grades = document.getElementById("student-grade-section");
    if (!learning || !grades || typeof IntersectionObserver === "undefined") return;
    const visibleSections = new Map<Element, true>();
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) visibleSections.set(entry.target, true);
        else visibleSections.delete(entry.target);
      }
      const visible = [...visibleSections.keys()]
        .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
      if (!visible.length) {
        setActiveSection(null);
        return;
      }
      setActiveSection(visible[0].id === "student-lms-section" ? "learning" : "grades");
    }, { rootMargin: "-100px 0px -60% 0px", threshold: 0 });
    observer.observe(learning);
    observer.observe(grades);
    return () => observer.disconnect();
  }, [activePage, isTeacher]);
  const items: NavigationItem[] = isTeacher
    ? [
        { label: "Overview", page: "overview", icon: "home" },
        { label: "Classes", page: "classes", icon: "classes" },
        { label: "Chats", page: "chats", icon: "chats" },
        { label: "Profile", page: "profile", icon: "profile" }
      ]
    : [
        { label: "Overview", page: "overview", icon: "home" },
        { label: "Learning", section: "learning", icon: "classes", badgeCount: activityBadgeCount },
        { label: "Grades", section: "grades", icon: "grades" },
        { label: "Chats", page: "chats", icon: "chats" }
      ];
  const visibleItems = items.filter(item => communicationsUatEnabled || item.page !== "chats");

  return (
    <nav className="mobile-bottom-nav" aria-label={isTeacher ? "Teacher mobile navigation" : "Student mobile navigation"}>
      {visibleItems.map(item => {
        const active = item.section
          ? activeSection === item.section
          : activePage === item.page && !(item.page === "overview" && activeSection);
        return (
          <button
            key={item.page ?? item.section}
            type="button"
            className={`mobile-bottom-nav__item${active ? " is-active" : ""}`}
            aria-label={item.badgeCount ? `${item.label}, ${item.badgeCount} pending activities` : item.label}
            aria-current={active ? (item.section ? "location" : "page") : undefined}
            onClick={() => {
              if (item.section) {
                setActiveSection(item.section);
                onNavigateSection(item.section);
              } else if (item.page) {
                setActiveSection(null);
                onNavigate(item.page);
              }
            }}
          >
            <span className="mobile-bottom-nav__icon"><NavigationIcon name={item.icon}/></span>
            {typeof item.badgeCount === "number" && item.badgeCount > 0 && <span className="mobile-bottom-nav__badge" aria-hidden="true">{item.badgeCount > 99 ? "99+" : item.badgeCount}</span>}
            <span className="mobile-bottom-nav__label">{item.label}</span>
            <span className="mobile-bottom-nav__indicator" aria-hidden="true"/>
          </button>
        );
      })}
      <button
        type="button"
        className={`mobile-bottom-nav__item mobile-bottom-nav__more${(!isTeacher && (activePage === "profile" || activePage === "my-submissions" || activePage === "announcements")) || (isTeacher && activePage === "submissions") || moreExpanded ? " is-active" : ""}`}
        aria-label={pendingReviewCount > 0 ? `More navigation options, ${pendingReviewCount} submissions or quiz attempts awaiting review` : "More navigation options"}
        aria-controls="portal-primary-navigation"
        aria-expanded={moreExpanded}
        onClick={onOpenMore}
      >
        <span className="mobile-bottom-nav__icon"><NavigationIcon name="more"/></span>
        {pendingReviewCount > 0 && <span className="mobile-bottom-nav__badge" aria-hidden="true">{pendingReviewCount > 99 ? "99+" : pendingReviewCount}</span>}
        <span className="mobile-bottom-nav__label">More</span>
        <span className="mobile-bottom-nav__indicator" aria-hidden="true"/>
      </button>
    </nav>
  );
}
