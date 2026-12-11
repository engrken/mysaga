import Link from "next/link";
import styles from "./DemoPromo.module.css";

export default function DemoPromo() {
  return <section className={styles.section} id="demo" aria-labelledby="saga-demo-title">
    <div className={styles.copy}>
      <span className={styles.eyebrow}>EXPLORE BEFORE YOU REGISTER</span>
      <h2 id="saga-demo-title">Test the Software</h2>
      <p>Explore the current Teacher and Student portal using the actual SAGA application, with fictional academic records and protected read-only guest access.</p>
      <Link href="/demo" className={styles.cta}>Explore the demo <span aria-hidden="true">→</span></Link>
      <small>Authentic portal experience · Fictional records · No real records changed</small>
    </div>
    <div className={styles.roles} aria-label="Available demo roles">
      <Link href="/demo" className={styles.role}><span>▤</span><b>Teacher</b><small>Actual portal view</small></Link>
      <Link href="/demo" className={styles.role}><span>✦</span><b>Student</b><small>Actual portal view</small></Link>
    </div>
  </section>;
}
