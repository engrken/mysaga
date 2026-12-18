"use client";
import { useState } from "react";
import type { StudentGradeSummary } from "./types";
type Item={id:string;title:string;points:number|null;remark:string|null;maxScore:number;dueDate:string|null;lateAsAbsent:boolean};
type Category={id:string;name:string;weight:number;effectiveWeight:number|null;assessments:Item[]};
type Detail={categories:Category[]};
const labels:Record<string,string>={PRESENT:"Present",ABSENT:"Absent",LATE:"Late",EXCUSED:"Excused"};
const dateLabel=(v:string|null)=>{if(!v)return "Date not recorded";const d=new Date(v);return Number.isNaN(d.getTime())?"Date not recorded":new Intl.DateTimeFormat("en-PH",{dateStyle:"medium",timeZone:"Asia/Manila"}).format(d)};
export default function StudentAcademicDetails({grades}:{grades:StudentGradeSummary[]}){
 const [details,setDetails]=useState<Record<string,Detail>>({}),[loading,setLoading]=useState<Record<string,boolean>>({}),[errors,setErrors]=useState<Record<string,string>>({});
 async function load(id:string){if(details[id]||loading[id])return;setErrors(v=>{const next={...v};delete next[id];return next});setLoading(v=>({...v,[id]:true}));try{const r=await fetch("/api/student/grades?enrollmentId="+encodeURIComponent(id),{cache:"no-store"});const d=await r.json().catch(()=>null);if(!r.ok||!d?.grade)throw new Error(d?.error||"Could not load course details.");setDetails(v=>({...v,[id]:d.grade}));setErrors(v=>{const next={...v};delete next[id];return next})}catch(e){setErrors(v=>({...v,[id]:e instanceof Error?e.message:"Could not load course details."}))}finally{setLoading(v=>({...v,[id]:false}))}}
 return <section className="student-academic-details surface mb-3" aria-labelledby="student-academic-details-heading">
 <div className="student-action-center-heading"><div><span className="eyebrow">UNDERSTAND YOUR RESULTS</span><h2 id="student-academic-details-heading">Grades &amp; attendance details</h2><p className="small text-secondary mb-0">Open a course for its recorded scores, configured category weights, and attendance marks.</p></div></div>
 {!grades.length?<p className="small text-secondary mb-0">Course records will appear here when shared with your student account.</p>:<div className="student-academic-course-list">{grades.map(g=>{const d=details[g.id],attendance=d?.categories.flatMap(c=>c.assessments.filter(i=>i.remark&&labels[i.remark]).map(i=>({...i,category:c.name})))??[];return <details className="student-academic-course" key={g.id} onToggle={e=>{if(e.currentTarget.open)void load(g.id)}}>
 <summary><span><strong>{g.code} · {g.title}</strong><small>{g.status==="VERIFIED"?"Teacher-verified":g.status==="SUBMITTED"?"Submitted · provisional":"Draft · subject to change"}</small></span><b>{g.percent==null?"—":g.percent.toFixed(1)+"%"}</b></summary>
 {loading[g.id]?<p className="small text-secondary" role="status">Loading course details…</p>:errors[g.id]?<p className="small text-danger">{errors[g.id]} <button className="btn btn-link btn-sm" onClick={()=>void load(g.id)}>Retry</button></p>:d?<div className="student-academic-detail-body"><h3>Assessment breakdown</h3>
 {d.categories.map(c=><section className="student-academic-category" key={c.id}><div><strong>{c.name}</strong><small>Configured allocation: {c.weight.toFixed(2)} points · Effective course weight: {c.effectiveWeight==null?"Not available":c.effectiveWeight.toFixed(2)+"%"}</small></div>
 {c.assessments.map(i=><div className="student-academic-item" key={i.id}><span>{i.title}<small>{dateLabel(i.dueDate)}</small></span><b>{i.lateAsAbsent?"Late counted as absent":i.points!=null?i.points+" / "+i.maxScore:i.remark?(labels[i.remark]??i.remark.replaceAll("_"," ")):"Not recorded"}</b></div>)}</section>)}
 <h3>Attendance history</h3>{attendance.length?<div>{attendance.sort((a,b)=>Date.parse(b.dueDate??"")-Date.parse(a.dueDate??"")).map(i=><div className="student-academic-item" key={i.id}><span>{dateLabel(i.dueDate)}<small>{i.category}</small></span><b>{labels[i.remark??""]}</b></div>)}</div>:<p className="small text-secondary">No attendance marks are available in this course record yet.</p>}</div>:null}
 </details>})}</div>}
 </section>;
}
