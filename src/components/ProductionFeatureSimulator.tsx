"use client";

import { useEffect, useRef, useState, type ChangeEvent, type ClipboardEvent, type DragEvent, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import Image from "next/image";
import FeedbackDialog from "./FeedbackDialog";
import { DemoClassChatsHub } from "./DemoClassChats";
import {
  createDemoData, DEMO_ATTENDANCE_OPTIONS, DEMO_GRADE_TREE, attendanceKey, scoreKey,
  type DemoAnnouncement, type DemoAttendance, type DemoAssessment, type DemoLearningItem,
  type DemoLearningType, type DemoRole, type DemoSimulatorData
} from "@/lib/demo-simulator";
import { calculateGradeBreakdown, categoryAllocationError, findEquivalentBand, SAMPLE_GRADE_BANDS, type GradeCalculationCategory } from "@/lib/grades";
import styles from "./DemoWorkspace.module.css";

type Page = "overview" | "class-roll" | "learning" | "grading-setup" | "assessment-items" | "attendance" | "class-record" | "final-grades" | "analytics" | "announcements" | "class-chats" | "my-classes" | "my-learning" | "my-grades" | "my-submissions" | "grade-simulator" | "schools" | "student-directory";
type LocalImage = { name: string; url: string; size: number };
type LocalDocument = { name: string; type: string; url: string | null; size: number };
type LearningForm = { title: string; type: DemoLearningType; module: string; status: "DRAFT" | "PUBLISHED"; dueAt: string; content: string; perfectScore: number; categoryId: string };

const teacherMenu: { id: Page; label: string; section?: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "class-roll", label: "Class Roll", section: "CLASS WORKSPACE" },
  { id: "learning", label: "Learning Management" },
  { id: "grading-setup", label: "Grading Setup" },
  { id: "assessment-items", label: "Assessment Items" },
  { id: "attendance", label: "Attendance" },
  { id: "class-record", label: "Class Record" },
  { id: "final-grades", label: "Final Grades" },
  { id: "analytics", label: "Class Analytics" },
  { id: "announcements", label: "Announcements" },
  { id: "class-chats", label: "Class Chats", section: "COMMUNICATION" }
];
const studentMenu: { id: Page; label: string; section?: string }[] = [
  { id: "overview", label: "Overview" }, { id: "my-classes", label: "My Classes" },
  { id: "my-learning", label: "Learning Management" }, { id: "my-grades", label: "My Grades" },
  { id: "my-submissions", label: "My Submissions" }, { id: "grade-simulator", label: "Grade Simulator" },
  { id: "announcements", label: "Announcements" }, { id: "class-chats", label: "Class Chats", section: "COMMUNICATION" }
];
const adminMenu: { id: Page; label: string; section?: string }[] = [
  { id: "overview", label: "Overview" }, { id: "schools", label: "School Workspaces" },
  { id: "student-directory", label: "Student Directory" }
];
const blankLearningForm: LearningForm = {
  title: "", type: "LESSON", module: "Module 4", status: "DRAFT", dueAt: "",
  content: "", perfectScore: 20, categoryId: "quiz-assignment"
};

