const SPONSOR = {
  name: "BahaySuite",
  description:
    "Manage short-term bookings and monthly rentals in one place. Bring Airbnb, Booking.com, Agoda and Vrbo calendars together, while keeping track of rent, tenants and payments.",
  url: "https://bahaysuite.com/",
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
      <div className="fw-semibold">{SPONSOR.name}</div>
      <p className="small text-secondary mb-3">{SPONSOR.description}</p>
      <a
        className="btn btn-sm btn-outline-primary"
        href={SPONSOR.url}
        target="_blank"
        rel="sponsored nofollow noopener noreferrer"
      >
        Explore BahaySuite <span aria-hidden="true">↗</span>
      </a>
    </aside>
  );
}
