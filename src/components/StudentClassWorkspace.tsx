"use client";

import Link from "next/link";
import { StudentAnnouncements } from "./SagaAnnouncements";

type ClassInfo = { id: string; code: string; title: string; classId: string | null; academicYear: string; term: string };

export default function StudentClassWorkspace({ schoolSlug, schoolName, classInfo, portalChatEnabled = false }: {
  schoolSlug: string;
  schoolName: string;
  classInfo: ClassInfo;
  portalChatEnabled?: boolean;
}) {
  return <main className="student-class-workspace page-shell min-w-0">
    <header className="student-class-workspace-header surface">
      <div className="min-w-0">
        <Link href={`/${encodeURIComponent(schoolSlug)}/overview`} className="btn btn-link btn-sm px-0">← Back to overview</Link>
        <span className="eyebrow">{schoolName} · CLASS WORKSPACE</span>
        <h1>{classInfo.code} — {classInfo.title}</h1>
        <p className="text-body-secondary">{classInfo.classId ? classInfo.classId + " · " : ""}{classInfo.term} · {classInfo.academicYear}</p>
      </div>
      {portalChatEnabled && <Link className="btn btn-outline-primary" href={`/${encodeURIComponent(schoolSlug)}/chats`}>Open Portal Chat</Link>}
    </header>
    <StudentAnnouncements subjectId={classInfo.id} schoolSlug={schoolSlug}/>
  </main>;
}