function createId(prefix: string) {
  return prefix + "-" + Math.random().toString(36).slice(2, 9);
}
function displayName(person: DemoSimulatorData["students"][number]) {
  return person.lastName + ", " + person.firstName;
}
function categoryName(categoryId: string) {
  return DEMO_GRADE_TREE.find(item => item.id === categoryId)?.name ?? "Unassigned";
}
function makeGradeCategories(data: DemoSimulatorData, classId: string, studentId: string): GradeCalculationCategory[] {
  return DEMO_GRADE_TREE.map(category => ({
    id: category.id,
    parentId: category.parentId,
    weight: category.id === "lecture" || category.id === "laboratory"
      ? (data.categoryWeights[category.id] ?? category.weight) : category.weight,
    conversionBase: 70,
    assessments: data.assessments.filter(item => item.classId === classId && item.categoryId === category.id).map(item => {
      const attendance = data.attendance[attendanceKey(classId, studentId)] ?? "PRESENT";
      const isAttendance = category.id === "attendance";
      return {
        title: item.title,
        maxScore: item.maxScore,
        dueDate: item.dueDate,
        scores: [{
          points: isAttendance
            ? attendance === "PRESENT" ? 100 : attendance === "LATE" ? 75 : attendance === "EXCUSED" ? null : 0
            : data.scores[scoreKey(classId, studentId, item.id)] ?? null,
          remark: isAttendance ? attendance : null
        }]
      };
    })
  }));
}
function calculateDemoGrade(data: DemoSimulatorData, classId: string, studentId: string) {
  const breakdown = calculateGradeBreakdown(makeGradeCategories(data, classId, studentId));
  const lecture = breakdown.domains.find(item => item.categoryId === "lecture")?.rawEquivalentPercent ?? null;
  const laboratory = breakdown.domains.find(item => item.categoryId === "laboratory")?.rawEquivalentPercent ?? null;
  const band = findEquivalentBand(breakdown.rawTotalPercent, [...SAMPLE_GRADE_BANDS]);
  return {
    lecture, laboratory, total: breakdown.totalPercent,
    finalGrade: band?.finalGrade ?? "—", remarks: band?.remarks ?? "Pending",
    breakdown
  };
}
function formatSize(size: number) {
  if (size < 1024) return size + " B";
  if (size < 1024 * 1024) return (size / 1024).toFixed(1) + " KB";
  return (size / (1024 * 1024)).toFixed(2) + " MB";
}
function downloadCsv(filename: string, rows: string[][]) {
  const csv = rows.map(row => row.map(value => '"' + String(value ?? "").replaceAll('"', '""') + '"').join(",")).join("\r\n");
  const blob = new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

export default function ProductionFeatureSimulator() {
  const [role, setRole] = useState<DemoRole | null>(null);
  const [page, setPage] = useState<Page>("overview");
  const [data, setData] = useState<DemoSimulatorData>(() => createDemoData());
  const [activeClassId, setActiveClassId] = useState("demo-ece18");
  const [notice, setNotice] = useState("");
  const [learningEditor, setLearningEditor] = useState<string | null>(null);
  const [learningForm, setLearningForm] = useState<LearningForm>(blankLearningForm);
  const [activeLearningItem, setActiveLearningItem] = useState<string | null>(null);
  const [submissionAnswer, setSubmissionAnswer] = useState("");
  const [submissionFiles, setSubmissionFiles] = useState<string[]>([]);
  const [announcementTitle, setAnnouncementTitle] = useState("");
  const [announcementBody, setAnnouncementBody] = useState("");
  const [studentName, setStudentName] = useState("");
  const [studentNumber, setStudentNumber] = useState("");
  const [canvasImages, setCanvasImages] = useState<LocalImage[]>([]);
  const [documentPreview, setDocumentPreview] = useState<LocalDocument | null>(null);
  const [predictedScore, setPredictedScore] = useState(90);
  const [predictedAssessmentId, setPredictedAssessmentId] = useState("");
  const imageUrls = useRef<string[]>([]);
  const documentUrls = useRef<string[]>([]);

  useEffect(() => () => {
    imageUrls.current.forEach(url => URL.revokeObjectURL(url));
    documentUrls.current.forEach(url => URL.revokeObjectURL(url));
  }, []);

  const classes = data.classes;
  const currentClass = classes.find(item => item.id === activeClassId) ?? classes[0];
  const currentItems = data.learningItems.filter(item => item.classId === activeClassId);
  const selectedLearningItem = currentItems.find(item => item.id === activeLearningItem) ?? null;
  const student = data.students.find(item => item.id === data.selectedStudentId) ?? data.students[0];
  const submissions = data.submissions.filter(item => item.classId === activeClassId);
  const gradeStatus = data.gradeStatus[activeClassId] ?? "DRAFT";
  const gradeableAssessments = data.assessments.filter(item => item.classId === activeClassId && item.categoryId !== "attendance");
  const categoryError = categoryAllocationError(DEMO_GRADE_TREE.map(item => ({
    id: item.id, parentId: item.parentId,
    weight: item.id === "lecture" || item.id === "laboratory" ? data.categoryWeights[item.id] ?? item.weight : item.weight
  })));
  const studentGrade = calculateDemoGrade(data, activeClassId, student.id);

  function resetAll() {
    setData(createDemoData());
    setPage("overview");
    setRole(null);
    setActiveClassId("demo-ece18");
    setLearningEditor(null);
    setLearningForm(blankLearningForm);
    setActiveLearningItem(null);
    setSubmissionAnswer("");
    setSubmissionFiles([]);
    setCanvasImages([]);
    setDocumentPreview(null);
    setNotice("All fictional records and local changes have been reset.");
  }
  function switchRole(next: DemoRole) {
    setRole(next);
    setPage("overview");
    setNotice("");
  }
  function addLocalImages(files: File[]) {
    const previews = files.filter(file => file.type.startsWith("image/")).slice(0, 5).map(file => {
      const url = URL.createObjectURL(file);
      imageUrls.current.push(url);
      return { name: file.name, url, size: file.size };
    });
    if (!previews.length) return;
    setCanvasImages(current => [...current, ...previews].slice(-5));
    setNotice("Image preview added to the sample Content Canvas. It stays in the browser and is not uploaded to R2 or a server.");
  }
  function handleCanvasPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(event.clipboardData.items).filter(item => item.kind === "file")
      .map(item => item.getAsFile()).filter((file): file is File => Boolean(file));
    if (files.length) {
      event.preventDefault();
      addLocalImages(files);
    }
  }
  function handleCanvasDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    addLocalImages(Array.from(event.dataTransfer.files));
  }
  function handleDocumentSelection(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    const url = file.type === "application/pdf" ? URL.createObjectURL(file) : null;
    if (url) documentUrls.current.push(url);
    setDocumentPreview({ name: file.name, type: file.type || "application/octet-stream", size: file.size, url });
    setNotice("Selected document is available only for a local browser preview; it was not uploaded to storage or Drive.");
    event.target.value = "";
  }
  function beginLearningEdit(item?: DemoLearningItem) {
    if (item) {
      setLearningEditor(item.id);
      setLearningForm({
        title: item.title, type: item.type, module: item.module, status: item.status,
        dueAt: item.dueAt, content: item.content, perfectScore: item.perfectScore || 20,
        categoryId: item.assessmentId ? data.assessments.find(record => record.id === item.assessmentId)?.categoryId ?? "quiz-assignment" : "quiz-assignment"
      });
      setActiveLearningItem(item.id);
    } else {
      setLearningEditor("__new__");
      setLearningForm(blankLearningForm);
      setActiveLearningItem(null);
      setCanvasImages([]);
      setDocumentPreview(null);
    }
  }
  function saveLearningItem(event: FormEvent) {
    event.preventDefault();
    if (!learningForm.title.trim()) return;
    const editing = learningEditor !== null && learningEditor !== "__new__";
    const existing = editing ? data.learningItems.find(item => item.id === learningEditor) : undefined;
    const id = existing?.id ?? createId("demo-learning");
    let assessmentId = existing?.assessmentId;
    let nextAssessments = data.assessments;
    if (learningForm.type === "QUIZ" || learningForm.type === "ASSIGNMENT") {
      assessmentId = assessmentId ?? activeClassId + "-" + id + "-assessment";
      const linked: DemoAssessment = {
        id: assessmentId, classId: activeClassId, title: learningForm.title.trim(),
        categoryId: learningForm.categoryId, maxScore: Math.max(1, learningForm.perfectScore),
        dueDate: learningForm.dueAt.slice(0, 10),
        linkedLearningItemId: id
      };
      nextAssessments = existing?.assessmentId
        ? data.assessments.map(item => item.id === assessmentId ? linked : item)
        : [...data.assessments, linked];
    } else if (assessmentId) {
      nextAssessments = data.assessments.filter(item => item.id !== assessmentId);
      assessmentId = undefined;
    }
    const item: DemoLearningItem = {
      id, classId: activeClassId, title: learningForm.title.trim(), type: learningForm.type,
      module: learningForm.module.trim() || "General", status: learningForm.status,
      dueAt: learningForm.dueAt, content: learningForm.content,
      perfectScore: learningForm.perfectScore, assessmentId,
      attachments: existing?.attachments ?? [], materialLinks: existing?.materialLinks ?? []
    };
    setData(current => ({
      ...current, assessments: nextAssessments,
      learningItems: existing
        ? current.learningItems.map(record => record.id === id ? item : record)
        : [...current.learningItems, item]
    }));
    setLearningEditor(null);
    setLearningForm(blankLearningForm);
    setCanvasImages([]);
    setNotice(existing ? "Learning item edited and its linked Assessment Item synchronized." : "Learning item created. Quiz/Assignment scorebook linking was simulated by stable ID.");
  }
  function removeLearningItem(item: DemoLearningItem) {
    const hasStudentWork = data.submissions.some(record => record.learningItemId === item.id && record.status !== "DRAFT");
    if (hasStudentWork) {
      setNotice("Deletion blocked: sample student work already exists. Move the item to Draft or close it instead.");
      return;
    }
    setData(current => ({
      ...current,
      learningItems: current.learningItems.filter(record => record.id !== item.id),
      assessments: item.assessmentId ? current.assessments.filter(record => record.id !== item.assessmentId) : current.assessments
    }));
    setNotice("Sample learning item and linked Assessment Item removed locally.");
  }
  function addAssessmentItem() {
    const id = createId("demo-assessment");
    setData(current => ({ ...current, assessments: [...current.assessments, {
      id, classId: activeClassId, title: "New practical assessment", categoryId: "lab-exercise", maxScore: 50, dueDate: "2026-12-15"
    }] }));
    setNotice("Standalone Assessment Item added to the sample class record.");
  }
  function updateScore(studentId: string, item: DemoAssessment, raw: string) {
    const value = raw.trim() === "" ? null : Number(raw);
    if (value !== null && (!Number.isFinite(value) || value < 0 || value > item.maxScore)) return;
    setData(current => ({ ...current, scores: { ...current.scores, [scoreKey(activeClassId, studentId, item.id)]: value } }));
  }
  function updateAttendance(studentId: string, status: DemoAttendance) {
    setData(current => ({ ...current, attendance: { ...current.attendance, [attendanceKey(activeClassId, studentId)]: status } }));
    setNotice("Attendance mark updated in the local sample register.");
  }
  function updateRootWeight(lectureWeight: number) {
    const safe = Math.max(0, Math.min(100, lectureWeight));
    setData(current => ({ ...current, categoryWeights: { lecture: safe, laboratory: 100 - safe } }));
  }
  function updateGradeStatus(status: "DRAFT" | "SUBMITTED" | "VERIFIED") {
    setData(current => ({
      ...current, gradeStatus: { ...current.gradeStatus, [activeClassId]: status },
      gradeVisible: { ...current.gradeVisible, [activeClassId]: status !== "DRAFT" }
    }));
    setNotice(status === "VERIFIED" ? "Sample Registrar verification completed; no official grade changed."
      : status === "SUBMITTED" ? "Sample gradebook submitted for review." : "Sample gradebook recalled to Draft.");
  }
  function toggleGradeVisibility() {
    setData(current => ({ ...current, gradeVisible: { ...current.gradeVisible, [activeClassId]: !current.gradeVisible[activeClassId] } }));
    setNotice("Student grade visibility changed in the local simulation.");
  }
  function verifyStudent(id: string) {
    setData(current => ({ ...current, students: current.students.map(person => person.id === id ? { ...person, verified: true } : person) }));
    setNotice("Fictional student roster entry marked verified.");
  }
  function createPortalAccount(id: string) {
    setData(current => ({ ...current, students: current.students.map(person => person.id === id && person.verified ? { ...person, portalAccountCreated: true } : person) }));
    setNotice("Sample portal account created for the verified fictional student.");
  }
  function addStudent(event: FormEvent) {
    event.preventDefault();
    if (!studentName.trim() || !studentNumber.trim()) return;
    const parts = studentName.trim().split(/\s+/);
    const firstName = parts.shift() ?? "Sample";
    const lastName = parts.join(" ") || "Student";
    const normalized = studentNumber.trim().toLowerCase().replace(/[^a-z0-9]+/g, ".");
    setData(current => ({ ...current, students: [...current.students, {
      id: createId("demo-stu"), studentNumber: studentNumber.trim(), firstName, lastName,
      email: normalized + "@example.test", program: currentClass.program, yearLevel: currentClass.yearLevel,
      section: currentClass.section, verified: false, portalAccountCreated: false, active: true
    }] }));
    setStudentName("");
    setStudentNumber("");
    setNotice("Fictional student added. Verify the entry before creating a sample portal account.");
  }
  function addAnnouncement(event: FormEvent) {
    event.preventDefault();
    if (!announcementTitle.trim() || !announcementBody.trim()) return;
    const item: DemoAnnouncement = {
      id: createId("demo-announcement"), classId: activeClassId, title: announcementTitle.trim(),
      body: announcementBody.trim(), status: "DRAFT", pinned: false, createdAt: new Date().toLocaleDateString()
    };
    setData(current => ({ ...current, announcements: [item, ...current.announcements] }));
    setAnnouncementTitle("");
    setAnnouncementBody("");
    setNotice("Announcement draft saved locally.");
  }
  function updateAnnouncement(id: string, patch: Partial<DemoAnnouncement>) {
    setData(current => ({ ...current, announcements: current.announcements.map(item => item.id === id ? { ...item, ...patch } : item) }));
  }
  function submitStudentWork(event: FormEvent) {
    event.preventDefault();
    if (!selectedLearningItem) return;
    const existing = data.submissions.find(item => item.learningItemId === selectedLearningItem.id && item.studentId === student.id);
    const submission = {
      id: existing?.id ?? createId("demo-submission"), classId: activeClassId,
      studentId: student.id, learningItemId: selectedLearningItem.id, status: "SUBMITTED" as const,
      answer: submissionAnswer, files: submissionFiles, score: null, feedback: ""
    };
    setData(current => ({
      ...current, submissions: existing
        ? current.submissions.map(item => item.id === existing.id ? submission : item)
        : [...current.submissions, submission]
    }));
    setNotice("Sample work submitted in browser state only. No R2 or Drive upload occurred.");
    setPage("my-submissions");
    setActiveLearningItem(null);
    setSubmissionAnswer("");
    setSubmissionFiles([]);
  }
  function selectSubmissionFiles(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files ?? []).slice(0, 5).map(file => file.name + " (" + formatSize(file.size) + ")");
    setSubmissionFiles(current => [...current, ...selected].slice(0, 5));
    event.target.value = "";
    setNotice("Selected file names are sample metadata only; nothing was uploaded.");
  }
  function gradeSubmission(id: string, score: number) {
    setData(current => ({ ...current, submissions: current.submissions.map(item => item.id === id
      ? { ...item, score, status: "GRADED", feedback: "Reviewed in the local demo workspace." } : item) }));
    setNotice("Sample submission graded locally.");
  }
  function addSchool(event: FormEvent) {
    event.preventDefault();
    if (!studentName.trim()) return;
    setData(current => ({ ...current, schools: [...current.schools, {
      id: createId("demo-school"), name: studentName.trim(), plan: "FREE", teachers: 0, students: 0, active: true
    }] }));
    setStudentName("");
    setNotice("Fictional school workspace created locally; no tenant or billing records were written.");
  }
  function updateSchool(id: string, patch: Partial<DemoSimulatorData["schools"][number]>) {
    setData(current => ({ ...current, schools: current.schools.map(item => item.id === id ? { ...item, ...patch } : item) }));
  }

  if (!role) return <main className={styles.shell}>
    <header className={styles.topbar}>
      <Link className={styles.logo} href="/" aria-label="SAGA Portal home"><span className={styles.logoMark}>S</span><span><strong>SAGA</strong><small>FULL INTERACTIVE DEMO</small></span></Link>
      <div className={styles.topActions}><Link className={styles.primaryLink} href="/register">Create an account</Link><Link className={styles.exitLink} href="/">Back to home</Link></div>
    </header>
    <div className={styles.entry}>
      <div className={styles.entryHeader}><span className={styles.kicker}>PRODUCTION-ALIGNED · FICTIONAL WORKSPACE</span><h1>Explore the full SAGA experience</h1><p>Try the current Teacher, Student, and tenant preview workflows using fictional classes, grades, submissions, and school records. Changes stay in this browser and reset when you leave the page or choose Reset Demo.</p></div>
      <div className={styles.roleGrid}>
        {[
          { key: "TEACHER" as const, title: "Teacher", icon: "▤", copy: "Class Roll, grading hierarchy, Assessment Items, attendance, Class Record, Final Grades, Learning Management, Content Canvas, submissions, announcements, and exports." },
          { key: "STUDENT" as const, title: "Student", icon: "✦", copy: "Student overview, published grades, lessons, quizzes, assignments, local submissions, grade what-if, announcements, and sample class chats." },
          { key: "ADMIN" as const, title: "Platform Administrator", icon: "▦", copy: "Fictional multi-school overview, workspace plan controls, student directory, and verification preview. No real administrative access." }
        ].map(item => <article className={styles.roleCard} key={item.key}><span className={styles.roleIcon} aria-hidden="true">{item.icon}</span><h2>{item.title}</h2><p>{item.copy}</p><button type="button" className={styles.roleButton} onClick={() => switchRole(item.key)}>Explore {item.title} <span aria-hidden="true">→</span></button></article>)}
      </div>
      <p className={styles.disclaimer}><strong>Simulation boundaries:</strong> all identities and records are synthetic. No sign-in, live SAGA API, Google API, R2/Drive upload, email, billing, or database write is used.</p>
      <p className={styles.disclaimer}>To inspect the real Teacher or Student interface, <Link href="/demo">open the read-only authentic portal demo</Link>.</p>
    </div>
  </main>;

  const isTeacher = role === "TEACHER";
  const isStudent = role === "STUDENT";
  const selectedMenu = role === "TEACHER" ? teacherMenu : role === "STUDENT" ? studentMenu : adminMenu;
  const currentPageTitle = selectedMenu.find(item => item.id === page)?.label ?? "Overview";
  const publishedItems = currentItems.filter(item => item.status === "PUBLISHED");
  const classGrades = data.students.filter(item => item.active).map(person => ({ person, grade: calculateDemoGrade(data, activeClassId, person.id) }));
  const headerSubtitle = isTeacher ? currentClass.code + " · " + currentClass.title + " · " + currentClass.term + " " + currentClass.academicYear
    : isStudent ? "Sample student: " + displayName(student) + " · " + currentClass.code : "Fictional tenant records and school workspace controls.";

  return <main className={styles.shell}>
    <header className={styles.topbar}>
      <Link className={styles.logo} href="/" aria-label="SAGA Portal home"><span className={styles.logoMark}>S</span><span><strong>SAGA</strong><small>FULL INTERACTIVE DEMO</small></span></Link>
      <div className={styles.topActions}><span className="badge text-bg-warning">SIMULATED DATA</span><button type="button" className={styles.textButton} onClick={resetAll}>↺ Reset Demo</button><button type="button" className={styles.textButton} onClick={() => switchRole(role)}>Change role</button><Link className={styles.exitLink} href="/">Exit</Link></div>
    </header>
    <div className={styles.safetyBar} role="status"><span className={styles.liveDot}/><strong>DEMO SANDBOX</strong><span>Fictional data · Local-only actions · No Production or external service writes</span>
      <select aria-label="Select sample class" value={activeClassId} onChange={event => { setActiveClassId(event.target.value); setPage("overview"); }}>
        {classes.map(item => <option key={item.id} value={item.id}>{item.code} · {item.title}</option>)}
      </select>
    </div>
    <div className={styles.workspace}>
      <aside className={styles.sidebar} aria-label="Demo navigation">
        <div className={styles.schoolTag}><span className={styles.schoolMark}>SC</span><span><strong>SAGA Sample College</strong><small>{role === "ADMIN" ? "Platform preview" : "Fictional class workspace"}</small></span></div>
        <p className={styles.sideLabel}>EXPLORE</p>
        <nav className={styles.sidebarNav}>{selectedMenu.map(item => <div key={item.id}>
          {item.section && <small className={styles.simNavSection}>{item.section}</small>}
          <button type="button" aria-current={page === item.id ? "page" : undefined} className={page === item.id ? styles.navActive : styles.navItem} onClick={() => { setPage(item.id); setNotice(""); }}><span aria-hidden="true">›</span>{item.label}</button>
        </div>)}</nav>
        <div className={styles.sideFoot}><strong>Sample account</strong><span>{isTeacher ? "Prof. Andrea Flores" : isStudent ? displayName(student) : "SAGA Demo Administrator"}</span><small>{role === "ADMIN" ? "Fictional system preview" : "Changes stay in this tab"}</small></div>
      </aside>
      <section className={styles.mainContent}>
        <div className={styles.pageHead}><div><span className={styles.kicker}>{isTeacher ? "TEACHER PORTAL" : isStudent ? "STUDENT PORTAL" : "PLATFORM ADMINISTRATION PREVIEW"}</span><h1>{currentPageTitle}</h1><p>{headerSubtitle}</p></div></div>
        <FeedbackDialog open={Boolean(notice)} variant="success" title="Demo action completed" message={notice} onClose={() => setNotice("")}/>

        {page === "overview" && isTeacher && <>
          <div className={styles.metrics}>
            <Metric label="Active Classes" value={String(classes.length)} hint="Sample A.Y. 2026–2027"/>
            <Metric label="Students" value={String(data.students.filter(item => item.active).length)} hint="Fictional roster"/>
            <Metric label="Class Average" value={(classGrades.reduce((sum, row) => sum + (row.grade.total ?? 0), 0) / Math.max(1, classGrades.filter(row => row.grade.total !== null).length)).toFixed(1) + "%"} hint="Selected class"/>
            <Metric label="Pending Submissions" value={String(submissions.filter(item => item.status === "SUBMITTED").length)} hint="Awaiting sample review"/>
          </div>
          <Panel title="My Classes" subtitle="Open a class workspace and inspect the updated Production workflow.">
            <div className={styles.tableScroll}><table className={styles.table}><thead><tr><th>Course</th><th>Schedule</th><th>Students</th><th>Grade Status</th><th>Action</th></tr></thead><tbody>{classes.map(course => <tr key={course.id}><td><strong>{course.code}</strong><small>{course.title}</small></td><td>{course.schedule}</td><td>{data.students.filter(item => item.active).length}</td><td><Status value={data.gradeStatus[course.id] ?? "DRAFT"}/></td><td><button type="button" className={styles.inlineButton} onClick={() => { setActiveClassId(course.id); setPage("class-roll"); }}>Open Class Workspace →</button></td></tr>)}</tbody></table></div>
          </Panel>
          <Panel title="Production-aligned class workflow" subtitle="The order mirrors the current class setup and grading workflow."><div className={styles.simSteps}>{teacherMenu.filter(item => item.id !== "overview" && item.id !== "class-chats").map((item, index) => <button type="button" key={item.id} onClick={() => setPage(item.id)}><span>{index + 1}</span><strong>{item.label}</strong><small>Open simulator</small></button>)}</div></Panel>
        </>}

        {page === "overview" && isStudent && <>
          <div className={styles.metrics}>
            <Metric label="Enrolled Classes" value={String(classes.length)} hint="Sample enrollment"/>
            <Metric label="Published Grades" value={String(classes.filter(course => data.gradeVisible[course.id]).length)} hint="Visible in this demo"/>
            <Metric label="Learning Items" value={String(publishedItems.length)} hint="Selected class"/>
            <Metric label="My Submissions" value={String(data.submissions.filter(item => item.studentId === student.id).length)} hint="Local sample history"/>
          </div>
          <Panel title={"Welcome, " + student.firstName} subtitle="This fictional student account uses the same grade calculation and grade-equivalent helpers as Production.">
            <div className={styles.simCardGrid}>{classes.map(course => {
              const grade = calculateDemoGrade(data, course.id, student.id);
              return <article className={styles.simMiniCard} key={course.id}><span className={styles.kicker}>{course.code}</span><h3>{course.title}</h3><strong>{data.gradeVisible[course.id] ? (grade.total?.toFixed(1) ?? "—") + "%" : "Hidden"}</strong><p>{data.gradeVisible[course.id] ? grade.finalGrade + " · " + grade.remarks : "Your teacher has not published this class grade."}</p><button type="button" className={styles.inlineButton} onClick={() => { setActiveClassId(course.id); setPage("my-grades"); }}>View class grades →</button></article>;
            })}</div>
          </Panel>
        </>}

        {page === "overview" && role === "ADMIN" && <>
          <div className={styles.metrics}><Metric label="Schools" value={String(data.schools.length)} hint="Fictional tenants"/><Metric label="Teachers" value={String(data.schools.reduce((sum, item) => sum + item.teachers, 0))} hint="Sample total"/><Metric label="Students" value={String(data.schools.reduce((sum, item) => sum + item.students, 0))} hint="Sample total"/><Metric label="Active Workspaces" value={String(data.schools.filter(item => item.active).length)} hint="Illustrative"/></div>
          <Panel title="Platform snapshot" subtitle="This is not a live administrator account. All records and controls below are fictional."><p className={styles.smallPrint}>Use School Workspaces to add a sample tenant, change its demonstration plan, or suspend/reactivate a fictional school. These actions remain in component state.</p><button type="button" className={styles.actionButton} onClick={() => setPage("schools")}>Manage sample workspaces →</button></Panel>
        </>}

        {page === "class-roll" && isTeacher && <Panel title={currentClass.code + " · Class Roll"} subtitle="Add students, verify imported roster entries, and create simulated portal accounts only after verification.">
          <form className={styles.simInlineForm} onSubmit={addStudent}><input className="form-control" value={studentName} onChange={event => setStudentName(event.target.value)} placeholder="Student full name" aria-label="Student full name" required/><input className="form-control" value={studentNumber} onChange={event => setStudentNumber(event.target.value)} placeholder="Sample student number" aria-label="Sample student number" required/><button className={styles.actionButton} type="submit">Add sample student</button></form>
          <div className={styles.tableScroll}><table className={styles.table}><thead><tr><th>Student</th><th>Student No.</th><th>Program / Year / Section</th><th>Verification</th><th>Portal Account</th><th>Action</th></tr></thead><tbody>{data.students.filter(item => item.active).map(person => <tr key={person.id}><td><strong>{displayName(person)}</strong><small>{person.email}</small></td><td>{person.studentNumber}</td><td>{person.program} · {person.yearLevel} · {person.section}</td><td><Status value={person.verified ? "VERIFIED" : "PENDING"}/>{!person.verified && <button type="button" className={styles.inlineButton} onClick={() => verifyStudent(person.id)}>Verify entry</button>}</td><td>{person.portalAccountCreated ? <Status value="CREATED"/> : person.verified ? <button type="button" className={styles.inlineButton} onClick={() => createPortalAccount(person.id)}>Create Portal Account</button> : <small>Verify first</small>}</td><td><button type="button" className={styles.dangerLink} onClick={() => setData(current => ({ ...current, students: current.students.map(item => item.id === person.id ? { ...item, active: false } : item) }))}>Remove from sample class</button></td></tr>)}</tbody></table></div>
          <p className={styles.smallPrint}>No OTP, email, live identity, or user account is created.</p>
        </Panel>}

        {page === "learning" && isTeacher && <Panel title="Learning Management" subtitle="Create, edit, draft, publish, and preview lessons, quizzes, assignments, and resources. Quiz/Assignment items link to Assessment Items by stable ID.">
          <div className={styles.simActionRow}><div className={styles.simFilterGroup}><span className={styles.badgeOutline}>Draft / Published</span><span className={styles.badgeOutline}>Edit actions always visible</span></div><button type="button" className={styles.actionButton} onClick={() => beginLearningEdit()}>＋ Create Learning Item</button></div>
          <div className={styles.simItemList}>{currentItems.map(item => <article className={styles.simLearningCard} key={item.id}><div><div className={styles.simItemMeta}><span className={styles.badgeOutline}>{item.type}</span><Status value={item.status}/><span>{item.module}</span>{item.dueAt && <span>Due {item.dueAt}</span>}{item.assessmentId && <span>Linked to Assessment Items</span>}</div><h3>{item.title}</h3><p>{item.content.slice(0, 160)}</p><small>{item.attachments.length ? "Attachments: " + item.attachments.join(", ") : "No files attached"}</small></div><div className={styles.simItemActions}><button type="button" className={styles.switchButton} onClick={() => { setActiveLearningItem(item.id); setPage("my-learning"); }}>Preview</button><button type="button" className={styles.switchButton} onClick={() => beginLearningEdit(item)}>Edit</button><button type="button" className={styles.switchButton} onClick={() => setData(current => ({ ...current, learningItems: current.learningItems.map(record => record.id === item.id ? { ...record, status: record.status === "PUBLISHED" ? "DRAFT" : "PUBLISHED" } : record) }))}>{item.status === "PUBLISHED" ? "Move to Draft" : "Publish"}</button><button type="button" className={styles.dangerLink} onClick={() => removeLearningItem(item)}>Remove</button></div></article>)}</div>
          {learningEditor !== null && <LearningEditor form={learningForm} setForm={setLearningForm} onSubmit={saveLearningItem} onCancel={() => { setLearningEditor(null); setLearningForm(blankLearningForm); }} onPaste={handleCanvasPaste} onDrop={handleCanvasDrop} images={canvasImages} addImages={addLocalImages} onDocumentSelected={handleDocumentSelection} documentPreview={documentPreview} editing={learningEditor !== "__new__"}/>}
          <p className={styles.smallPrint}>Pasted/dropped images use browser object URLs only. No Production R2 or Drive endpoint is called.</p>
          {submissions.length > 0 && <div className="mt-4"><h3 className="h6">Sample submissions</h3><SubmissionTable submissions={submissions} students={data.students} items={data.learningItems} onGrade={gradeSubmission}/></div>}
        </Panel>}

        {page === "grading-setup" && isTeacher && <Panel title="Grading Setup" subtitle="The hierarchy follows the Production immediate-parent allocation rule. Engineering conversion base is 70; raw scores retain two decimals and equivalents use the Production lookup helper.">
          {categoryError && <div className="alert alert-danger">Weight allocation error: {categoryError.allocated} / {categoryError.expected}.</div>}
          <div className={styles.simWeightControl}><label htmlFor="lecture-weight">Lecture contribution <strong>{data.categoryWeights.lecture}%</strong></label><input id="lecture-weight" type="range" min="0" max="100" value={data.categoryWeights.lecture} onChange={event => updateRootWeight(Number(event.target.value))}/><div className={styles.simWeightPair}><span>Lecture {data.categoryWeights.lecture}%</span><span>Laboratory {data.categoryWeights.laboratory}%</span></div></div>
          <div className={styles.simTree}>{DEMO_GRADE_TREE.map(item => <div className={styles.simTreeRow} style={{ paddingLeft: item.parentId === "major-exams" ? 48 : item.parentId ? 24 : 12 }} key={item.id}><span>{item.name}</span><strong>{item.id === "lecture" || item.id === "laboratory" ? data.categoryWeights[item.id] : item.weight}%</strong><small>{item.parentId ? "Within " + (DEMO_GRADE_TREE.find(parent => parent.id === item.parentId)?.name ?? "parent category") : "Course-level weight"}</small></div>)}</div>
          <p className={styles.smallPrint}>Lecture children total 100%. Midterm + Final total 50 points within Major Exams. Root categories total 100%.</p>
          <div className={styles.simInlineForm}><span>Conversion base: <strong>70 (Engineering sample)</strong></span><span>Precision: <strong>Raw 2 decimals · FG lookup nearest whole</strong></span></div>
        </Panel>}

        {page === "assessment-items" && isTeacher && <Panel title="Assessment Items" subtitle="Quiz and Assignment edits stay linked by stable assessment ID. Deletion is blocked when student work exists.">
          <div className={styles.simActionRow}><span className={styles.badgeOutline}>{gradeableAssessments.length} scorebook items</span><button type="button" className={styles.actionButton} onClick={addAssessmentItem}>＋ Add Assessment Item</button></div>
          <div className={styles.tableScroll}><table className={styles.table}><thead><tr><th>Assessment</th><th>Category</th><th>Perfect Score</th><th>Due</th><th>Linked LMS Item</th></tr></thead><tbody>{gradeableAssessments.map(item => <tr key={item.id}><td><strong>{item.title}</strong><small>{item.id}</small></td><td>{categoryName(item.categoryId)}</td><td><input className={styles.scoreInput} type="number" min="1" value={item.maxScore} aria-label={"Perfect score for " + item.title} onChange={event => setData(current => ({ ...current, assessments: current.assessments.map(record => record.id === item.id ? { ...record, maxScore: Math.max(1, Number(event.target.value) || 1) } : record), learningItems: current.learningItems.map(record => record.assessmentId === item.id ? { ...record, perfectScore: Math.max(1, Number(event.target.value) || 1) } : record) }))}/></td><td>{item.dueDate || "—"}</td><td>{item.linkedLearningItemId ? "Linked" : "Standalone"}</td></tr>)}</tbody></table></div>
        </Panel>}

        {page === "attendance" && isTeacher && <Panel title="Attendance" subtitle="Record Present, Late, Absent, or Excused marks and see the grade calculations update.">
          <div className={styles.simActionRow}><span className={styles.badgeOutline}>Session · December 10, 2026</span><span className={styles.badgeOutline}>Class: {currentClass.code}</span></div>
          <div className={styles.tableScroll}><table className={styles.table}><thead><tr><th>Student</th><th>Current Mark</th><th>Record Mark</th><th>Indicator</th></tr></thead><tbody>{data.students.filter(item => item.active).map(person => {
            const status = data.attendance[attendanceKey(activeClassId, person.id)] ?? "PRESENT";
            return <tr key={person.id}><td><strong>{displayName(person)}</strong></td><td><Status value={status}/></td><td><select className={styles.attendanceSelect} value={status} onChange={event => updateAttendance(person.id, event.target.value as DemoAttendance)}>{DEMO_ATTENDANCE_OPTIONS.map(option => <option key={option} value={option}>{option}</option>)}</select></td><td>{status === "ABSENT" ? "Review absence" : status === "LATE" ? "Late record" : "No current alert"}</td></tr>;
          })}</tbody></table></div>
        </Panel>}

        {page === "class-record" && isTeacher && <Panel title={currentClass.code + " · Class Record"} subtitle="Edit fictional raw scores. The same Production grade calculation helper powers the weighted totals.">
          <div className={styles.tableScroll}><table className={styles.table}><thead><tr><th>Student</th>{gradeableAssessments.map(item => <th key={item.id}>{item.title}<small>/{item.maxScore}</small></th>)}<th>TG</th></tr></thead><tbody>{data.students.filter(item => item.active).map(person => {
            const grade = calculateDemoGrade(data, activeClassId, person.id);
            return <tr key={person.id}><td><strong>{displayName(person)}</strong><small>{person.studentNumber}</small></td>{gradeableAssessments.map(item => <td key={item.id}><input type="number" className={styles.scoreInput} min="0" max={item.maxScore} step="0.01" aria-label={displayName(person) + " " + item.title} value={data.scores[scoreKey(activeClassId, person.id, item.id)] ?? ""} onChange={event => updateScore(person.id, item, event.target.value)}/></td>)}<td><strong>{grade.total?.toFixed(2) ?? "—"}</strong></td></tr>;
          })}</tbody></table></div>
          <div className={styles.simActionRow}><button type="button" className={styles.outlineButton} onClick={() => downloadCsv(currentClass.code.replaceAll(" ", "-") + "-demo-class-record.csv", [["NO.", "NAME OF STUDENTS", "LECT EQ", "LAB EQ", "TG", "FG", "REMARKS"], ...classGrades.map((row, index) => [String(index + 1), displayName(row.person), row.grade.lecture?.toFixed(2) ?? "", row.grade.laboratory?.toFixed(2) ?? "", row.grade.total?.toFixed(2) ?? "", row.grade.finalGrade, row.grade.remarks])])}>Export sample CSV</button><span className={styles.smallPrint}>Generated in this browser only.</span></div>
        </Panel>}

        {page === "final-grades" && isTeacher && <Panel title="Final Grades" subtitle="Review lecture and laboratory equivalents, total grade, final-grade equivalent, and simulated publication.">
          <div className={styles.simActionRow}><Status value={gradeStatus}/><button type="button" className={styles.switchButton} onClick={toggleGradeVisibility}>{data.gradeVisible[activeClassId] ? "Hide from students" : "Show to students"}</button>{gradeStatus === "DRAFT" ? <button type="button" className={styles.actionButton} onClick={() => updateGradeStatus("SUBMITTED")}>Submit Grades</button> : <button type="button" className={styles.actionButton} onClick={() => updateGradeStatus(gradeStatus === "SUBMITTED" ? "VERIFIED" : "DRAFT")}>{gradeStatus === "SUBMITTED" ? "Simulate Verification" : "Recall to Draft"}</button>}</div>
          <div className={styles.tableScroll}><table className={styles.table}><thead><tr><th>NO.</th><th>NAME OF STUDENTS</th><th>LECT EQ / {data.categoryWeights.lecture}%</th><th>LAB EQ / {data.categoryWeights.laboratory}%</th><th>TG</th><th>FG</th><th>REMARKS</th></tr></thead><tbody>{classGrades.map((row, index) => <tr key={row.person.id}><td>{index + 1}</td><td><strong>{displayName(row.person)}</strong></td><td>{row.grade.lecture?.toFixed(2) ?? "—"}</td><td>{row.grade.laboratory?.toFixed(2) ?? "—"}</td><td><strong>{row.grade.total?.toFixed(2) ?? "—"}</strong></td><td>{row.grade.finalGrade}</td><td>{row.grade.remarks.toUpperCase()}</td></tr>)}</tbody></table></div>
          {!data.gradeVisible[activeClassId] && <p className={styles.smallPrint}>Student grade visibility is hidden for this sample class.</p>}
        </Panel>}

        {page === "analytics" && isTeacher && <Panel title="Class Analytics" subtitle="Counts and indicators are calculated from the fictional class records.">
          <div className={styles.metrics}><Metric label="Class Average" value={(classGrades.reduce((sum, row) => sum + (row.grade.total ?? 0), 0) / Math.max(1, classGrades.filter(row => row.grade.total !== null).length)).toFixed(2) + "%"} hint="TG mean"/><Metric label="Passed" value={String(classGrades.filter(row => row.grade.remarks === "Passed").length)} hint="Sample bands"/><Metric label="Absences" value={String(data.students.filter(person => person.active && data.attendance[attendanceKey(activeClassId, person.id)] === "ABSENT").length)} hint="Current session"/><Metric label="Submissions" value={String(submissions.length)} hint="Sample history"/></div>
          <div className={styles.simBars}>{classGrades.map(row => <div className={styles.simBarRow} key={row.person.id}><span>{row.person.firstName}</span><div><i style={{ width: Math.max(0, Math.min(100, row.grade.total ?? 0)) + "%" }}/></div><strong>{row.grade.total?.toFixed(1) ?? "—"}%</strong></div>)}</div>
        </Panel>}

        {page === "announcements" && isTeacher && <Panel title="Class Announcements" subtitle="Draft, publish, pin, and unpublish sample notices. Class announcements stay separate from Class Chats.">
          <form className={styles.simFormGrid} onSubmit={addAnnouncement}><label>Announcement title<input className="form-control" value={announcementTitle} onChange={event => setAnnouncementTitle(event.target.value)} required maxLength={120}/></label><label>Message<textarea className="form-control" rows={3} value={announcementBody} onChange={event => setAnnouncementBody(event.target.value)} required maxLength={2000}/></label><button type="submit" className={styles.actionButton}>Save Draft Announcement</button></form>
          <div className={styles.simItemList}>{data.announcements.filter(item => item.classId === activeClassId).map(item => <article className={styles.simLearningCard} key={item.id}><div><div className={styles.simItemMeta}><Status value={item.status}/>{item.pinned && <span className={styles.badgeOutline}>Pinned</span>}</div><h3>{item.title}</h3><p>{item.body}</p><small>{item.createdAt}</small></div><div className={styles.simItemActions}><button type="button" className={styles.switchButton} onClick={() => updateAnnouncement(item.id, { pinned: !item.pinned })}>{item.pinned ? "Unpin" : "Pin"}</button><button type="button" className={styles.switchButton} onClick={() => updateAnnouncement(item.id, { status: item.status === "PUBLISHED" ? "DRAFT" : "PUBLISHED" })}>{item.status === "PUBLISHED" ? "Move to Draft" : "Publish"}</button></div></article>)}</div>
        </Panel>}

        {page === "class-chats" && (isTeacher || isStudent) && <DemoClassChatsHub role={isTeacher ? "TEACHER" : "STUDENT"} academicYear={currentClass.academicYear} term={currentClass.term} periodReady={true}/>}

        {page === "my-classes" && isStudent && <Panel title="My Classes" subtitle="Fictional enrollment and schedule details for the sample student."><div className={styles.simCardGrid}>{classes.map(course => <article className={styles.simMiniCard} key={course.id}><span className={styles.kicker}>{course.code}</span><h3>{course.title}</h3><p>{course.schedule}</p><p>{course.room} · {course.term}</p><Status value={data.gradeVisible[course.id] ? "PUBLISHED" : data.gradeStatus[course.id]}/><button type="button" className={styles.inlineButton} onClick={() => { setActiveClassId(course.id); setPage("my-learning"); }}>Open Learning Management →</button></article>)}</div></Panel>}

        {page === "my-learning" && isStudent && <Panel title="Learning Management" subtitle="Published lessons, quizzes, assignments, and resources for the selected sample class.">
          {selectedLearningItem && <div className={styles.simPreviewBox}><div className={styles.simActionRow}><strong>{selectedLearningItem.title}</strong><button type="button" className={styles.switchButton} onClick={() => setActiveLearningItem(null)}>Close</button></div><p>{selectedLearningItem.content}</p>{selectedLearningItem.attachments.map(file => <p className="small" key={file}>Attachment: {file} · example document</p>)}{selectedLearningItem.materialLinks.map(url => <p className="small" key={url}>{url}</p>)}
            {(selectedLearningItem.type === "QUIZ" || selectedLearningItem.type === "ASSIGNMENT") && <form className={styles.simFormGrid} onSubmit={submitStudentWork}><label>Your response<textarea className="form-control" rows={4} value={submissionAnswer} onChange={event => setSubmissionAnswer(event.target.value)} placeholder="Write a sample answer..."/></label><label>Supporting files<input className="form-control" type="file" multiple onChange={selectSubmissionFiles}/></label>{submissionFiles.length > 0 && <ul>{submissionFiles.map(file => <li key={file}>{file}</li>)}</ul>}<button type="submit" className={styles.actionButton}>Submit Sample Work</button></form>}
          </div>}
          <div className={styles.simItemList}>{publishedItems.map(item => <article className={styles.simLearningCard} key={item.id}><div><div className={styles.simItemMeta}><span className={styles.badgeOutline}>{item.type}</span>{item.dueAt && <span>Due {item.dueAt}</span>}</div><h3>{item.title}</h3><p>{item.content}</p><small>{item.module}</small></div><div className={styles.simItemActions}><button type="button" className={styles.actionButton} onClick={() => { setActiveLearningItem(item.id); setSubmissionAnswer(""); setSubmissionFiles([]); }}>Open Item</button></div></article>)}</div>
        </Panel>}

        {page === "my-grades" && isStudent && <Panel title="My Grades" subtitle="Only published sample grades are displayed, using SAGA's real grade calculation and equivalent lookup helpers.">
          {data.gradeVisible[activeClassId] ? <div className={styles.metrics}><Metric label="Lecture Equivalent" value={studentGrade.lecture?.toFixed(2) ?? "—"} hint={data.categoryWeights.lecture + "% of class grade"}/><Metric label="Laboratory Equivalent" value={studentGrade.laboratory?.toFixed(2) ?? "—"} hint={data.categoryWeights.laboratory + "% of class grade"}/><Metric label="Total Grade" value={studentGrade.total?.toFixed(2) ?? "—"} hint="Raw TG"/><Metric label="Final Grade" value={studentGrade.finalGrade} hint={studentGrade.remarks}/></div> : <div className={styles.hint}>Grades for this sample class are not published yet.</div>}
          <div className={styles.tableScroll}><table className={styles.table}><thead><tr><th>Assessment</th><th>Category</th><th>Score</th><th>Perfect Score</th></tr></thead><tbody>{gradeableAssessments.map(item => <tr key={item.id}><td>{item.title}</td><td>{categoryName(item.categoryId)}</td><td>{data.gradeVisible[activeClassId] ? data.scores[scoreKey(activeClassId, student.id, item.id)] ?? "Pending" : "Hidden"}</td><td>{item.maxScore}</td></tr>)}</tbody></table></div>
        </Panel>}

        {page === "my-submissions" && isStudent && <Panel title="My Submissions" subtitle="Submission status and teacher feedback. Selected file names are metadata only; nothing is uploaded.">
          <div className={styles.tableScroll}><table className={styles.table}><thead><tr><th>Activity</th><th>Status</th><th>Response</th><th>Score</th><th>Feedback</th></tr></thead><tbody>{data.submissions.filter(item => item.studentId === student.id).map(item => <tr key={item.id}><td>{data.learningItems.find(record => record.id === item.learningItemId)?.title ?? "Sample activity"}</td><td><Status value={item.status}/></td><td>{item.answer.slice(0, 85)}</td><td>{item.score ?? "Pending"}</td><td>{item.feedback || "Awaiting review"}</td></tr>)}</tbody></table></div>
        </Panel>}

        {page === "grade-simulator" && isStudent && <GradeSimulator assessments={gradeableAssessments} data={data} classId={activeClassId} studentId={student.id} currentGrade={studentGrade.total} predictedScore={predictedScore} setPredictedScore={setPredictedScore} selectedAssessmentId={predictedAssessmentId || gradeableAssessments[0]?.id || ""} setSelectedAssessmentId={setPredictedAssessmentId}/>}

        {page === "announcements" && isStudent && <Panel title="Announcements" subtitle="Published class notices only. This remains separate from Google Chat."><div className={styles.simItemList}>{data.announcements.filter(item => item.classId === activeClassId && item.status === "PUBLISHED").map(item => <article className={styles.simMiniCard} key={item.id}><div className={styles.simItemMeta}>{item.pinned && <span className={styles.badgeOutline}>Pinned</span>}<small>{item.createdAt}</small></div><h3>{item.title}</h3><p>{item.body}</p></article>)}</div></Panel>}

        {page === "schools" && role === "ADMIN" && <Panel title="School Workspaces" subtitle="Create a fictional school, change its demonstration plan, or suspend/reactivate a workspace. No live billing action occurs.">
          <form className={styles.simInlineForm} onSubmit={addSchool}><input className="form-control" placeholder="New sample school name" value={studentName} onChange={event => setStudentName(event.target.value)} required/><button type="submit" className={styles.actionButton}>Create Sample School</button></form>
          <div className={styles.tableScroll}><table className={styles.table}><thead><tr><th>School</th><th>Plan</th><th>Teachers</th><th>Students</th><th>Status</th><th>Actions</th></tr></thead><tbody>{data.schools.map(item => <tr key={item.id}><td><strong>{item.name}</strong></td><td><select className={styles.attendanceSelect} value={item.plan} onChange={event => updateSchool(item.id, { plan: event.target.value as DemoSimulatorData["schools"][number]["plan"] })}><option value="FREE">Free</option><option value="PREMIUM">Premium</option><option value="PRO">Pro</option></select></td><td>{item.teachers}</td><td>{item.students}</td><td><Status value={item.active ? "ACTIVE" : "SUSPENDED"}/></td><td><button type="button" className={styles.inlineButton} onClick={() => updateSchool(item.id, { active: !item.active })}>{item.active ? "Suspend" : "Reactivate"}</button></td></tr>)}</tbody></table></div>
        </Panel>}

        {page === "student-directory" && role === "ADMIN" && <Panel title="Student Directory" subtitle="Verify fictional student entries and create sample portal accounts only after verification."><div className={styles.tableScroll}><table className={styles.table}><thead><tr><th>Student</th><th>Program / Year / Section</th><th>Verification</th><th>Portal Account</th><th>Action</th></tr></thead><tbody>{data.students.map(person => <tr key={person.id}><td><strong>{displayName(person)}</strong><small>{person.studentNumber}</small></td><td>{person.program} · {person.yearLevel} · {person.section}</td><td><Status value={person.verified ? "VERIFIED" : "PENDING"}/></td><td>{person.portalAccountCreated ? "Created" : "Not created"}</td><td>{!person.verified ? <button type="button" className={styles.inlineButton} onClick={() => verifyStudent(person.id)}>Verify</button> : !person.portalAccountCreated ? <button type="button" className={styles.inlineButton} onClick={() => createPortalAccount(person.id)}>Create Portal Account</button> : "—"}</td></tr>)}</tbody></table></div></Panel>}
      </section>
    </div>
    <div className={styles.simFooter}>SAGA Portal v0.45.0-beta.1 · Full interactive demo · Fictional data only</div>
  </main>;
}

