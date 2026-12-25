"use client";
import { useId, useState, type FormEvent } from "react";
type Entry = { accountId: string | null; studentNumber: string | null; fullName: string; email: string | null; updatedAt: string | null; directoryUpdatedAt?: string | null; status: "VERIFIED" | "UNVERIFIED" | "NO_ACCOUNT" | "CLASS_ONLY" | "ARCHIVED" };
const reasons = [["WRONG_SCHOOL","Wrong school selected"],["NOT_ENROLLED","Not officially enrolled"],["DUPLICATE","Duplicate student record"],["INCORRECT_INFO","Incorrect student information"],["OTHER","Other reason"]] as const;
export default function StudentSchoolRemovalAction({endpoint,entry,onChanged}:{endpoint:string;entry:Entry;onChanged:()=>void}) {
  const archived=entry.status==="ARCHIVED"; const prefix=useId().replaceAll(":","");
  const [open,setOpen]=useState(false),[reason,setReason]=useState<(typeof reasons)[number][0]>("WRONG_SCHOOL"),[notes,setNotes]=useState(""),[password,setPassword]=useState(""),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(""),[success,setSuccess]=useState("");
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault(); if(!entry.studentNumber||busy||!confirmed||!password)return;
    if(!archived&&reason==="OTHER"&&notes.trim().length<4){setError("Add a brief explanation when selecting Other reason.");return;}
    setBusy(true);setError("");setSuccess("");
    try {
      const payload=archived
        ? {studentNumber:entry.studentNumber,updatedAt:entry.updatedAt,currentPassword:password,confirmed:true}
        : {studentNumber:entry.studentNumber,fullName:entry.fullName,email:entry.email,accountId:entry.accountId,updatedAt:entry.updatedAt,directoryUpdatedAt:entry.directoryUpdatedAt??null,reason,notes:notes.trim(),currentPassword:password,confirmed:true};
      const response=await fetch(endpoint,{method:archived?"PATCH":"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
      const result=await response.json(); if(!response.ok)throw new Error(result.error||(archived?"Could not restore this student.":"Could not remove this student."));
      setSuccess(archived?"Student restored. The student must verify their email with an OTP before signing in.":"Student moved to Archived. Existing class and grade records were preserved. Any existing Google Drive permissions were left unchanged.");
      setPassword("");setConfirmed(false);setOpen(false);onChanged();
    } catch(reason){setError(reason instanceof Error?reason.message:"The student record could not be updated.");}
    finally{setBusy(false);}
  }
  return <div className="roster-action-control roster-remove-control">
    <button type="button" className={archived?"btn btn-sm btn-outline-success roster-action-btn":"btn btn-sm btn-outline-danger roster-action-btn"} aria-label={archived?"Restore student: "+entry.fullName:"Remove from School: "+entry.fullName} title={archived?"Restore student to school":"Remove student from school"} aria-expanded={open} disabled={busy} onClick={()=>{setOpen(v=>!v);setError("");setSuccess("");}}>{archived?"Restore":"Remove"}</button>
    {success&&<span className="small text-success">{success}</span>}{error&&!open&&<span className="small text-danger">{error}</span>}
    {open&&<form onSubmit={submit} className="border rounded p-3 mt-1 roster-action-form roster-removal-form">
      <h3 className="h6 fw-semibold">{archived?"Restore student to school":"Remove student from school"}</h3>
      <p className="small text-secondary mb-2">{archived?"Restoring returns the student to the active roster. A linked portal account will require fresh email OTP verification.":"This removes the student from the active school roster and disables their portal account. It does not permanently delete the account or academic history. Any existing Google Drive file permissions are left unchanged; the original file owner must change those permissions separately."}</p>
      {!archived&&<>
        <label className="form-label small" htmlFor={prefix+"-reason"}>Reason for removal</label>
        <select id={prefix+"-reason"} className="form-select form-select-sm mb-2" value={reason} onChange={e=>setReason(e.target.value as (typeof reasons)[number][0])} disabled={busy}>{reasons.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select>
        <label className="form-label small" htmlFor={prefix+"-notes"}>Additional notes {reason==="OTHER"?"(required)":"(optional)"}</label>
        <textarea id={prefix+"-notes"} className="form-control form-control-sm mb-2" rows={2} maxLength={500} value={notes} onChange={e=>setNotes(e.target.value)} disabled={busy}/>
        <div className="alert alert-warning small py-2 mb-2">Existing class records, scores, submissions, and grade history will remain intact.</div>
      </>}
      <label className="form-label small" htmlFor={prefix+"-password"}>Your current administrator password</label>
      <input id={prefix+"-password"} type="password" className="form-control form-control-sm mb-2" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required disabled={busy}/>
      <div className="form-check mb-3"><input id={prefix+"-confirm"} type="checkbox" className="form-check-input" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} required disabled={busy}/>
        <label className="form-check-label small" htmlFor={prefix+"-confirm"}>{archived?"I confirm this student is authorized to return to the active school roster.":"I confirm the selected reason and checked this student record against school records."}</label>
      </div>
      {error&&<p className="small text-danger" role="alert">{error}</p>}
      <div className="d-flex flex-wrap gap-2"><button type="submit" className={archived?"btn btn-sm btn-success":"btn btn-sm btn-danger"} disabled={busy||!confirmed||!password}>{busy?"Saving…":archived?"Confirm restoration":"Confirm removal"}</button>
        <button type="button" className="btn btn-sm btn-outline-secondary" disabled={busy} onClick={()=>{setOpen(false);setPassword("");setConfirmed(false);setError("");}}>Cancel</button></div>
    </form>}
  </div>;
}
