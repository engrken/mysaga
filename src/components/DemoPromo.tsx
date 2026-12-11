import Link from "next/link";
import styles from "./DemoPromo.module.css";

export default function DemoPromo() {
  return <section className={styles.section} id="demo" aria-labelledby="saga-demo-title">
    <div className={styles.copy}>
      <span className={styles.eyebrow}>EXPLORE BEFORE YOU REGISTER</span>
      <h2 id="saga-demo-title">Test the Software</h2>
      <p>Explore the current Teacher and Student portal, or try the full interactive sandbox with fictional classes, assessments, Learning Management, Content Canvas, gradebook, attendance, and student submissions.</p>
      <Link href="/demo" className={styles.cta}>Explore the real portal <span aria-hidden="true">→</span></Link>
      <small>Read-only authentic portal · Editable fictional sandbox · No real records changed</small>
    </div>
    <div className={styles.roles} aria-label="Available demo experiences">
      <Link href="/demo" className={styles.role}><span>▤</span><b>Teacher</b><small>Actual portal view</small></Link>
      <Link href="/demo" className={styles.role}><span>✦</span><b>Student</b><small>Actual portal view</small></Link>
      <Link href="/demo/practice" className={styles.role}><span>▦</span><b>Full Sandbox</b><small>Interactive feature simulation</small></Link>
    </div>
  </section>;
}