function LearningEditor({ form, setForm, onSubmit, onCancel, onPaste, onDrop, images, addImages, onDocumentSelected, documentPreview, editing }: {
  form: LearningForm; setForm: (next: LearningForm | ((previous: LearningForm) => LearningForm)) => void;
  onSubmit: (event: FormEvent) => void; onCancel: () => void;
  onPaste: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
  onDrop: (event: DragEvent<HTMLDivElement>) => void;
  images: LocalImage[]; addImages: (files: File[]) => void;
  onDocumentSelected: (event: ChangeEvent<HTMLInputElement>) => void;
  documentPreview: LocalDocument | null; editing: boolean;
}) {
  const hasScore = form.type === "QUIZ" || form.type === "ASSIGNMENT";
  return <form className={styles.simEditor} onSubmit={onSubmit}>
    <div className={styles.simActionRow}><h3>{editing ? "Edit learning item" : "Create learning item"}</h3><button type="button" className={styles.switchButton} onClick={onCancel}>Close editor</button></div>
    <div className={styles.simFormGrid}>
      <label>Title<input className="form-control" value={form.title} onChange={event => setForm(current => ({ ...current, title: event.target.value }))} required maxLength={180}/></label>
      <label>Type<select className="form-select" value={form.type} onChange={event => setForm(current => ({ ...current, type: event.target.value as DemoLearningType }))}><option value="LESSON">Lesson</option><option value="QUIZ">Quiz</option><option value="ASSIGNMENT">Assignment</option><option value="RESOURCE">Resource</option></select></label>
      <label>Course module<input className="form-control" value={form.module} onChange={event => setForm(current => ({ ...current, module: event.target.value }))}/></label>
      <label>Publication<select className="form-select" value={form.status} onChange={event => setForm(current => ({ ...current, status: event.target.value as "DRAFT" | "PUBLISHED" }))}><option value="DRAFT">Draft</option><option value="PUBLISHED">Published</option></select></label>
      <label>Due date<input className="form-control" type="datetime-local" value={form.dueAt} onChange={event => setForm(current => ({ ...current, dueAt: event.target.value }))}/></label>
      {hasScore && <><label>Perfect score<input className="form-control" type="number" min="1" value={form.perfectScore} onChange={event => setForm(current => ({ ...current, perfectScore: Number(event.target.value) }))}/></label><label>Record Scores category<select className="form-select" value={form.categoryId} onChange={event => setForm(current => ({ ...current, categoryId: event.target.value }))}><option value="quiz-assignment">Quizzes + Assignments</option><option value="midterm">Midterm</option><option value="final">Final</option><option value="lab-exam">Laboratory Exam</option><option value="lab-exercise">Laboratory Exercise</option></select></label></>}
    </div>
    <label className="d-block mt-3">Content Canvas<textarea className="form-control" rows={7} value={form.content} onChange={event => setForm(current => ({ ...current, content: event.target.value }))} onPaste={onPaste} placeholder="Write instructions. Paste an image here to preview it locally."/></label>
    <div className={styles.simDropZone} role="region" aria-label="Content Canvas image drop area" onDragOver={event => event.preventDefault()} onDrop={onDrop}>
      <strong>Content Canvas image area</strong><p>Paste an image into the editor above or drag an image here. The simulator creates a browser-only preview.</p>
      <label className={styles.outlineButton}>Choose local images<input hidden type="file" accept="image/*" multiple onChange={event => addImages(Array.from(event.target.files ?? []))}/></label>
      {images.length > 0 && <div className={styles.simImageGrid}>{images.map(item => <figure key={item.url}><Image src={item.url} alt={item.name} width={320} height={200} unoptimized/><figcaption>{item.name} · {formatSize(item.size)}</figcaption></figure>)}</div>}
    </div>
    <div className={styles.simFormGrid}><label>PDF / DOCX attachment preview<input className="form-control" type="file" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={onDocumentSelected}/></label></div>
    {documentPreview && <div className={styles.simDocumentPreview}><div><strong>{documentPreview.name}</strong><small>{documentPreview.type} · {formatSize(documentPreview.size)} · browser only</small></div>{documentPreview.url ? <iframe title={"Local preview of " + documentPreview.name} src={documentPreview.url}/> : <p>DOCX preview placeholder. This simulator does not upload or convert the selected file; the authentic read-only demo uses the current Production viewer.</p>}</div>}
    <div className={styles.simActionRow}><button type="button" className={styles.switchButton} onClick={onCancel}>Cancel</button><button type="submit" className={styles.actionButton}>{editing ? "Save Changes" : "Create Item"}</button></div>
  </form>;
}

