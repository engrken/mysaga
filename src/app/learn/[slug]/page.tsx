import { notFound } from "next/navigation";
import { getLearningArticle, learningArticles } from "@/data/learning-hub";
import LearningHubAdSenseLoader from "@/components/LearningHubAdSenseLoader";
import { learningEditorialAttribution } from "@/data/learning-hub";

export function generateStaticParams() {
  return learningArticles.map(article => ({ slug: article.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const article = getLearningArticle(slug);
  if (!article) return { title: "Guide not found | SAGA Learning Hub", robots: { index: false, follow: false } };
  return {
    title: article.title + " | SAGA Learning Hub",
    description: article.excerpt,
    authors: [{ name: learningEditorialAttribution.author, url: "https://sagaportal.online/about" }],
    alternates: { canonical: "/learn/" + article.slug },
    openGraph: {
      title: article.title,
      description: article.excerpt,
      url: "/learn/" + article.slug,
      siteName: "SAGA Portal",
      type: "article",
      publishedTime: learningEditorialAttribution.publishedISO,
      modifiedTime: learningEditorialAttribution.updatedISO,
      authors: ["SAGA Learning Hub"]
    }
  };
}

export default async function LearningArticlePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const article = getLearningArticle(slug);
  if (!article) notFound();
  const articleStructuredData = {
    "@context": "https://schema.org",
    "@type": "TechArticle",
    headline: article.title,
    description: article.excerpt,
    author: { "@type": "Organization", name: learningEditorialAttribution.author, url: "https://sagaportal.online/about" },
    publisher: { "@type": "Organization", name: learningEditorialAttribution.publisher, url: "https://sagaportal.online/about" },
    datePublished: learningEditorialAttribution.publishedISO,
    dateModified: learningEditorialAttribution.updatedISO,
    mainEntityOfPage: "https://sagaportal.online/learn/" + article.slug
  };
  return (
    <>
      <LearningHubAdSenseLoader />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(articleStructuredData).replace(/</g, "\\u003c") }} />
      <main className="learning-hub learning-article-page">
      <header className="learning-nav"><a href="/learn" className="learning-brand"><span>S</span><b>SAGA <small>LEARNING HUB</small></b></a><nav aria-label="Learning Hub navigation"><a href="/learn">All guides</a><a href="/about">About</a><a href="/contact">Contact</a><a href="/">SAGA Portal</a></nav></header>
      <div className="learning-container">
        <div className="learning-breadcrumb"><a href="/learn">Learning Hub</a><span>/</span><span>{article.category}</span></div>
        <div className="learning-article-layout">
          <article className="learning-article-content">
            <header className="learning-article-header"><span className="learning-category">{article.category}</span><h1>{article.title}</h1><p className="learning-article-deck">{article.excerpt}</p><div className="learning-meta">{article.readTime} <span>·</span> {article.level} <span>·</span> SAGA Learning Hub</div><p className="learning-meta learning-article-attribution"><strong>Publisher / editorial author:</strong> {learningEditorialAttribution.author}<br /><strong>Revised edition published:</strong> {learningEditorialAttribution.published}<br /><strong>Last editorial review:</strong> {learningEditorialAttribution.updated}</p></header>
            <p className="learning-article-intro">{article.intro}</p>
            {article.sections.map((section,index)=><section className="learning-content-section" key={section.heading}><h2>{section.heading}</h2>{section.paragraphs?.map((paragraph,i)=><p key={i}>{paragraph}</p>)}{section.bullets&&<ul>{section.bullets.map((bullet,i)=><li key={i}>{bullet}</li>)}</ul>}{section.steps&&<ol className="learning-steps">{section.steps.map((step,i)=><li key={step.title}><span>{String(i+1).padStart(2,"0")}</span><div><b>{step.title}</b><p>{step.detail}</p></div></li>)}</ol>}{section.note&&<p className="learning-note">{section.note}</p>}</section>)}
            <section className="learning-content-section learning-further-reading" aria-labelledby="learning-further-reading">
              <h2 id="learning-further-reading">Further reading and technical references</h2>
              <p>These sources provide additional explanations and technical context for the concepts covered in this guide. Check the current datasheet, equipment manual, or applicable laboratory procedure before applying a value to a real circuit.</p>
              <ul>{article.references.map(reference=><li key={reference.url}><a href={reference.url} target="_blank" rel="noopener noreferrer">{reference.title}</a></li>)}</ul>
            </section>
            <div className="learning-takeaway"><span>THE TAKEAWAY</span><p>{article.takeaway}</p></div>
            <div className="learning-article-disclaimer">Educational content is a learning aid, not a substitute for your instructor’s laboratory procedures, official datasheets, applicable electrical safety standards, or professional supervision. Verify values and component ratings before working on a circuit.</div>
            <div className="learning-article-bottom"><a href="/learn">← Explore all 10 guides</a><a href="/">Visit SAGA Portal →</a></div>
          </article>
          <aside className="learning-article-sidebar"><div className="learning-sidebar-card"><span className="learning-eyebrow">KEEP EXPLORING</span><h3>Build your engineering instincts.</h3><p>Explore more explainers and practical guides across five ECE-friendly topics.</p><a href="/learn">Browse all topics →</a></div><div className="learning-sidebar-related"><span className="learning-eyebrow">MORE TO READ</span>{learningArticles.filter(item=>item.slug!==article.slug).slice(0,4).map(item=><a href={"/learn/"+item.slug} key={item.slug}>{item.title}<small>{item.readTime}</small></a>)}</div></aside>
        </div>
      </div>
      <footer className="learning-footer"><a href="/learn">SAGA Learning Hub</a><span>Learn it. Build it. Share it.</span><span><a href="/about">About</a> · <a href="/contact">Contact</a> · <a href="/privacy">Privacy Notice</a> · <a href="/terms">Terms</a></span></footer>
      </main>
    </>
  );
}
