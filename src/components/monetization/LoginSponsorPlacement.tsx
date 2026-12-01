type SponsorConfig = { name: string; description: string; url: string; label: string };

function getSponsorConfig(): SponsorConfig | null {
  const name = process.env.NEXT_PUBLIC_SAGA_LOGIN_SPONSOR_NAME?.trim();
  const description = process.env.NEXT_PUBLIC_SAGA_LOGIN_SPONSOR_DESCRIPTION?.trim();
  const rawUrl = process.env.NEXT_PUBLIC_SAGA_LOGIN_SPONSOR_URL?.trim();
  if (!name || !description || !rawUrl) return null;

  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "https:") return null;
    return { name, description, url: url.toString(), label: "Sponsored partner" };
  } catch {
    return null;
  }
}

export default function LoginSponsorPlacement() {
  const sponsor = getSponsorConfig();
  if (!sponsor) return null;

  return (
    <aside className="border rounded-3 p-3 mt-4 bg-body-tertiary" aria-label="Sponsored partner">
      <div className="small text-uppercase fw-semibold text-secondary mb-2">{sponsor.label}</div>
      <div className="fw-semibold">{sponsor.name}</div>
      <p className="small text-secondary mb-2">{sponsor.description}</p>
      <a className="small" href={sponsor.url} target="_blank" rel="sponsored nofollow noopener noreferrer">
        Learn more <span aria-hidden="true">↗</span>
      </a>
    </aside>
  );
}
