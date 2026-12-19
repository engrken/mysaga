import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  getCommunicationsUatUserIds,
  isCommunicationsUatEnabledForUser,
  isCommunicationsUatFeatureEnabled
} from "../src/lib/communications-uat.ts";

const keys = [
  "SAGA_COMMUNICATIONS_UAT_ENABLED",
  "SAGA_COMMUNICATIONS_UAT_SCHOOL_IDS",
  "SAGA_COMMUNICATIONS_UAT_USER_IDS",
  "VERCEL",
  "VERCEL_ENV"
];

function withEnvironment(values, run) {
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  for (const key of keys) {
    if (Object.hasOwn(values, key)) process.env[key] = values[key];
    else delete process.env[key];
  }
  try {
    run();
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

const teacher = { id: "teacher-uat-1", schoolId: "school-uat-1", role: "TEACHER" };
const student = { id: "student-uat-1", schoolId: "school-uat-1", role: "STUDENT" };
const enabled = {
  SAGA_COMMUNICATIONS_UAT_ENABLED: "true",
  SAGA_COMMUNICATIONS_UAT_SCHOOL_IDS: "school-uat-1",
  SAGA_COMMUNICATIONS_UAT_USER_IDS: "teacher-uat-1, student-uat-1",
  VERCEL: "1",
  VERCEL_ENV: "production"
};

test("communications UAT is default-deny when the switch or either allowlist is missing", () => {
  withEnvironment({}, () => {
    assert.equal(isCommunicationsUatFeatureEnabled(), false);
    assert.deepEqual(getCommunicationsUatUserIds(), []);
    assert.equal(isCommunicationsUatEnabledForUser(teacher), false);
  });
  withEnvironment({ ...enabled, SAGA_COMMUNICATIONS_UAT_USER_IDS: "" }, () => {
    assert.equal(isCommunicationsUatFeatureEnabled(), false);
  });
  withEnvironment({ ...enabled, SAGA_COMMUNICATIONS_UAT_SCHOOL_IDS: "" }, () => {
    assert.equal(isCommunicationsUatFeatureEnabled(), false);
  });
  withEnvironment({ ...enabled, SAGA_COMMUNICATIONS_UAT_ENABLED: "TRUE" }, () => {
    assert.equal(isCommunicationsUatFeatureEnabled(), false);
  });
  withEnvironment({
    SAGA_COMMUNICATIONS_UAT_ENABLED: "true",
    SAGA_COMMUNICATIONS_UAT_SCHOOL_IDS: "school-uat-1",
    SAGA_COMMUNICATIONS_UAT_USER_IDS: "teacher-uat-1"
  }, () => {
    assert.equal(isCommunicationsUatFeatureEnabled(), false);
    assert.equal(isCommunicationsUatEnabledForUser(teacher), false);
  });
});

test("only exact allowlisted teacher/student accounts at the allowlisted school are enabled", () => {
  withEnvironment(enabled, () => {
    assert.equal(isCommunicationsUatFeatureEnabled(), true);
    assert.deepEqual(getCommunicationsUatUserIds(), ["teacher-uat-1", "student-uat-1"]);
    assert.equal(isCommunicationsUatEnabledForUser(teacher), true);
    assert.equal(isCommunicationsUatEnabledForUser(student), true);
    assert.equal(isCommunicationsUatEnabledForUser({ ...teacher, id: "teacher-other" }), false);
    assert.equal(isCommunicationsUatEnabledForUser({ ...student, schoolId: "school-other" }), false);
    assert.equal(isCommunicationsUatEnabledForUser({ ...teacher, role: "TENANT_MANAGER" }), false);
    assert.equal(isCommunicationsUatEnabledForUser({ ...student, isDemo: true }), false);
    assert.equal(isCommunicationsUatEnabledForUser(null), false);
  });
});

test("local runtimes, Vercel Preview and Development deployments cannot enable Production UAT", () => {
  withEnvironment({ ...enabled, VERCEL: "1", VERCEL_ENV: "preview" }, () => {
    assert.equal(isCommunicationsUatFeatureEnabled(), false);
    assert.equal(isCommunicationsUatEnabledForUser(teacher), false);
  });
  withEnvironment({ ...enabled, VERCEL: "1", VERCEL_ENV: "development" }, () => {
    assert.equal(isCommunicationsUatFeatureEnabled(), false);
  });
  withEnvironment({ ...enabled, VERCEL: "1", VERCEL_ENV: "production" }, () => {
    assert.equal(isCommunicationsUatFeatureEnabled(), true);
    assert.equal(isCommunicationsUatEnabledForUser(teacher), true);
  });
});

test("allowlist parsing trims entries and does not permit prefix or substring matches", () => {
  withEnvironment({
    ...enabled,
    SAGA_COMMUNICATIONS_UAT_SCHOOL_IDS: " school-uat-1 , school-uat-2 ",
    SAGA_COMMUNICATIONS_UAT_USER_IDS: " teacher-uat-1 , student-uat-1 "
  }, () => {
    assert.equal(isCommunicationsUatEnabledForUser(teacher), true);
    assert.equal(isCommunicationsUatEnabledForUser({ ...teacher, id: "teacher-uat-10" }), false);
  });
});

test("all Portal Chat, Google Chat, and School Announcements entry points are gated", () => {
  const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
  const sources = [
    ["../src/lib/class-chat-access.ts", /isCommunicationsUatEnabledForUser\(user\)/],
    ["../src/app/api/portal-chat/route.ts", /isCommunicationsUatEnabledForUser\(user\)/],
    ["../src/app/api/class-chats/route.ts", /isCommunicationsUatEnabledForUser\(user\)/],
    ["../src/app/api/school-announcements/route.ts", /isCommunicationsUatEnabledForUser\(user\)/],
    ["../src/app/api/teacher/school-announcements/[announcementId]/route.ts", /isCommunicationsUatEnabledForUser\(teacher\)/],
    ["../src/app/api/teacher/google-chat/connect/route.ts", /isCommunicationsUatEnabledForUser\(teacher\)/],
    ["../src/app/api/teacher/google-chat/connection/route.ts", /isCommunicationsUatEnabledForUser\(teacher\)/],
    ["../src/app/api/teacher/google-chat/spaces/route.ts", /isCommunicationsUatEnabledForUser\(teacher\)/],
    ["../src/app/api/teacher/google-chat/subjects/[subjectId]/space/route.ts", /isCommunicationsUatEnabledForUser\(teacher\)/],
    ["../src/app/api/teacher/google-chat/subjects/[subjectId]/sync/route.ts", /isCommunicationsUatEnabledForUser\(teacher\)/],
    ["../src/app/[schoolId]/[page]/page.tsx", /isCommunicationsUatEnabledForUser\(user\)/],
    ["../src/components/Portal.tsx", /communicationsUatEnabled && tab === "chats"/],
    ["../src/components/MobileBottomNavigation.tsx", /visibleItems = items\.filter\(item => communicationsUatEnabled/],
    ["../src/components/StudentClassWorkspace.tsx", /portalChatEnabled &&/]
  ];
  for (const [path, pattern] of sources) {
    assert.match(read(path), pattern, `${path} must enforce the communications UAT boundary`);
  }
});

test("Google Chat provisioning and enrollment callbacks cannot create external side effects outside UAT", () => {
  const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
  const chat = read("../src/lib/google-chat.ts");
  const provisioning = read("../src/lib/google-chat-provisioning.ts");
  const classCreate = read("../src/app/api/teacher/subjects/route.ts");
  const controls = read("../src/components/GoogleChatControls.tsx");
  assert.match(chat, /isCommunicationsUatEnabledForUser\(\{ \.\.\.user, role: "TEACHER" \}\)/);
  assert.match(chat, /not-in-uat-cohort/);
  assert.match(chat, /isCommunicationsUatFeatureEnabled\(\)/);
  assert.match(provisioning, /isUatTeacher\(input\.schoolId, input\.teacherId\)/);
  assert.match(provisioning, /isCommunicationsUatEnabledForUser\(\{ id: input\.studentId, schoolId: input\.schoolId, role: "STUDENT" \}\)/);
  assert.match(provisioning, /studentUserId: \{ in: cohortStudentIds \}/);
  assert.match(controls, /UAT cohort sync processed/);
  assert.match(classCreate, /if \(isCommunicationsUatEnabledForUser\(teacher\)\)/);
});
