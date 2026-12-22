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
  assert.doesNotMatch(listing, /from ["']next\/link["']/);
  assert.doesNotMatch(article, /from ["']next\/link["']/);
  assert.ok(article.includes("generateStaticParams"));
  assert.ok(article.includes("generateMetadata"));
  assert.ok(article.includes("notFound()"));
  assert.ok(article.includes("Educational content is a learning aid"));
});

test("public Learning Hub has no inactive ad reservations and every guide includes study references", () => {
  const listing = read("src/app/learn/page.tsx");
  const article = read("src/app/learn/[slug]/page.tsx");
  const data = read("src/data/learning-hub.ts");
  const privacy = read("src/app/privacy/page.tsx");
  const terms = read("src/app/terms/page.tsx");

  for (const source of [listing, article]) {
    assert.doesNotMatch(source, /AdReservation|learning-ad-frame|Ad space reserved|ADVERTISEMENT/i);
    assert.doesNotMatch(source, /adsbygoogle|pagead2[.]googlesyndication[.]com/i);
  }
  assert.equal((data.match(/readTime: "\d+ min read", references:/g) || []).length, 10);
  assert.equal((data.match(/heading: "Practice check"/g) || []).length, 10);
  assert.ok(article.includes("Further reading and technical references"));
  assert.ok(article.includes("learningEditorialAttribution"));
  assert.ok(article.includes("datePublished"));
  assert.ok(article.includes("dateModified"));
  assert.ok(article.includes("TechArticle"));
  assert.ok(article.includes("Publisher / editorial author:"));
  assert.ok(data.includes('author: "SAGA Learning Hub"'));
  assert.ok(data.includes('publisher: "SAGA Learning Hub"'));
  assert.ok(data.includes('published: "December 22, 2026"'));
  assert.ok(data.includes('updated: "December 22, 2026"'));
  assert.ok(!data.includes("TODO(author)"));
  assert.ok(!data.includes("TODO(editor)"));
  assert.doesNotMatch(listing, /LearningHubAdSenseLoader/);
  assert.ok(privacy.includes("The Google AdSense loader is eligible only"));
  assert.ok(privacy.includes("Google Ads Settings"));
  assert.ok(privacy.includes("myadcenter.google.com"));
  assert.ok(privacy.includes("www.google.com/settings/ads"));
  assert.ok(privacy.includes("aboutads.info"));
  assert.ok(privacy.includes("SAGA_ADSENSE_CMP_READY"));
  assert.ok(privacy.includes("Google-certified consent management platform (CMP)"));
  assert.ok(privacy.includes("Transparency and Consent Framework (TCF)"));
  assert.ok(privacy.includes("authenticated portal and academic workspaces remain ad-free"));
  assert.ok(terms.includes("AdSense may be enabled only"));
  assert.ok(terms.includes("Google Ads Settings"));
  assert.ok(terms.includes("myadcenter.google.com"));
  assert.ok(terms.includes("2026-12-17.1"));
  assert.ok(terms.includes("Document updated December 22, 2026"));
});


test("public Learning Hub metadata, crawler routes, and sitemap are configured", () => {
  const listing = read("src/app/learn/page.tsx");
  const article = read("src/app/learn/[slug]/page.tsx");
  const robots = read("src/app/robots.ts");
  const sitemap = read("src/app/sitemap.ts");
  const about = read("src/app/about/page.tsx");
  const contact = read("src/app/contact/page.tsx");
  const adsTxt = read("src/app/ads.txt/route.ts");
  const adsense = read("src/lib/adsense.ts");
  assert.ok(adsTxt.includes("google.com, pub-") && adsTxt.includes("DIRECT, f08c47fec0942fa0"));
  assert.ok(adsense.includes("ADSENSE_PUBLISHER_ID"));
  assert.ok(adsense.includes("SAGA_ADSENSE_CMP_READY"));
  assert.ok(adsense.includes("SAGA_ADSENSE_EDITORIAL_REVIEW_READY"));
  assert.ok(adsense.includes("PUBLISHER_ID_PATTERN"));
  assert.ok(read(".env.example").includes('ADSENSE_PUBLISHER_ID="7416698538862641"'));
  assert.ok(listing.includes('canonical: "/learn"'));
  assert.ok(article.includes('canonical: "/learn/" + article.slug'));
  assert.ok(robots.includes("sitemap.xml"));
  assert.ok(robots.includes('userAgent: "Googlebot"'));
  assert.ok(robots.includes('userAgent: "Mediapartners-Google"'));
  assert.ok(robots.includes('host === "my.sagaportal.online"'));
  assert.ok(robots.includes('host === "mysaga.vercel.app"'));
  assert.ok(robots.includes('allow: ["/ads.txt"]'));
  assert.ok(robots.includes('disallow: ["/"]'));
  assert.ok(robots.includes('"/login"'));
  for (const route of [
    "/*/overview", "/*/classes", "/*/classes/*", "/*/profile",
    "/*/simulator", "/*/chats", "/*/announcements", "/*/submissions",
    "/*/my-submissions", "/*/academic-assistant", "/*/teacher-summary"
  ]) assert.ok(robots.includes('"' + route + '"'), "Missing private school route exclusion: " + route);

  assert.ok(sitemap.includes("learningArticles"));
  assert.ok(sitemap.includes("lastModified"));
  assert.ok(sitemap.includes("https://sagaportal.online"));
  assert.ok(about.includes("independently designed and developed"));
  assert.ok(about.includes("not an official website"));
  assert.ok(contact.includes("SAGA_PRIVACY_CONTACT_EMAIL"));
  assert.ok(contact.includes("privacy@sagaportal.online"));
  assert.ok(!contact.includes("TODO(owner)"));
  const guideIndex = read("src/app/guides/page.tsx");
  const guideArticle = read("src/app/guides/[slug]/page.tsx");
  const guideData = read("src/lib/platform-guide-outlines.ts");
  assert.ok(guideIndex.includes("index: false"));
  assert.ok(guideArticle.includes("index: false"));
  assert.ok(guideArticle.includes("TODO(author)"));
  assert.ok(guideData.includes("verify the current"));
  assert.ok(listing.includes('href="/about"'));
  assert.ok(listing.includes('href="/contact"'));
});

test("privacy notice accurately scopes AdSense and explains advertising cookies", () => {
  const privacy = read("src/app/privacy/page.tsx");
  const loginPrivacy = read("src/components/LoginPrivacyNotice.tsx");
  assert.ok(privacy.includes("only on valid, substantive individual Learning Hub articles"));
  assert.ok(privacy.includes("Google Ads Settings"));
  assert.ok(privacy.includes("aboutads.info"));
  assert.ok(privacy.includes("Google-certified consent management platform (CMP)"));
  assert.ok(privacy.includes("Transparency and Consent Framework (TCF)"));
  assert.ok(privacy.includes("authenticated portal and academic workspaces remain ad-free"));
  assert.ok(loginPrivacy.includes("does not load AdSense or display ads"));
  assert.match(loginPrivacy, /public Learning\s+Hub article pages only/);
});

test("the main public landing page links to the Learning Hub without changing portal destinations", () => {
  const landing = read("src/components/LandingPage.tsx");
  assert.ok(landing.includes('<Link href="/learn">Learning Hub</Link>'));
  assert.ok(landing.includes('const portalBase = "https://my.sagaportal.online"'));
});
