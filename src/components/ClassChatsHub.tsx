"use client";

import { DemoClassChatsHub } from "./DemoClassChats";
import PortalChatHub from "./PortalChatHub";

type ClassChatsPeriodProps = { academicYear: string; term: string; periodReady: boolean };

export default function ClassChatsHub({ role, isDemo = false, academicYear, term, periodReady }: {
  role: "TEACHER" | "STUDENT";
  isDemo?: boolean;
} & ClassChatsPeriodProps) {
  return isDemo
    ? <DemoClassChatsHub role={role} academicYear={academicYear} term={term} periodReady={periodReady}/>
    : <PortalChatHub role={role} academicYear={academicYear} term={term} periodReady={periodReady} isDemo={false}/>;
}
