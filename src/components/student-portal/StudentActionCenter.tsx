"use client";
import { useEffect, useMemo, useState } from "react";
type Activity={id:string;type:string;title:string;dueAt:string|null;quiz:{attempts:Array<{submittedAt:string|null}>}|null;lesson:{progress:{isCompleted:boolean}|null;isLocked:boolean}|null};
type Module={subject:{id:string;code:string;title:string};activities:Activity[]};
type SubmissionPage={submissions:Array<{activityId:string}>;nextCursor:string|null};
type Task={id:string;title:string;type:string;dueAt:string|null;classId:string;classCode:string;classTitle:string;state:"overdue"|"upcoming"|"continue"};
const dateLabel=(v:string|null)=>{if(!v)return "No due date";const d=new Date(v);return Number.isNaN(d.getTime())?"Date unavailable":new Intl.DateTimeFormat("en-PH",{dateStyle:"medium",timeZone:"Asia/Manila"}).format(d)};
export default function StudentActionCenter({academicYear,term}:{academicYear:string;term:string}){
 const [modules,setModules]=useState<Module[]>([]),[submittedIds,setSubmittedIds]=useState<Set<string>>(()=>new Set()),[loading,setLoading]=useState(true),[failure,setFailure]=useState(""),[now,setNow]=useState(0),[retryCount,setRetryCount]=useState(0),[showAll,setShowAll]=useState(false);
 useEffect(()=>{const controller=new AbortController();(async()=>{setLoading(true);setFailure("");setModules([]);setSubmittedIds(new Set());setShowAll(false);try{
  const activityParams=new URLSearchParams();if(academicYear)activityParams.set("academicYear",academicYear);if(term)activityParams.set("term",term);
  const submissionParams=new URLSearchParams({limit:"50",status:"ALL",academicYear,term});
  const [ar,sr]=await Promise.all([fetch("/api/student/lms/activities?"+activityParams,{cache:"no-store",signal:controller.signal}),fetch("/api/student/submission-monitoring?"+submissionParams,{cache:"no-store",signal:controller.signal})]);
  const [ad,first]=await Promise.all([ar.json().catch(()=>null),sr.json().catch(()=>null)]);
  if(!ar.ok||!Array.isArray(ad?.modules))throw new Error(ad?.error||"Could not load your learning activities.");
  if(!sr.ok||!Array.isArray(first?.submissions))throw new Error(first?.error||"Could not confirm your submitted activities.");
  const submitted=new Set<string>();const add=(page:SubmissionPage)=>page.submissions.forEach(item=>{if(item.activityId)submitted.add(item.activityId)});add(first as SubmissionPage);
  let cursor:string|null=first.nextCursor??null;const seen=new Set<string>();
  while(cursor){if(seen.has(cursor))throw new Error("Submission history returned a repeated page cursor. Please retry.");seen.add(cursor);
   const params=new URLSearchParams({limit:"50",status:"ALL",academicYear,term,cursor});const response=await fetch("/api/student/submission-monitoring?"+params,{cache:"no-store",signal:controller.signal});const page=await response.json().catch(()=>null);
   if(!response.ok||!Array.isArray(page?.submissions))throw new Error(page?.error||"Could not load the rest of your submission history.");add(page as SubmissionPage);cursor=page.nextCursor??null;
  }
  if(controller.signal.aborted)return;setSubmittedIds(submitted);setModules(ad.modules as Module[]);setNow(Date.now());
 }catch(error){if(!controller.signal.aborted)setFailure(error instanceof Error?error.message:"Could not load your learning tasks.")}finally{if(!controller.signal.aborted)setLoading(false)}})();return()=>controller.abort()},[academicYear,term,retryCount]);
 const tasks=useMemo(()=>{const out:Task[]=[];for(const m of modules)for(const x of m.activities??[]){if(submittedIds.has(x.id))continue;if(x.type==="QUIZ"&&(x.quiz?.attempts??[]).some(a=>!!a.submittedAt))continue;if(x.type==="LESSON"&&(x.lesson?.progress?.isCompleted||x.lesson?.isLocked))continue;if(!x.dueAt&&x.type!=="LESSON")continue;const due=x.dueAt?Date.parse(x.dueAt):NaN,state=Number.isFinite(due)&&due<now?"overdue":x.type==="LESSON"?"continue":"upcoming";out.push({id:x.id,title:x.title,type:x.type,dueAt:x.dueAt,classId:m.subject.id,classCode:m.subject.code,classTitle:m.subject.title,state})}const order={overdue:0,upcoming:1,continue:2};const due=(v:string|null)=>{const n=v?Date.parse(v):NaN;return Number.isFinite(n)?n:Number.MAX_SAFE_INTEGER};return out.sort((a,b)=>order[a.state]-order[b.state]||due(a.dueAt)-due(b.dueAt))},[modules,now,submittedIds]);
 const visibleTasks=showAll?tasks:tasks.slice(0,8);
 return <section className="student-action-center surface mb-3" aria-labelledby="student-action-center-heading">
  <div className="student-action-center-heading"><div><span className="eyebrow">PLAN YOUR NEXT STEP</span><h2 id="student-action-center-heading">Your learning tasks</h2><p className="small text-secondary mb-0">Published quizzes, assignments, and lessons from your enrolled classes.</p></div><a className="btn btn-sm btn-outline-primary" href="#student-lms-section">Open Learning Management</a></div>
  {loading?<p className="small text-secondary mb-0" role="status">Loading your learning tasks…</p>:failure?<div className="alert alert-warning py-2 mb-0" role="alert"><p className="mb-2">{failure} The task list is hidden until submission status can be verified.</p><button type="button" className="btn btn-sm btn-outline-primary" onClick={()=>setRetryCount(v=>v+1)}>Retry</button></div>:tasks.length?<><div className="student-action-task-list">{visibleTasks.map(t=><article className="student-action-task" key={t.id}>
   <span className={`student-action-task-state state-${t.state}`}>{t.state==="overdue"?"Overdue":t.state==="continue"?"Continue":"Upcoming"}</span><div className="student-action-task-copy"><strong>{t.title}</strong><small>{t.classCode} · {t.classTitle} · {t.type.toLowerCase().replace("_"," ")}</small></div><span className="student-action-task-date">{t.state==="continue"?"Not completed":dateLabel(t.dueAt)}</span><a className="btn btn-sm btn-outline-secondary" href={"/student/classes/"+encodeURIComponent(t.classId)+"/activities"}>Open</a>
  </article>)}</div>{tasks.length>8&&<button type="button" className="btn btn-link btn-sm px-0 mt-2" onClick={()=>setShowAll(v=>!v)}>{showAll?"Show fewer tasks":"Show all "+tasks.length+" tasks"}</button>}</>:<div className="student-action-empty"><strong>You’re clear for now.</strong><span>No outstanding published learning tasks were found for this academic period.</span></div>}
 </section>;
}
