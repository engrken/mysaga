"use client";

import { DemoClassChatsHub } from "./DemoClassChats";
import GoogleChatClassInbox from "./GoogleChatClassInbox";

type ClassChatsPeriodProps = { academicYear: string; term: string; periodReady: boolean };

export default function ClassChatsHub({ role, isDemo = false, academicYear, term, periodReady }: {
  role: "TEACHER" | "STUDENT";
  isDemo?: boolean;
} & ClassChatsPeriodProps) {
  return isDemo
    ? <DemoClassChatsHub role={role} academicYear={academicYear} term={term} periodReady={periodReady}/>
    : <GoogleChatClassInbox role={role} academicYear={academicYear} term={term} periodReady={periodReady}/>;
}
