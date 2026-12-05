"use client";

const SPONSOR = {
  name: "BahaySuite",
  description:
    "Manage short-term bookings and monthly rentals in one place, with practical tools for bookings, tenants and payments.",
  features: [
    "Bring booking calendars together",
    "Keep track of rentals and tenants",
    "Monitor rent and payment activity"
  ],
  url: "https://bahaysuite.com/",
  logo: "https://bahaysuite.com/_next/image?q=75&url=%2Fbrand%2Fbahaysuite-logo.png&w=3840"
};

export default function LoginSponsorPlacement() {
  return (
    <aside className="auth-sponsor-card" aria-label="Sponsored partner: BahaySuite">
      <div className="auth-sponsor-kicker">SPONSORED PARTNER</div>
      <a
        className="auth-sponsor-logo-wrap"
        href={SPONSOR.url}
        target="_blank"
        rel="sponsored nofollow noopener noreferrer"
        aria-label="Visit BahaySuite"
      >
        <img
          src={SPONSOR.logo}
          alt="BahaySuite"
          width="260"
          height="52"
          loading="lazy"
        />
      </a>
      <p className="auth-sponsor-subtitle">Property and rental management, made simpler.</p>
      <p className="auth-sponsor-description">{SPONSOR.description}</p>
      <ul className="auth-sponsor-features">
        {SPONSOR.features.map(feature => <li key={feature}>{feature}</li>)}
      </ul>
      <a
        className="auth-sponsor-cta"
        href={SPONSOR.url}
        target="_blank"
        rel="sponsored nofollow noopener noreferrer"
      >
        Explore BahaySuite <span aria-hidden="true">↗</span>
      </a>
    </aside>
  );
}
