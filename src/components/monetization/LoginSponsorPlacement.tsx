const SPONSOR = {
  name: "BahaySuite",
  description:
    "Manage short-term bookings and monthly rentals in one place. Bring Airbnb, Booking.com, Agoda and Vrbo calendars together, while keeping track of rent, tenants and payments.",
  url: "https://bahaysuite.com/",
  logo: "https://bahaysuite.com/_next/image?q=75&url=%2Fbrand%2Fbahaysuite-logo.png&w=3840"
};

export default function LoginSponsorPlacement() {
  return (
    <aside
      className="border rounded-3 p-3 mt-4 bg-body-tertiary"
      aria-label="Sponsored partner: BahaySuite"
    >
      <div className="small text-uppercase fw-semibold text-secondary mb-2">
        Sponsored partner
      </div>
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
      <p className="auth-sponsor-description">{SPONSOR.description}</p>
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
