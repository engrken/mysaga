"use client";
import FeedbackDialog from "./FeedbackDialog";

import Link from "next/link";
import { useState, type ReactNode, type CSSProperties } from "react";
import styles from "./DemoWorkspace.module.css";
import OverviewDashboard from "./student-portal/OverviewDashboard";
import { STUDENT_PORTAL_ACCENTS, STUDENT_PORTAL_DEFAULTS, type StudentGradeSummary, type StudentPortalPreferences, safeStudentBackgroundUrl } from "./student-portal/types";

type DemoRole = "teacher" | "student" | "admin";
type DemoTab = "overview" | "scorebook" | "attendance" | "publication" | "grades" | "simulator" | "activities" | "schools";
type Attendance = "PRESENT" | "ABSENT" | "EXCUSED";
type GradeStatus = "DRAFT" | "SUBMITTED" | "VERIFIED";
type Marks = Record<string, Record<string, Record<string, number | null>>>;
type AttendanceBook = Record<string, Record<string, Attendance>>;

const students = [
  { id: "s1", number: "DEMO-2026-001", name: "Mika Cruz" },
  { id: "s2", number: "DEMO-2026-002", name: "Alex Santos" },
  { id: "s3", number: "DEMO-2026-003", name: "Sam Rivera" },
  { id: "s4", number: "DEMO-2026-004", name: "Casey Reyes" },
  { id: "s5", number: "DEMO-2026-005", name: "Jamie Navarro" },
  { id: "s6", number: "DEMO-2026-006", name: "Taylor Garcia" }
] as const;
const classes = [
  { id: "ece18", code: "ECE 18", title: "Wireless Communications", schedule: "Mon & Wed · 9:00–10:30 AM", instructor: "Prof. Andrea Flores" },
  { id: "ece23", code: "ECE 23", title: "Microprocessor Systems", schedule: "Tue & Thu · 1:00–2:30 PM", instructor: "Prof. Andrea Flores" }
] as const;
const assessmentItems = [
  { id: "exam", title: "Major Exam", max: 100, weight: 50 },
  { id: "quiz", title: "Quizzes", max: 50, weight: 25 },
  { id: "exercise", title: "Exercises", max: 40, weight: 15 }
] as const;

function seedMarks(): Marks {
  const sample = [
    [[85, 43, 37], [91, 44, 36], [77, 39, 31], [89, 47, 38], [72, 35, 29], [94, 46, 39]],
    [[82, 41, 35], [87, 46, 37], [79, 40, 33], [92, 45, 38], [74, 36, 30], [95, 48, 39]]
  ];
  const book: Marks = {};
  classes.forEach((course, ci) => {
    book[course.id] = {};
    students.forEach((student, si) => {
      book[course.id][student.id] = Object.fromEntries(
        assessmentItems.map((item, ai) => [item.id, sample[ci][si][ai]])
      );
    });
  });
  return book;
}
function seedAttendance(): AttendanceBook {
  return Object.fromEntries(classes.map(course => [course.id, Object.fromEntries(
    students.map((student, index) => [student.id, index === 4 ? "ABSENT" : index === 2 ? "EXCUSED" : "PRESENT"])
  )])) as AttendanceBook;
}
function seedStatuses(): Record<string, GradeStatus> { return { ece18: "DRAFT", ece23: "SUBMITTED" }; }
function seedVisibility(): Record<string, boolean> { return { ece18: true, ece23: true }; }
function scorePercent(courseId: string, studentId: string, marks: Marks, attendance: AttendanceBook, predictedExam?: number) {
  const scores = marks[courseId]?.[studentId] || {};
  const weighted = assessmentItems.reduce((sum, item) => {
    const score = item.id === "exam" && predictedExam !== undefined ? predictedExam : scores[item.id];
    return sum + (score == null ? 0 : score / item.max * item.weight);
  }, 0);
  const mark = attendance[courseId]?.[studentId] || "PRESENT";
  const attended = mark === "PRESENT" ? 10 : mark === "EXCUSED" ? 5 : 0;
  return Math.round((weighted + attended) * 100) / 100;
}
function gradeEquivalent(percent: number) {
  return percent >= 90 ? "1.00" : percent >= 85 ? "1.50" : percent >= 80 ? "2.00" : percent >= 75 ? "3.00" : "5.00";
}
const roleOptions: { role: DemoRole; icon: string; title: string; subtitle: string; description: string }[] = [
  { role: "teacher", icon: "▤", title: "Teacher", subtitle: "Class records & attendance", description: "Try a workbook-style scorebook, mark attendance, and preview grade publication." },
  { role: "student", icon: "✦", title: "Student", subtitle: "Grades, activities & simulation", description: "Explore personal grades, open a sample quiz, and try a local-only file attachment submission." },
  { role: "admin", icon: "▦", title: "Platform Administrator", subtitle: "Tenant overview (read-only)", description: "Preview school-level statistics and subscription summaries with fictional data." }
];
const menus: Record<DemoRole, { id: DemoTab; label: string; symbol: string }[]> = {
  teacher: [
    { id: "overview", label: "Overview", symbol: "◫" },
    { id: "scorebook", label: "Record Scores", symbol: "▦" },
    { id: "attendance", label: "Attendance", symbol: "▣" },
    { id: "publication", label: "Grade Submission", symbol: "✓" }
  ],
  student: [
    { id: "overview", label: "Overview", symbol: "◫" },
    { id: "activities", label: "Activities & submissions", symbol: "↥" },
    { id: "grades", label: "My Grades", symbol: "▦" },
    { id: "simulator", label: "Grade Simulator", symbol: "◈" }
  ],
  admin: [
    { id: "overview", label: "Overview", symbol: "◫" },
    { id: "schools", label: "School Workspaces", symbol: "▤" }
  ]
};

