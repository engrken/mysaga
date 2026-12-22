import { learningArticles, learningTopics } from "@/data/learning-hub";
import LearningHubAdSenseLoader from "@/components/LearningHubAdSenseLoader";

export const metadata = {
  title: "SAGA Learning Hub | Practical Electronics & Engineering Guides",
  description: "Student-friendly electronics engineering explainers, digital systems, communications, embedded projects, and practical laboratory how-to guides.",
  alternates: { canonical: "/learn" },
  openGraph: {
    title: "SAGA Learning Hub | Practical Electronics & Engineering Guides",
    description: "Clear, student-friendly engineering explainers and practical laboratory guides.",
    url: "/learn",
    siteName: "SAGA Portal",
    type: "website"
  }
};

export default function LearningHubPage() {
  const featured = learningArticles.filter(article => article.featured);
  return (
    <>
      <LearningHubAdSenseLoader />
      <main className="learning-hub">
      <header className="learning-nav">
        <a href="/" className="learning-brand"><span>S</span><b>SAGA <small>LEARNING HUB</small></b></a>
        <nav aria-label="Learning Hub navigation"><a href="/">SAGA Portal</a><a href="/about">About</a><a href="/contact">Contact</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a></nav>
      </header>
      <section className="learning-hero">
        <div className="learning-hero-copy">
          <span className="learning-eyebrow">THE ENGINEERING STUDENT FIELD GUIDE</span>
          <h1>Curiosity is your most powerful <em>lab equipment.</em></h1>
          <p>Clear explanations. Practical how-tos. Engineering ideas you can take from the page to the breadboard, the lab, and your next project.</p>
          <a href="#latest-guides" className="learning-primary-link">Explore the guides <span>↓</span></a>
        </div>
        <div className="learning-hero-art" aria-label="Illustration of electronics circuit traces">
          <div className="learning-orbit orbit-one"/><div className="learning-orbit orbit-two"/>
          <div className="learning-chip"><span>ECE</span><b>THINK<br/>BUILD<br/>TEST</b><small>ENGINEERING NOTES · VOL. 01</small></div>
          <i className="learning-node node-a"/><i className="learning-node node-b"/><i className="learning-node node-c"/>
        </div>
      </section>
      <div className="learning-container">
        <div className="learning-intro-row"><div><span className="learning-eyebrow">START HERE</span><h2>Five topics. Ten useful reads.</h2><p>Made for students who want to understand the why—not just copy the formula.</p></div><span className="learning-count">10 STARTER ARTICLES</span></div>
        <div className="learning-topic-grid">
          {learningTopics.map((topic,index)=><a className={"learning-topic learning-topic--"+topic.color} href={"#topic-"+index} key={topic.name}><span>0{index+1}</span><b>{topic.name}</b><small>{topic.description}</small></a>)}
        </div>
        <section className="learning-featured" id="latest-guides">
          <div className="learning-section-heading"><div><span className="learning-eyebrow">EDITOR'S STARTING POINTS</span><h2>Good questions make great engineers.</h2></div><span>FEATURED GUIDES</span></div>
          <div className="learning-feature-grid">
            {featured.map((article,index)=><article className="learning-feature-card" key={article.slug}><div className={"learning-feature-art learning-feature-art--"+index}><span>{["01 / CIRCUITS","02 / LOGIC","03 / SIGNALS","04 / EMBEDDED","05 / LAB NOTES"][index]}</span><b>{["V = I × R","0 1 1 0","~ SIGNAL ~","{ CODE + CIRCUIT }","MEASURE → FIX"][index]}</b></div><div className="learning-card-copy"><span className="learning-category">{article.category}</span><h3><a href={"/learn/"+article.slug}>{article.title}</a></h3><p>{article.excerpt}</p><div className="learning-meta">{article.readTime} <span>·</span> {article.level}</div><a className="learning-read-link" href={"/learn/"+article.slug}>Read the guide <span>→</span></a></div></article>)}
          </div>
        </section>
        {learningTopics.map((topic,index)=>{const articles=learningArticles.filter(article=>article.category===topic.name);return <section className="learning-topic-section" id={"topic-"+index} key={topic.name}><div className="learning-section-heading"><div><span className="learning-eyebrow">TOPIC 0{index+1}</span><h2>{topic.name}</h2><p>{topic.description}</p></div><span>{articles.length} GUIDES</span></div><div className="learning-article-list">{articles.map((article,i)=><article className="learning-list-item" key={article.slug}><span className="learning-list-number">0{i+1}</span><div><span className="learning-category">{article.level} · {article.readTime}</span><h3><a href={"/learn/"+article.slug}>{article.title}</a></h3><p>{article.excerpt}</p></div><a className="learning-arrow" href={"/learn/"+article.slug} aria-label={"Read "+article.title}>↗</a></article>)}</div></section>})}
        <section className="learning-newsletter-note"><span className="learning-eyebrow">LEARN IT. BUILD IT. SHARE IT.</span><h2>One concept understood is better than ten formulas memorized.</h2><p>Use these guides as a starting point, then verify component limits, datasheets, laboratory instructions, and local safety requirements before building.</p><a href="/">Back to SAGA Portal <span>→</span></a></section>
      </div>
      <footer className="learning-footer"><a href="/">SAGA Portal</a><span>Independent student learning resources · Engineering notes for curious minds</span><span><a href="/about">About</a> · <a href="/contact">Contact</a> · <a href="/privacy">Privacy Notice</a> · <a href="/terms">Terms</a></span></footer>
      </main>
    </>
  );
}