function SubmissionTable({ submissions, students, items, onGrade }: {
  submissions: DemoSimulatorData["submissions"]; students: DemoSimulatorData["students"];
  items: DemoSimulatorData["learningItems"]; onGrade: (id: string, score: number) => void;
}) {
  return <div className={styles.tableScroll}><table className={styles.table}><thead><tr><th>Student</th><th>Activity</th><th>Status</th><th>Response / files</th><th>Review</th></tr></thead><tbody>{submissions.map(item => <tr key={item.id}><td>{students.find(person => person.id === item.studentId)?.firstName ?? "Sample"}</td><td>{items.find(record => record.id === item.learningItemId)?.title ?? "Activity"}</td><td><Status value={item.status}/></td><td>{item.answer.slice(0, 45)} {item.files.join(", ")}</td><td>{item.status === "SUBMITTED" ? <button type="button" className={styles.inlineButton} onClick={() => onGrade(item.id, 18)}>Grade sample (18)</button> : item.score ?? "—"}</td></tr>)}</tbody></table></div>;
}

function GradeSimulator({ assessments, data, classId, studentId, currentGrade, predictedScore, setPredictedScore, selectedAssessmentId, setSelectedAssessmentId }: {
  assessments: DemoAssessment[]; data: DemoSimulatorData; classId: string; studentId: string;
  currentGrade: number | null; predictedScore: number; setPredictedScore: (value: number) => void;
  selectedAssessmentId: string; setSelectedAssessmentId: (value: string) => void;
}) {
  const selected = assessments.find(item => item.id === selectedAssessmentId) ?? assessments[0];
  const simulated = selected ? { ...data, scores: { ...data.scores, [scoreKey(classId, studentId, selected.id)]: Math.min(selected.maxScore, Math.max(0, predictedScore)) } } : data;
  const predicted = selected ? calculateDemoGrade(simulated, classId, studentId).total : currentGrade;
  return <Panel title="Grade What-If Simulator" subtitle="Change a hypothetical score and calculate the predicted Total Grade without changing the recorded sample score.">
    {selected && <><label className={styles.simLabel}>Assessment<select className="form-select" value={selected.id} onChange={event => setSelectedAssessmentId(event.target.value)}>{assessments.map(item => <option key={item.id} value={item.id}>{item.title} · /{item.maxScore}</option>)}</select></label><label className={styles.simLabel}>Hypothetical score: <strong>{predictedScore}</strong> / {selected.maxScore}<input className={styles.slider} type="range" min="0" max={selected.maxScore} step="0.01" value={Math.min(selected.maxScore, predictedScore)} onChange={event => setPredictedScore(Number(event.target.value))}/></label></>}
    <div className={styles.simResults}><div><span>Current Total Grade</span><strong>{currentGrade?.toFixed(2) ?? "—"}%</strong></div><div><span>Predicted Total Grade</span><strong>{predicted?.toFixed(2) ?? "—"}%</strong></div></div>
    <p className={styles.smallPrint}>The what-if score is not saved to the class record.</p>
  </Panel>;
}

function Status({ value }: { value: string }) {
  const className = value === "VERIFIED" || value === "PUBLISHED" || value === "GRADED" || value === "PRESENT" || value === "ACTIVE" || value === "CREATED"
    ? styles.goodPill : value === "SUBMITTED" || value === "LATE" ? styles.progressPill : styles.draftPill;
  return <span className={className}>{value.replaceAll("_", " ")}</span>;
}
function Metric({ label, value, hint }: { label: string; value: string; hint: string }) {
  return <article className={styles.metric}><span>{label}</span><strong>{value}</strong><small>{hint}</small></article>;
}
function Panel({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return <section className={styles.panel}><header className={styles.panelHead}><h2>{title}</h2><p>{subtitle}</p></header>{children}</section>;
}
