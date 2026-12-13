"use client";

const sampleTasks = [
  { id: "task-1", title: "Microprocessor lab worksheet", course: "ECE 23 · Microprocessor Systems", kind: "Assignment", due: "Dec 16, 2026", state: "upcoming" as const },
  { id: "task-2", title: "Wireless communication quiz", course: "ECE 18 · Wireless Communications", kind: "Quiz", due: "Dec 11, 2026", state: "overdue" as const },
  { id: "task-3", title: "Read: embedded systems overview", course: "ECE 23 · Microprocessor Systems", kind: "Lesson", due: "No due date", state: "continue" as const },
  { id: "task-4", title: "Signals and systems problem set", course: "ECE 14 · Signals and Systems", kind: "Assignment", due: "Dec 19, 2026", state: "upcoming" as const }
];

const sampleCourses = [
  {
    id: "ece18", code: "ECE 18", title: "Wireless Communications", grade: "89.4%",
    categories: [
      { name: "Major Examinations", allocation: "50 points", effective: "30.00%", items: [{ name: "Midterm Examination", score: "42 / 50" }, { name: "Final Examination", score: "45 / 50" }] },
      { name: "Quizzes", allocation: "25 points", effective: "15.00%", items: [{ name: "Radio propagation quiz", score: "18 / 20" }] },
      { name: "Attendance", allocation: "10 points", effective: "6.00%", items: [{ name: "December 2, 2026", score: "Present" }, { name: "December 9, 2026", score: "Late" }] }
    ]
  },
  {
    id: "ece23", code: "ECE 23", title: "Microprocessor Systems", grade: "92.1%",
    categories: [
      { name: "Major Examinations", allocation: "40 points", effective: "40.00%", items: [{ name: "Midterm Examination", score: "46 / 50" }] },
      { name: "Laboratory Work", allocation: "35 points", effective: "35.00%", items: [{ name: "Assembly exercise", score: "28 / 30" }] },
      { name: "Attendance", allocation: "10 points", effective: "10.00%", items: [{ name: "December 4, 2026", score: "Present" }] }
    ]
  }
];

export function DemoStudentActionCenter() {
  return <section className="student-action-center surface mb-3" aria-labelledby="demo-student-action-heading">
    <div className="student-action-center-heading">
      <div><span className="eyebrow">SAMPLE DATA — NOT OFFICIAL</span><h2 id="demo-student-action-heading">Your learning tasks</h2><p className="small text-secondary mb-0">Fictional quizzes, assignments, and lessons for this sample student.</p></div>
    </div>
    <div className="student-action-task-list">
      {sampleTasks.map(task => <article className="student-action-task" key={task.id}>
        <span className={`student-action-task-state state-${task.state}`}>{task.state === "overdue" ? "Overdue" : task.state === "continue" ? "Continue" : "Upcoming"}</span>
        <div className="student-action-task-copy"><strong>{task.title}</strong><small>{task.course} · {task.kind}</small></div>
        <span className="student-action-task-date">{task.state === "continue" ? "Not completed" : task.due}</span>
        <span className="small text-secondary" aria-label="Sample task">Sample</span>
      </article>)}
    </div>
  </section>;
}

export function DemoStudentAcademicDetails() {
  return <section className="student-academic-details surface mb-3" aria-labelledby="demo-student-academic-heading">
    <div className="student-action-center-heading"><div><span className="eyebrow">SAMPLE DATA — NOT OFFICIAL</span><h2 id="demo-student-academic-heading">Grades &amp; attendance details</h2><p className="small text-secondary mb-0">Fictional assessment scores, category allocations, and attendance marks.</p></div></div>
    <div className="student-academic-course-list">
      {sampleCourses.map(course => <details className="student-academic-course" key={course.id}>
        <summary><span><strong>{course.code} · {course.title}</strong><small>Fictional sample course record</small></span><b>{course.grade}</b></summary>
        <div className="student-academic-detail-body">
          <h3>Assessment breakdown</h3>
          {course.categories.map(category => <section className="student-academic-category" key={category.name}>
            <div><strong>{category.name}</strong><small>Configured allocation: {category.allocation} · Effective course weight: {category.effective}</small></div>
            {category.items.map(item => <div className="student-academic-item" key={item.name}><span>{item.name}</span><b>{item.score}</b></div>)}
          </section>)}
          <p className="small text-secondary mb-0">All names, scores, dates, and attendance entries above are fictional demonstration records.</p>
        </div>
      </details>)}
    </div>
  </section>;
}
