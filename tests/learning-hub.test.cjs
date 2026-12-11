const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("Learning Hub publishes ten original starter articles across five topics", () => {
  const data = read("src/data/learning-hub.ts");
  const slugs = [...data.matchAll(/slug: "([^"]+)"/g)].map(match => match[1]);
  const topics = [...data.matchAll(/name: "([^"]+)"/g)].map(match => match[1]).slice(0, 5);
  assert.equal(slugs.length, 10);
  assert.equal(new Set(slugs).size, 10);
  assert.equal(topics.length, 5);
  for (const topic of topics) assert.ok(data.includes('category: "' + topic + '"'), "Missing article topic " + topic);
});

test("public Learning Hub has a listing, SEO article routes, and all starter articles", () => {
  const listing = read("src/app/learn/page.tsx");
  const article = read("src/app/learn/[slug]/page.tsx");
  assert.ok(listing.includes("learningArticles"));
  assert.ok(listing.includes("learningTopics"));
  assert.ok(article.includes("generateStaticParams"));
  assert.ok(article.includes("generateMetadata"));
  assert.ok(article.includes("notFound()"));
  assert.ok(article.includes("Educational content is a learning aid"));
});

test("ad reservations are clearly disclosed and do not load advertising code", () => {
  const listing = read("src/app/learn/page.tsx");
  const article = read("src/app/learn/[slug]/page.tsx");
  const privacy = read("src/app/privacy/page.tsx");
  const terms = read("src/app/terms/page.tsx");
  for (const source of [listing, article]) {
    assert.ok(source.includes("Ad space reserved"));
    assert.ok(source.includes("Advertising is not active"));
    assert.ok(!source.includes("adsbygoogle"));
    assert.ok(!source.includes("pagead2.googlesyndication.com"));
  }
  assert.ok(privacy.includes("at /learn contains"));
  assert.ok(privacy.includes("no Google-served ads are"));
  assert.ok(terms.includes("no Google-served advertisements are requested"));
});

test("public Learning Hub metadata, crawler routes, and sitemap are configured", () => {
  const listing = read("src/app/learn/page.tsx");
  const article = read("src/app/learn/[slug]/page.tsx");
  const robots = read("src/app/robots.ts");
  const sitemap = read("src/app/sitemap.ts");
  const about = read("src/app/about/page.tsx");
  const contact = read("src/app/contact/page.tsx");
  assert.ok(listing.includes('canonical: "/learn"'));
  assert.ok(article.includes('canonical: "/learn/" + article.slug'));
  assert.ok(robots.includes("sitemap.xml"));
  assert.ok(sitemap.includes("learningArticles"));
  assert.ok(sitemap.includes("https://sagaportal.online"));
  assert.ok(about.includes("Independent educational resource"));
  assert.ok(contact.includes("SAGA_PRIVACY_CONTACT_EMAIL"));
  assert.ok(listing.includes('href="/about"'));
  assert.ok(listing.includes('href="/contact"'));
});

test("privacy notice accurately describes the inactive AdSense state", () => {
  const privacy = read("src/app/privacy/page.tsx");
  assert.ok(privacy.includes("No Google AdSense script or advertising tag is currently loaded"));
  assert.ok(!privacy.includes("The Google AdSense script is included by the shared site layout"));
});

test("the main public landing page links to the Learning Hub without changing portal destinations", () => {
  const landing = read("src/components/LandingPage.tsx");
  assert.ok(landing.includes('<Link href="/learn">Learning Hub</Link>'));
  assert.ok(landing.includes('const portalBase = "https://my.sagaportal.online"'));
});