export default function DemoWorkspace() {
  const [role, setRole] = useState<DemoRole | null>(null);
  const [tab, setTab] = useState<DemoTab>("overview");
  const [activeClass, setActiveClass] = useState<string>("ece18");
  const [marks, setMarks] = useState<Marks>(seedMarks);
  const [attendance, setAttendance] = useState<AttendanceBook>(seedAttendance);
  const [statuses, setStatuses] = useState<Record<string, GradeStatus>>(seedStatuses);
  const [visible, setVisible] = useState<Record<string, boolean>>(seedVisibility);
  const [predicted, setPredicted] = useState<number>(95);
  const [notice, setNotice] = useState("");
  const [demoEssayText, setDemoEssayText] = useState("");
  const [demoEssayFiles, setDemoEssayFiles] = useState<{ name: string; size: number; type: string }[]>([]);
  const [demoEssaySubmitted, setDemoEssaySubmitted] = useState(false);
  const [studentPreferences, setStudentPreferences] = useState<StudentPortalPreferences>(STUDENT_PORTAL_DEFAULTS);
  const [studentCustomizerRequested, setStudentCustomizerRequested] = useState(false);
  const [studentLayoutResetVersion, setStudentLayoutResetVersion] = useState(0);
  const selectedCourse = classes.find(course => course.id === activeClass) || classes[0];
  const currentStatus = statuses[activeClass];
  const canEdit = currentStatus === "DRAFT";
  const student = students[0];
  const demoStudentGrades: StudentGradeSummary[] = classes.map(course => {
    const courseScores = marks[course.id]?.[student.id] || {};
    const mark = attendance[course.id]?.[student.id] || "PRESENT";
    const absent = mark === "ABSENT" ? 1 : 0;
    const present = mark === "PRESENT" ? 1 : 0;
    const excused = mark === "EXCUSED" ? 1 : 0;
    const counted = present + absent;
    return {
      id: course.id,
      code: course.code,
      title: course.title,
      teacher: course.instructor,
      term: "1st Semester",
      academicYear: "2026-2027",
      schedule: course.schedule,
      status: statuses[course.id],
      percent: visible[course.id] ? scorePercent(course.id, student.id, marks, attendance) : null,
      finalGrade: visible[course.id] ? gradeEquivalent(scorePercent(course.id, student.id, marks, attendance)) : null,
      itemCount: assessmentItems.length,
      recordedCount: Object.values(courseScores).filter(value => value !== null).length,
      attendanceSummary: { absent, present, late: 0, excused, counted, percent: counted ? absent / counted * 100 : null }
    };
  });
  const demoAttendanceWarnings = demoStudentGrades.filter(grade => grade.attendanceSummary?.percent !== null && (grade.attendanceSummary?.percent ?? 0) >= 20);
  const resetStudentLayout = () => {
    setStudentPreferences(STUDENT_PORTAL_DEFAULTS);
    setStudentCustomizerRequested(false);
    setStudentLayoutResetVersion(version => version + 1);
    setNotice("Student layout restored to its default. Demo data was not changed.");
  };
  const launchRole = (next: DemoRole) => { setRole(next); setTab("overview"); setNotice(""); };
  const reset = () => {
    setMarks(seedMarks());
    setAttendance(seedAttendance());
    setStatuses(seedStatuses());
    setVisible(seedVisibility());
    setPredicted(95);
    setDemoEssayText("");
    setDemoEssayFiles([]);
    setDemoEssaySubmitted(false);
    setStudentPreferences(STUDENT_PORTAL_DEFAULTS);
    setStudentCustomizerRequested(false);
    setStudentLayoutResetVersion(version => version + 1);
    setNotice("Sample records and the student layout were restored. No real SAGA records were affected.");
  };
  const setScore = (studentId: string, assessmentId: string, max: number, raw: string) => {
    const parsed = raw === "" ? null : Number(raw);
    if (parsed !== null && (!Number.isFinite(parsed) || parsed < 0 || parsed > max)) return;
    setMarks(previous => ({
      ...previous,
      [activeClass]: {
        ...previous[activeClass],
        [studentId]: { ...previous[activeClass][studentId], [assessmentId]: parsed }
      }
    }));

  };
  const setAttendanceMark = (studentId: string, mark: Attendance) => {
    setAttendance(previous => ({
      ...previous,
      [activeClass]: { ...previous[activeClass], [studentId]: mark }
    }));
    setNotice("Attendance updated in this browser only.");
  };
  const setGradeStatus = (status: GradeStatus) => {
    setStatuses(previous => ({ ...previous, [activeClass]: status }));
    setNotice(status === "VERIFIED"
      ? "Simulated Registrar confirmation completed. No official grade was changed."
      : status === "SUBMITTED" ? "Demo grades submitted for review (simulation only)."
      : "Demo grades recalled to draft for editing.");
  };
  const averageFor = (id: string) => Math.round(students.reduce(
    (sum, person) => sum + scorePercent(id, person.id, marks, attendance), 0
  ) / students.length * 10) / 10;
  const isStudent = role === "student";
  const pageTitle = menus[role || "teacher"].find(item => item.id === tab)?.label || "Overview";

  return <main className={styles.shell} data-student-glass-theme={isStudent ? studentPreferences.theme : undefined} data-student-wallpaper={isStudent ? studentPreferences.wallpaper : undefined} style={{ "--student-accent": isStudent ? STUDENT_PORTAL_ACCENTS[studentPreferences.accent].color : undefined, "--student-wallpaper-image": isStudent && studentPreferences.wallpaper === "custom" && safeStudentBackgroundUrl(studentPreferences.customBackgroundUrl) ? `url("${safeStudentBackgroundUrl(studentPreferences.customBackgroundUrl)}")` : "none" } as CSSProperties}>
    <div className={styles.topbar}>
      <Link className={styles.logo} href="/" aria-label="SAGA Portal home">
        <span className={styles.logoMark}>S</span><span><strong>SAGA</strong><small>PORTAL DEMO</small></span>
      </Link>
      <div className={styles.topActions}>
        {role && <button type="button" className={styles.textButton} onClick={() => { setRole(null); setNotice(""); }}>Switch role</button>}
        <Link className={styles.primaryLink} href="/register">Create an account</Link>
        <Link className={styles.exitLink} href="/">Exit demo</Link>
      </div>
    </div>
    {!role ? <div className={styles.entry}>
      <div className={styles.entryHeader}>
        <span className={styles.kicker}>INTERACTIVE PRODUCT TOUR</span>
        <h1>Test SAGA Portal</h1>
        <p>See how SAGA helps teachers organize class records and students follow academic progress. Choose an experience below—no account or password needed.</p>
      </div>
      <div className={styles.roleGrid}>
        {roleOptions.map(item => <article className={styles.roleCard} key={item.role}>
          <span className={styles.roleIcon} aria-hidden="true">{item.icon}</span>
          <h2>{item.title}</h2><span className={styles.roleSubtitle}>{item.subtitle}</span>
          <p>{item.description}</p>
          <button type="button" className={styles.roleButton} onClick={() => launchRole(item.role)}>Explore {item.role === "admin" ? "Administrator" : item.title} <span aria-hidden="true">→</span></button>
        </article>)}
      </div>
      <p className={styles.disclaimer}>All names, grades, schools, and analytics in this demo are fictional. Interactions stay in your browser and reset when you refresh or leave the page. This is a guided simulation, not a sign-in to the real SAGA portal.</p>
    </div> : <>
      <div className={styles.safetyBar} role="status"><span className={styles.liveDot}/> <strong>DEMO MODE</strong><span>Fictional data only · Local simulation · No account access</span>{isStudent && tab === "overview" && <><button type="button" onClick={() => setStudentPreferences(current => ({ ...current, theme: "dark-glass" }))}>Try Dark Glass</button><button type="button" onClick={resetStudentLayout}>Reset Layout</button></>}<button type="button" onClick={reset}>↺ Reset demo</button></div>
      <div className={styles.workspace}>
        <aside className={styles.sidebar} aria-label="Demo navigation">
          <div className={styles.schoolTag}><span className={styles.schoolMark}>SC</span><span><strong>SAGA Sample College</strong><small>Demonstration workspace</small></span></div>
          <p className={styles.sideLabel}>EXPLORE</p>
          <nav className={styles.sidebarNav}>
            {menus[role].map(item => <button key={item.id} type="button" aria-current={tab === item.id ? "page" : undefined} className={tab === item.id ? styles.navActive : styles.navItem} onClick={() => { setTab(item.id); setNotice(""); }}><span aria-hidden="true">{item.symbol}</span>{item.label}</button>)}
          </nav>
          <div className={styles.sideFoot}><strong>Sample account</strong><span>{role === "teacher" ? "Prof. Andrea Flores" : isStudent ? student.name : "SAGA Platform Manager"}</span><small>{role === "admin" ? "Read-only demonstration" : "Illustrative academic data"}</small></div>
        </aside>
        <section className={styles.mainContent}>
          <div className={styles.pageHead}>
            <div><span className={styles.kicker}>{role === "teacher" ? "TEACHER PORTAL" : isStudent ? "STUDENT PORTAL" : "TENANT MANAGEMENT PREVIEW"}</span><h1>{pageTitle}</h1><p>{role === "teacher" ? "Manage two sample ECE classes." : isStudent ? "Explore sample academic progress and grades." : "Review fictional school activity without administrative privileges."}</p></div>
            {isStudent && tab === "overview" && <button type="button" className={styles.switchButton} onClick={() => setStudentCustomizerRequested(true)}>Customize layout</button>}<button type="button" className={styles.switchButton} onClick={() => setRole(null)}>Change experience</button>
          </div>
          <FeedbackDialog open={Boolean(notice)} variant="success" title="Demo action completed" message={notice} onClose={() => setNotice("")} />
          {role === "teacher" && <div className={styles.classSelect}><label htmlFor="demo-class">Current class</label><select id="demo-class" value={activeClass} onChange={event => { setActiveClass(event.target.value); setNotice(""); }}>{classes.map(course => <option key={course.id} value={course.id}>{course.code} — {course.title}</option>)}</select><span>{selectedCourse.schedule}</span></div>}

          {role === "teacher" && tab === "overview" && <>
            <div className={styles.metrics}>
              <Metric label="Active Classes" value="2" hint="A.Y. 2026–2027" />
              <Metric label="Sample Students" value={String(students.length)} hint="Per class" />
              <Metric label="Class Average" value={String(averageFor(activeClass)) + "%"} hint={selectedCourse.code} />
              <Metric label="Pending Submission" value={String(classes.filter(c => statuses[c.id] === "DRAFT").length)} hint="Draft gradebooks" />
            </div>
            <Panel title="My Classes" subtitle="Choose a class to view its sample electronic class record.">
              <div className={styles.tableScroll}><table className={styles.table}><thead><tr><th>Course</th><th>Students</th><th>Average</th><th>Status</th><th>Action</th></tr></thead><tbody>{classes.map(course => <tr key={course.id}><td><strong>{course.code}</strong><small>{course.title}</small></td><td>{students.length}</td><td>{averageFor(course.id)}%</td><td><Status status={statuses[course.id]}/></td><td><button type="button" className={styles.inlineButton} onClick={() => { setActiveClass(course.id); setTab("scorebook"); }}>Open gradebook →</button></td></tr>)}</tbody></table></div>
            </Panel>
            <div className={styles.hint}>Try Record Scores to edit a mark, then visit My Grades in the Student demo to see the result in this browser session.</div>
          </>}

          {role === "teacher" && tab === "scorebook" && <Panel title={selectedCourse.code + " · Record Scores"} subtitle="Workbook-style sample: scores update weighted percentages immediately. Fields are editable only while the class is in Draft.">
            {!canEdit && <div className={styles.hint}>This sample class is {currentStatus.toLowerCase()}. Go to Grade Submission and choose Recall to Draft before editing scores.</div>}
            <div className={styles.tableScroll}><table className={styles.table}><thead><tr><th className={styles.nameCol}>Student</th>{assessmentItems.map(item => <th key={item.id}>{item.title}<small>{item.weight}% · /{item.max}</small></th>)}<th>Attendance<small>10%</small></th><th>Equivalent<small>of course grade</small></th></tr></thead><tbody>{students.map(person => <tr key={person.id}><td><strong>{person.name}</strong></td>{assessmentItems.map(item => <td key={item.id}><input type="number" aria-label={person.name + " " + item.title} className={styles.scoreInput} min="0" max={item.max} step="1" disabled={!canEdit} value={marks[activeClass]?.[person.id]?.[item.id] ?? ""} onChange={event => setScore(person.id, item.id, item.max, event.target.value)}/></td>)}<td>{attendance[activeClass]?.[person.id] === "PRESENT" ? "Present" : attendance[activeClass]?.[person.id] === "EXCUSED" ? "Excused" : "Absent"}</td><td><strong>{scorePercent(activeClass, person.id, marks, attendance).toFixed(2)}%</strong></td></tr>)}</tbody></table></div>
            <p className={styles.smallPrint}>Demo calculation: Major Exam 50%, Quizzes 25%, Exercises 15%, Attendance 10%. These illustrative percentages are not an institution's official transmutation scale.</p>
          </Panel>}

          {role === "teacher" && tab === "attendance" && <Panel title={selectedCourse.code + " · Attendance"} subtitle="Try recording a sample class meeting. Each change stays in local browser memory.">
            {!canEdit && <div className={styles.hint}>Recall this gradebook to Draft under Grade Submission to edit its attendance.</div>}
            <div className={styles.tableScroll}><table className={styles.table}><thead><tr><th>Student</th><th>Attendance</th></tr></thead><tbody>{students.map(person => <tr key={person.id}><td><strong>{person.name}</strong></td><td><select className={styles.attendanceSelect} aria-label={"Attendance for " + person.name} value={attendance[activeClass]?.[person.id]} disabled={!canEdit} onChange={event => setAttendanceMark(person.id, event.target.value as Attendance)}><option value="PRESENT">Present</option><option value="ABSENT">Absent</option><option value="EXCUSED">Excused</option></select></td></tr>)}</tbody></table></div>
          </Panel>}

          {role === "teacher" && tab === "publication" && <Panel title="Grade Submission & Visibility" subtitle="Preview the existing SAGA class statuses and control what a sample student can see.">
            <div className={styles.publicationGrid}>
              <div><span className={styles.metaLabel}>CLASS STATUS</span><p><Status status={currentStatus}/></p><span className={styles.metaLabel}>STUDENT VISIBILITY</span><p><strong>{visible[activeClass] ? "Visible to students" : "Hidden from students"}</strong></p></div>
              <div className={styles.publicationActions}>
                <button type="button" className={styles.outlineButton} onClick={() => { setVisible(previous => ({ ...previous, [activeClass]: !previous[activeClass] })); setNotice("Sample student visibility changed in this browser only."); }}>{visible[activeClass] ? "Hide sample grades" : "Show sample grades"}</button>
                {currentStatus === "DRAFT" ? <button type="button" className={styles.actionButton} onClick={() => setGradeStatus("SUBMITTED")}>Submit demo grades</button> : <>
                  {currentStatus === "SUBMITTED" && <button type="button" className={styles.actionButton} onClick={() => setGradeStatus("VERIFIED")}>Simulate Registrar confirmation</button>}
                  <button type="button" className={styles.outlineButton} onClick={() => setGradeStatus("DRAFT")}>Recall to Draft</button>
                </>}
              </div>
            </div>
            <p className={styles.smallPrint}>This only simulates Teacher actions currently present in SAGA; it does not contact the Registrar or authorize actual grade changes.</p>
          </Panel>}

          {role === "student" && tab === "overview" && <OverviewDashboard
            key={`demo-student-layout-${studentLayoutResetVersion}`}
            fullName={student.name}
            schoolSlug="demo"
            academicYear="2026-2027"
            term="1st Semester"
            grades={demoStudentGrades}
            attendanceWarnings={demoAttendanceWarnings}
            preferences={studentPreferences}
            onPreferencesChange={setStudentPreferences}
            onReset={resetStudentLayout}
            storageReady={true}
            customizerRequested={studentCustomizerRequested}
            onCustomizerOpened={() => setStudentCustomizerRequested(false)}
            demoMode={true}
          />}

          {role === "student" && tab === "activities" && <Panel title="Class Activities & submissions" subtitle="A local student walkthrough of the essay quiz and supporting file attachments.">
            <div className="d-grid gap-3">
              <div className="border rounded p-3">
                <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
                  <div><span className="small text-primary fw-semibold">ECE 23 · MICROPROCESSOR SYSTEMS</span>
                    <h3 className="h6 mb-1">Quiz · ESP32 Laboratory Reflection</h3>
                    <small className="text-secondary">5 points · Essay response · Teacher review required</small>
                  </div>
                  <span className="badge text-bg-light">{demoEssaySubmitted ? "Submitted" : "In progress"}</span>
                </div>
                <p className="mb-2"><strong>Question 1.</strong> Explain how you configured the ESP32 and verified that the sensor readings were transmitted successfully. Include any supporting screenshots, code files, or a short report.</p>
                <label className="form-label small fw-semibold" htmlFor="demo-essay-answer">Your written response</label>
                <textarea id="demo-essay-answer" className="form-control" rows={5} maxLength={5000}
                  value={demoEssayText} disabled={demoEssaySubmitted}
                  onChange={event => setDemoEssayText(event.target.value)} />
                <div className="d-grid gap-2 mt-3">
                  <label className="form-label small fw-semibold mb-0" htmlFor="demo-essay-files">Supporting files</label>
                  <input id="demo-essay-files" className="form-control form-control-sm" type="file" multiple
                    disabled={demoEssaySubmitted || demoEssayFiles.length >= 5}
                    onChange={event => {
                      const selected = Array.from(event.target.files ?? []).slice(0, Math.max(0, 5 - demoEssayFiles.length));
                      setDemoEssayFiles(current => [...current, ...selected.map(file => ({ name: file.name, size: file.size, type: file.type }))]);
                      event.target.value = "";
                      setNotice("Demo attachment selection updated locally. No file was uploaded to SAGA storage.");
                    }} />
                  <small className="text-secondary">This demo accepts up to five example files. Selection stays in this browser and never uploads to production.</small>
                  {demoEssayFiles.length > 0 && <ul className="small mb-0 ps-3">
                    {demoEssayFiles.map((file, index) => <li key={file.name + index}>{file.name} · {(file.size / 1024).toFixed(0)} KB</li>)}
                  </ul>}
                </div>
                {demoEssaySubmitted && <div className="alert alert-success mt-3 mb-0" role="status">
                  Demo response submitted successfully. The teacher-review state is now shown for this sample quiz.
                </div>}
                <div className="d-flex flex-wrap justify-content-end gap-2 mt-3">
                  {demoEssaySubmitted
                    ? <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setDemoEssaySubmitted(false)}>Edit demo response</button>
                    : <button type="button" className="btn btn-primary btn-sm"
                        disabled={!demoEssayText.trim() && demoEssayFiles.length === 0}
                        onClick={() => { setDemoEssaySubmitted(true); setNotice("Sample quiz response submitted in local demo mode only."); }}>
                        Submit demo response
                      </button>}
                  <button type="button" className="btn btn-outline-secondary btn-sm"
                    onClick={() => { setDemoEssayText(""); setDemoEssayFiles([]); setDemoEssaySubmitted(false); }}>
                    Reset sample activity
                  </button>
                </div>
              </div>
              <p className={styles.smallPrint}>The public demo is intentionally isolated from real accounts, LMS attempts, and Cloudflare R2. Use a verified student account to confirm the live upload and teacher download workflow.</p>
            </div>
          </Panel>}

          {role === "student" && tab === "grades" && <Panel title="My Academic Records" subtitle="Students can view only their own sample records here.">
            <div className={styles.tableScroll}><table className={styles.table}><thead><tr><th>Class</th><th>Weighted %</th><th>Sample Equivalent</th><th>Academic Status</th></tr></thead><tbody>{classes.map(course => <tr key={course.id}><td><strong>{course.code}</strong><small>{course.title}</small></td>{visible[course.id] ? <><td>{scorePercent(course.id, student.id, marks, attendance).toFixed(2)}%</td><td>{gradeEquivalent(scorePercent(course.id, student.id, marks, attendance))}</td><td><Status status={statuses[course.id]}/></td></> : <td colSpan={3}>Grades hidden by teacher</td>}</tr>)}</tbody></table></div>
            <p className={styles.smallPrint}>All grades are examples for demonstration and have no official academic validity.</p>
          </Panel>}

          {role === "student" && tab === "simulator" && <Panel title="Grade What-If Simulator" subtitle="Experiment with an alternative exam score. This never changes your actual—or simulated saved—grades.">
            <label className={styles.simLabel} htmlFor="demo-sim-course">Choose a class</label><select id="demo-sim-course" className={styles.simSelect} value={activeClass} onChange={event => setActiveClass(event.target.value)}>{classes.map(course => <option key={course.id} value={course.id}>{course.code} — {course.title}</option>)}</select>
            <label className={styles.simLabel} htmlFor="demo-predicted-score">Hypothetical Major Exam score (out of 100): <strong>{predicted}</strong></label><input className={styles.slider} id="demo-predicted-score" type="range" min="0" max="100" step="1" value={predicted} onChange={event => setPredicted(Number(event.target.value))}/>
            <div className={styles.simResults}><div><span>Recorded sample grade</span><strong>{scorePercent(activeClass, student.id, marks, attendance).toFixed(2)}%</strong></div><div><span>Predicted what-if grade</span><strong>{scorePercent(activeClass, student.id, marks, attendance, predicted).toFixed(2)}%</strong></div></div>
            <p className={styles.smallPrint}>The prediction modifies only the exam component for this view. No scores are saved, and the sample equivalent is illustrative.</p>
          </Panel>}

          {role === "admin" && tab === "overview" && <>
            <div className={styles.metrics}><Metric label="Sample Schools" value="3" hint="Fictional tenants" /><Metric label="Teacher Accounts" value="18" hint="Sample total" /><Metric label="Student Accounts" value="524" hint="Sample total" /><Metric label="Active Workspaces" value="2" hint="Sample status" /></div>
            <Panel title="Platform Snapshot" subtitle="Illustrative multi-school management view.">
              <div className={styles.adminPanels}><div><strong>School workspaces</strong><p>Review subscription and account totals from one place.</p></div><div><strong>Data separation</strong><p>Each live school's academic data is protected by tenant boundaries.</p></div><div><strong>Account verification</strong><p>Manage verified accounts through the authenticated administrator tools.</p></div></div>
              <button className={styles.inlineButton} type="button" onClick={() => setTab("schools")}>Explore fictional schools →</button>
            </Panel>
          </>}

          {role === "admin" && tab === "schools" && <Panel title="School Workspaces" subtitle="Read-only preview of tenant management. Editing subscriptions, accounts, or identities is intentionally unavailable in this public demo.">
            <div className={styles.tableScroll}><table className={styles.table}><thead><tr><th>School</th><th>Plan</th><th>Teachers</th><th>Students</th><th>Status</th></tr></thead><tbody>{[
              { name: "SAGA Sample College", plan: "Premium", teachers: 10, students: 310, active: true },
              { name: "Eastview Technical College", plan: "Free", teachers: 1, students: 86, active: true },
              { name: "Northfield Learning Institute", plan: "Premium", teachers: 7, students: 128, active: false }
            ].map(school => <tr key={school.name}><td><strong>{school.name}</strong></td><td>{school.plan}</td><td>{school.teachers}</td><td>{school.students}</td><td><span className={school.active ? styles.goodPill : styles.draftPill}>{school.active ? "Active" : "Suspended"}</span></td></tr>)}</tbody></table></div>
          </Panel>}
        </section>
      </div>
    </>}
  </main>;
}

function Status({ status }: { status: GradeStatus }) {
  return <span className={status === "VERIFIED" ? styles.goodPill : status === "SUBMITTED" ? styles.progressPill : styles.draftPill}>{status === "VERIFIED" ? "Verified" : status === "SUBMITTED" ? "Provisional" : "Draft"}</span>;
}
function Metric({ label, value, hint }: { label: string; value: string; hint: string }) {
  return <article className={styles.metric}><span>{label}</span><strong>{value}</strong><small>{hint}</small></article>;
}
function Panel({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return <section className={styles.panel}><header className={styles.panelHead}><h2>{title}</h2><p>{subtitle}</p></header>{children}</section>;
}
