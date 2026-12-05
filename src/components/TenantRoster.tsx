"use client";
import FeedbackDialog from "./FeedbackDialog";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useState, type FormEvent } from "react";
import AccountMenu, { type AccountTheme } from "./AccountMenu";
import { saveSagaTheme } from "./ThemeSync";
import StudentDirectoryRequestPanel from "./StudentDirectoryRequestPanel";
import CreatePortalAccountAction from "./CreatePortalAccountAction";
import StudentSchoolRemovalAction from "./StudentSchoolRemovalAction";
import StudentDirectoryCsvImport from "./StudentDirectoryCsvImport";

const statusLabels = {
  VERIFIED: "Verified",
  UNVERIFIED: "Unverified",
  NO_ACCOUNT: "No portal account",
  CLASS_ONLY: "Class roster only",
  ARCHIVED: "Archived"
};
type RosterStatus = keyof typeof statusLabels;
type School = { id: string; name: string };
type RosterEntry = {
  key: string;
  accountId: string | null;
  studentNumber: string | null;
  fullName: string;
  firstName: string | null;
  middleName: string | null;
  lastName: string | null;
  email: string | null;
  courseProgram?: string | null;
  yearLevel?: string | null;
  section?: string | null;
  status: RosterStatus;
  updatedAt: string | null;
  directoryUpdatedAt?: string | null;
  pendingActivation?: boolean;
  protected?: boolean;
  removalReason?: string | null;
  restoredRequiresOtp?: boolean;
};

export default function TenantRoster({ school, schools, roster, managerName, managerEmail, managerSchoolSlug, managerProfileImagePath }: {
  school: School; schools: School[]; roster: "students" | "teachers";
  managerName: string; managerEmail: string; managerSchoolSlug: string; managerProfileImagePath: string | null;
}) {
  const router = useRouter();
  const isStudentRoster = roster === "students";
  const heading = isStudentRoster ? "Student roster" : "Teacher roster";
  const endpoint = `/api/tenant-management/schools/${encodeURIComponent(school.id)}/${roster}`;
  const [filters, setFilters] = useState({ query: "", status: "ALL", program: "", yearLevel: "", section: "", page: 1 });
  const [filterOptions, setFilterOptions] = useState<{ programs: string[]; yearLevels: string[]; sections: string[] }>({ programs: [], yearLevels: [], sections: [] });
  const [entries, setEntries] = useState<RosterEntry[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [editing, setEditing] = useState<RosterEntry | null>(null);
  const [editEmail, setEditEmail] = useState("");
  const [editFirstName, setEditFirstName] = useState("");
  const [editMiddleName, setEditMiddleName] = useState("");
  const [editLastName, setEditLastName] = useState("");
  const [editProgram, setEditProgram] = useState("");
  const [editYear, setEditYear] = useState("");
  const [editSection, setEditSection] = useState("A");
  const [verified, setVerified] = useState(false);
  const [saving, setSaving] = useState(false);
  const [verifying, setVerifying] = useState<RosterEntry | null>(null);
  const [verificationPassword, setVerificationPassword] = useState("");
  const [verificationConfirmed, setVerificationConfirmed] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const [theme, setTheme] = useState<AccountTheme>("light");
  useEffect(() => {
    const saved = window.localStorage.getItem("saga-portal-theme");
    if (saved === "dark" || saved === "light") setTheme(saved);
  }, []);
  function setAppearance(next: AccountTheme) {
    saveSagaTheme(next);
    setTheme(next);
  }
  async function logout() {
    const response = await fetch("/api/auth/logout", { method: "POST" });
    if (!response.ok) throw new Error("Could not sign out.");
    router.replace("/login");
    router.refresh();
  }

  useEffect(() => {
    const controller = new AbortController();
    const search = new URLSearchParams({ query: filters.query, status: filters.status, program: filters.program, yearLevel: filters.yearLevel, section: filters.section, page: String(filters.page) });
    setLoading(true);
    setListError("");
    async function load() {
      try {
        const response = await fetch(`${endpoint}?${search}`, { cache: "no-store", signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load the roster.");
        setEntries(data[roster]);
        setHasMore(data.hasMore);
        if (isStudentRoster && data.filterOptions) setFilterOptions(data.filterOptions);
      } catch (error) {
        if (!controller.signal.aborted) setListError(error instanceof Error ? error.message : "Could not load the roster.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [endpoint, filters, revision, roster, isStudentRoster]);

  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setEditing(null);
    setVerifying(null);
    setNotice("");
    setFilters({ query: String(data.get("query") ?? "").trim(), status: String(data.get("status") ?? "ALL"), program: String(data.get("program") ?? ""), yearLevel: String(data.get("yearLevel") ?? ""), section: String(data.get("section") ?? ""), page: 1 });
  }

  function beginEdit(entry: RosterEntry) {
    setVerifying(null);
    setEditing(entry);
    setEditEmail(entry.email ?? "");
    setEditFirstName(entry.firstName ?? "");
    setEditMiddleName(entry.middleName ?? "");
    setEditLastName(entry.lastName ?? "");
    setEditProgram(entry.courseProgram ?? "");
    setEditYear(entry.yearLevel ?? "");
    setEditSection(entry.section || "A");
    setVerified(entry.status === "VERIFIED");
    setSaveError("");
    setNotice("");
  }

  function beginManualVerification(entry: RosterEntry) {
    if (!entry.accountId || entry.status !== "UNVERIFIED") return;
    setEditing(null);
    setVerifying(entry);
    setVerificationPassword("");
    setVerificationConfirmed(false);
    setSaveError("");
    setNotice("");
  }

  async function verifyManually(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!verifying?.accountId || !verifying.updatedAt || saving || !verificationConfirmed) return;
    setSaving(true);
    setSaveError("");
    try {
      const response = await fetch(endpoint, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "VERIFY_MANUALLY",
          accountId: verifying.accountId,
          updatedAt: verifying.updatedAt,
          currentPassword: verificationPassword,
          confirmedSchoolRecord: true
        })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not manually verify this student.");
      setNotice(data.changed
        ? `${verifying.fullName} has been manually verified. The student can now sign in using their existing password.`
        : "This student account is already verified.");
      setVerifying(null);
      setVerificationPassword("");
      setVerificationConfirmed(false);
      setRevision(value => value + 1);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Could not manually verify this student.");
    } finally {
      setSaving(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || saving) return;
    const fields = new FormData(event.currentTarget);
    const common = { email: editEmail, updatedAt: editing.updatedAt, currentPassword: fields.get("currentPassword") };
    const details = { firstName: editFirstName.trim(), middleName: editMiddleName.trim() || null, lastName: editLastName.trim(), courseProgram: editProgram.trim(), yearLevel: editYear.trim(), section: editSection.trim() || "A" };
    const payload = editing.accountId
      ? { ...common, ...(isStudentRoster ? details : {}), kind: "ACCOUNT", accountId: editing.accountId, verified }
      : { ...common, ...details, kind: editing.status === "CLASS_ONLY" ? "CLASS_ONLY" : "DIRECTORY", studentNumber: editing.studentNumber };
    setSaving(true);
    setSaveError("");
    try {
      const response = await fetch(endpoint, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not update the record.");
      setNotice(data.changed ? (editing.status === "CLASS_ONLY" ? "Student directory record created." : "Student information updated.") : "The record already matches these settings.");
      setEditing(null);
      setRevision(value => value + 1);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Could not update the record.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="tenant-roster-page container py-4" data-bs-theme={theme}>
      <header className="tenant-roster-header mb-4">
        <div><Link href="/manage" className="small text-decoration-none">← Tenant management</Link>
          <h1 className="h2 fw-bold mt-3 mb-1">{heading}</h1>
          <p className="text-secondary mb-0">{school.name}</p>
        </div>
        <AccountMenu
          fullName={managerName}
          email={managerEmail}
          role="Teacher"
          profileImagePath={managerProfileImagePath}
          theme={theme}
          onThemeChange={setAppearance}
          onEditProfile={() => router.push(`/${encodeURIComponent(managerSchoolSlug)}/profile`)}
          onLogout={logout}
          onTenantDashboard={() => router.push("/manage")}
        />
      </header>

      {isStudentRoster && <StudentDirectoryRequestPanel schoolId={school.id} onChanged={() => setRevision(value => value + 1)} />}

      {isStudentRoster && <StudentDirectoryCsvImport schoolId={school.id} onImported={() => setRevision(value => value + 1)} />}

      <section className="surface p-3 p-lg-4" aria-label={heading}>
        <div className="mb-3">
          <label className="form-label" htmlFor="roster-school">School</label>
          <select id="roster-school" className="form-select" value={school.id} disabled={saving}
            onChange={event => router.push(`/manage/${encodeURIComponent(event.target.value)}/${roster}`)}>
            {schools.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
          </select>
        </div>
        <form key={JSON.stringify(filters)} onSubmit={filter} className="row g-2 align-items-end mb-3 roster-filter-form">
          <div className="col-12 col-md">
            <label className="form-label" htmlFor="roster-query">{isStudentRoster ? "Name or student ID" : "Name or email"}</label>
            <input id="roster-query" name="query" type="search" className="form-control" maxLength={100} defaultValue={filters.query} />
          </div>
          {isStudentRoster && <>
            <div className="col-12 col-sm-6 col-lg-2">
              <label className="form-label" htmlFor="roster-program">Program</label>
              <select id="roster-program" name="program" className="form-select" defaultValue={filters.program}>
                <option value="">All programs</option>
                {filterOptions.programs.map(value => <option key={value} value={value}>{value}</option>)}
              </select>
            </div>
            <div className="col-6 col-lg-2">
              <label className="form-label" htmlFor="roster-year">Year level</label>
              <select id="roster-year" name="yearLevel" className="form-select" defaultValue={filters.yearLevel}>
                <option value="">All year levels</option>
                {filterOptions.yearLevels.map(value => <option key={value} value={value}>{value}</option>)}
              </select>
            </div>
            <div className="col-6 col-lg-2">
              <label className="form-label" htmlFor="roster-section">Section</label>
              <select id="roster-section" name="section" className="form-select" defaultValue={filters.section}>
                <option value="">All sections</option>
                {filterOptions.sections.map(value => <option key={value} value={value}>{value}</option>)}
              </select>
            </div>
          </>}
          <div className="col-8 col-md-3 col-lg-2">
            <label className="form-label" htmlFor="roster-status">Verification status</label>
            <select id="roster-status" name="status" className="form-select" defaultValue={filters.status}>
              <option value="ALL">All statuses</option>
              {Object.entries(statusLabels).filter(([value]) => isStudentRoster || value === "VERIFIED" || value === "UNVERIFIED").map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
          <div className="col-4 col-md-auto"><button type="submit" className="btn btn-primary w-100" disabled={saving}>Filter</button></div>
        </form>

        <FeedbackDialog open={Boolean(listError || saveError || notice)} variant={listError || saveError ? "error" : "success"} title={listError ? "Roster could not be loaded" : saveError ? "Roster record could not be saved" : "Roster updated"} message={listError || saveError || notice} dismissLabel={listError ? "Retry loading roster" : "Got it"} onClose={() => { if (listError) setRevision(value => value + 1); else { setSaveError(""); setNotice(""); } }} />
        {loading ? <p className="mb-0 py-3 text-secondary" role="status">Loading {roster}…</p>
          : listError ? null
          : entries.length === 0 ? <p className="mb-0 py-3 text-secondary">No {roster} match these filters.</p>
          : <div className="table-responsive">
            <table className="table align-middle mb-0">
              <thead><tr>{isStudentRoster ? <><th scope="col">Last Name</th><th scope="col">First Name</th><th scope="col">Middle Name</th></> : <th scope="col">Name</th>}{isStudentRoster && <th scope="col">Student ID</th>}<th scope="col">Program / Year / Section</th><th scope="col">Email</th><th scope="col">Verification</th><th scope="col"><span className="visually-hidden">Actions</span></th></tr></thead>
              <tbody>{entries.map(entry => (
                <Fragment key={entry.key}>
                  <tr>
                    <th scope="row">{isStudentRoster ? entry.lastName || "—" : entry.fullName}</th>
                    {isStudentRoster && <><td>{entry.firstName || "—"}</td><td>{entry.middleName || "—"}</td><td className="text-nowrap">{entry.studentNumber || "—"}</td></>}
                    <td>{isStudentRoster ? [entry.courseProgram, entry.yearLevel, entry.section || "A"].filter(Boolean).join(" · ") : "—"}</td><td className="text-break">{entry.email || "—"}</td>
                    <td>
                      <div className="d-flex flex-column align-items-start gap-1">
                        <span className={`badge ${entry.status === "VERIFIED" ? "text-bg-success" : entry.status === "UNVERIFIED" ? "text-bg-warning" : entry.status === "ARCHIVED" ? "text-bg-danger" : "text-bg-secondary"}`}>{statusLabels[entry.status]}</span>
                        {entry.status === "ARCHIVED" && entry.removalReason && <span className="small text-secondary">Reason: {entry.removalReason.replaceAll("_", " ").toLowerCase()}</span>}
                        {entry.restoredRequiresOtp && <span className="small text-warning-emphasis">Email OTP required after restoration</span>}
                        {isStudentRoster && entry.status === "NO_ACCOUNT" && entry.studentNumber && entry.email && (
                          <CreatePortalAccountAction
                            key={entry.key}
                            schoolId={school.id}
                            studentNumber={entry.studentNumber}
                            updatedAt={entry.directoryUpdatedAt ?? entry.updatedAt}
                            fullName={entry.fullName}
                            email={entry.email}
                            mode="create"
                            onChanged={() => setRevision(value => value + 1)}
                          />
                        )}
                        {isStudentRoster && entry.pendingActivation && entry.studentNumber && entry.email && (
                          <CreatePortalAccountAction
                            key={entry.key}
                            schoolId={school.id}
                            studentNumber={entry.studentNumber}
                            updatedAt={entry.directoryUpdatedAt ?? entry.updatedAt}
                            fullName={entry.fullName}
                            email={entry.email}
                            mode="resend"
                            onChanged={() => setRevision(value => value + 1)}
                          />
                        )}
                      </div>
                    </td>
                    <td>{entry.protected ? <span className="small text-secondary text-nowrap">Tenant manager</span> : <div className="d-flex flex-wrap gap-1">
                      {entry.status !== "ARCHIVED" && (entry.updatedAt || entry.status === "CLASS_ONLY") && <button type="button" className="btn btn-sm btn-outline-primary"
                        aria-label={entry.status === "CLASS_ONLY" ? `Register ${entry.fullName}` : `Edit ${entry.fullName}`} aria-expanded={editing?.key === entry.key}
                        disabled={saving} onClick={() => beginEdit(entry)}>{entry.status === "CLASS_ONLY" ? "Register" : "Edit"}</button>}
                      {isStudentRoster && entry.status === "UNVERIFIED" && !entry.pendingActivation && !entry.restoredRequiresOtp && <button type="button" className="btn btn-sm btn-outline-success"
                        aria-label={`Verify ${entry.fullName} manually`} aria-expanded={verifying?.key === entry.key}
                        disabled={saving} onClick={() => beginManualVerification(entry)}>Verify manually</button>}
                      {isStudentRoster && entry.studentNumber && <StudentSchoolRemovalAction endpoint={`/api/tenant-management/schools/${encodeURIComponent(school.id)}/student-removals`} entry={entry} onChanged={() => setRevision(value => value + 1)} />}
                    </div>}</td>
                  </tr>
                  {editing?.key === entry.key && <tr><td colSpan={isStudentRoster ? 8 : 4}>
                    <form onSubmit={save} className="p-2 p-md-3">
                      <fieldset disabled={saving}>
                        <legend className="h6 fw-bold mb-3">{entry.status === "CLASS_ONLY" ? "Register student in Student Directory" : `Edit ${entry.fullName}`}</legend>
                        <div className={isStudentRoster ? "roster-edit-grid" : "row g-3"}>
                          {isStudentRoster && <>
                            <div className="roster-edit-field roster-edit-field--name-part">
                              <label className="form-label" htmlFor="roster-edit-first-name">First Name</label>
                              <input id="roster-edit-first-name" className="form-control" value={editFirstName} maxLength={120} required onChange={event => setEditFirstName(event.target.value)} />
                            </div>
                            <div className="roster-edit-field roster-edit-field--name-part">
                              <label className="form-label" htmlFor="roster-edit-middle-name">Middle Name <span className="text-secondary">(Optional)</span></label>
                              <input id="roster-edit-middle-name" className="form-control" value={editMiddleName} maxLength={120} placeholder="Leave blank if none" onChange={event => setEditMiddleName(event.target.value)} />
                            </div>
                            <div className="roster-edit-field roster-edit-field--name-part">
                              <label className="form-label" htmlFor="roster-edit-last-name">Last Name</label>
                              <input id="roster-edit-last-name" className="form-control" value={editLastName} maxLength={120} required onChange={event => setEditLastName(event.target.value)} />
                            </div>
                            <div className={isStudentRoster ? "roster-edit-field roster-edit-field--single" : "col-12 col-md"}><label className="form-label" htmlFor="roster-edit-program">Course / program</label><input id="roster-edit-program" className="form-control" list="saga-program-options" value={editProgram} maxLength={120} required placeholder="e.g. BS Information Technology" onChange={event => setEditProgram(event.target.value)} /><datalist id="saga-program-options">{[...new Set(entries.map(item => item.courseProgram).filter(Boolean))].map(value => <option key={value} value={value!} />)}</datalist></div>
                            <div className={isStudentRoster ? "roster-edit-field roster-edit-field--single" : "col-12 col-md-3"}><label className="form-label" htmlFor="roster-edit-year">Year level</label><input id="roster-edit-year" className="form-control" list="saga-year-options" value={editYear} maxLength={40} required placeholder="e.g. 1st Year" onChange={event => setEditYear(event.target.value)} /><datalist id="saga-year-options">{[...new Set(entries.map(item => item.yearLevel).filter(Boolean))].map(value => <option key={value} value={value!} />)}</datalist></div><div className={isStudentRoster ? "roster-edit-field roster-edit-field--single" : "col-12 col-md-3"}><label className="form-label" htmlFor="roster-edit-section">Section</label><input id="roster-edit-section" className="form-control" list="saga-section-options" value={editSection} maxLength={40} placeholder="A" onChange={event => setEditSection(event.target.value)} /><datalist id="saga-section-options">{[...new Set(entries.map(item => item.section || "A"))].map(value => <option key={value} value={value} />)}</datalist></div>
                          </>}
                          <div className={isStudentRoster ? "roster-edit-field roster-edit-field--wide" : "col-12 col-md"}>
                            <label className="form-label" htmlFor="roster-edit-email">Email address</label>
                            <input id="roster-edit-email" className="form-control" type="email" value={editEmail} maxLength={200} required onChange={event => {
                              const value = event.target.value;
                              setEditEmail(value);
                              if (value.trim().toLowerCase() !== entry.email?.toLowerCase()) setVerified(false);
                            }} />
                          </div>
                          {entry.accountId && <div className={isStudentRoster ? "roster-edit-field roster-edit-field--single" : "col-12 col-md-3"}>
                            <label className="form-label" htmlFor="roster-edit-verification">Verification</label>
                            <select id="roster-edit-verification" className="form-select" value={verified ? "verified" : "unverified"} onChange={event => setVerified(event.target.value === "verified")}>
                              <option value="unverified">Unverified</option>
                              <option value="verified">Verified manually</option>
                            </select>
                          </div>}
                          <div className={isStudentRoster ? "roster-edit-field roster-edit-field--wide" : "col-12 col-md"}>
                            <label className="form-label" htmlFor="roster-edit-password">Your current password</label>
                            <input id="roster-edit-password" name="currentPassword" className="form-control" type="password" autoComplete="current-password" maxLength={100} required />
                          </div>
                        </div>
                        <p className="form-text">{entry.accountId
                          ? "Account changes sign the user out. Mark an address verified only after confirming it belongs to the account holder."
                          : entry.status === "CLASS_ONLY" ? "This registers the imported class-roster entry in the school's official Student Directory. It preserves existing class enrollments and grades but does not create a portal account; the student must still complete normal registration and email verification."
                            : "Directory information is used for student registration and Quick Check until the student creates a portal account."}</p>
                        
                        <div className="d-flex flex-wrap gap-2">
                          <button type="submit" className="btn btn-primary btn-sm">{saving ? "Saving…" : entry.status === "CLASS_ONLY" ? "Register student" : "Save changes"}</button>
                          <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setEditing(null)}>Cancel</button>
                        </div>
                      </fieldset>
                    </form>
                  </td></tr>}
                  {verifying?.key === entry.key && <tr><td colSpan={isStudentRoster ? 8 : 4}>
                    <form onSubmit={verifyManually} className="p-2 p-md-3">
                      <fieldset disabled={saving}>
                        <legend className="h6 fw-bold mb-2">Manually verify {verifying.fullName}</legend>
                        <p className="small text-secondary">Use this only after checking the student's identity and email address against official school records. This marks the existing portal account as verified; it does not create an account for a class-only or directory-only record.</p>
                        <div className="row g-3 align-items-end">
                          <div className="col-12 col-md-6">
                            <label className="form-label" htmlFor="roster-verify-password">Your current password</label>
                            <input id="roster-verify-password" className="form-control" type="password" autoComplete="current-password" maxLength={100} required value={verificationPassword} onChange={event => setVerificationPassword(event.target.value)} />
                          </div>
                          <div className="col-12">
                            <label className="form-check d-flex align-items-start gap-2">
                              <input className="form-check-input mt-1" type="checkbox" checked={verificationConfirmed} required onChange={event => setVerificationConfirmed(event.target.checked)} />
                              <span className="form-check-label small">I confirm that I checked the student's identity and that this email address belongs to the student based on official school records. I understand this bypasses the student's email OTP verification.</span>
                            </label>
                          </div>
                          <div className="col-12 d-flex flex-wrap gap-2">
                            <button type="submit" className="btn btn-success btn-sm" disabled={saving || !verificationConfirmed}>{saving ? "Verifying…" : "Confirm manual verification"}</button>
                            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => { setVerifying(null); setVerificationPassword(""); setVerificationConfirmed(false); }}>Cancel</button>
                          </div>
                        </div>
                      </fieldset>
                    </form>
                  </td></tr>}
                </Fragment>
              ))}</tbody>
            </table>
          </div>}
        <nav aria-label={`${heading} pages`} className="d-flex justify-content-end align-items-center gap-2 mt-3">
          <button type="button" className="btn btn-sm btn-outline-secondary" disabled={loading || saving || filters.page === 1} onClick={() => {
            setEditing(null);
            setFilters(value => ({ ...value, page: value.page - 1 }));
          }}>Previous</button>
          <span className="small">Page {filters.page}</span>
          <button type="button" className="btn btn-sm btn-outline-secondary" disabled={loading || saving || !!listError || !hasMore} onClick={() => {
            setEditing(null);
            setFilters(value => ({ ...value, page: value.page + 1 }));
          }}>Next</button>
        </nav>
      </section>
    </main>
  );
}
