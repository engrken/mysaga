import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { requireSchoolAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { checkAuthThrottle, clearAuthThrottle } from "@/lib/rate-limit";
import { reconcileGoogleDrivePermissionEntitlements } from "@/lib/google-drive-permission-lifecycle";
type Context = { params: Promise<{ schoolId: string }> };
const reasonSchema=z.enum(["WRONG_SCHOOL","NOT_ENROLLED","DUPLICATE","INCORRECT_INFO","OTHER"]);
const removeSchema=z.object({studentNumber:z.string().trim().min(1).max(40),fullName:z.string().trim().min(2).max(200),email:z.string().trim().email().max(200).nullable().optional(),accountId:z.string().min(1).max(100).nullable().optional(),updatedAt:z.iso.datetime().nullable().optional(),directoryUpdatedAt:z.iso.datetime().nullable().optional(),reason:reasonSchema,notes:z.string().trim().max(500).optional().default(""),currentPassword:z.string().min(1).max(100),confirmed:z.literal(true)});
const restoreSchema=z.object({studentNumber:z.string().trim().min(1).max(40),updatedAt:z.iso.datetime(),currentPassword:z.string().min(1).max(100),confirmed:z.literal(true)});
async function verifyManagerPassword(request:Request,manager:{id:string;email:string},password:string){
 const throttle=await checkAuthThrottle(request,"tenant-student-removal:"+manager.id,5,undefined,"identity");
 if(!throttle.allowed)return {ok:false as const,status:429,error:"Too many password attempts. Try again in 15 minutes."};
 const credentials=await prisma.user.findUnique({where:{id:manager.id,email:manager.email,role:"TEACHER"},select:{passwordHash:true}});
 if(!credentials||!(await bcrypt.compare(password,credentials.passwordHash)))return {ok:false as const,status:401,error:"Your current password is incorrect."};
 await clearAuthThrottle(throttle.key);return {ok:true as const};
}
export async function POST(request:Request,{params}:Context){
 const {schoolId}=await params;const manager=await requireSchoolAdmin(schoolId);if(!manager)return NextResponse.json({error:"School administrator access is required."},{status:403});
 const parsed=removeSchema.safeParse(await request.json().catch(()=>null));if(!parsed.success)return NextResponse.json({error:"Check the student number, removal reason, confirmation, and current password."},{status:400});
 if(parsed.data.reason==="OTHER"&&parsed.data.notes.trim().length<4)return NextResponse.json({error:"Add a brief explanation when selecting Other reason."},{status:400});
 const password=await verifyManagerPassword(request,manager,parsed.data.currentPassword);if(!password.ok)return NextResponse.json({error:password.error},{status:password.status});
 const studentNumber=parsed.data.studentNumber.trim().toUpperCase(),now=new Date();
 try{
  const result=await prisma.$transaction(async tx=>{
   // Match public registration's serialization order on the directory row.
   // Check the existing archive state only after taking this shared lock so
   // concurrent archive requests cannot both pass a stale pre-lock read.
   const directories=await tx.$queryRaw<{fullName:string;email:string;updatedAt:Date}[]> `
    SELECT "fullName","email","updatedAt" FROM "StudentDirectory" WHERE "schoolId"=${schoolId} AND upper(btrim("studentNumber"))=${studentNumber} FOR UPDATE
   `;
   const directory=directories[0]??null;
   const existing=await tx.studentSchoolRemoval.findUnique({where:{schoolId_studentNumber:{schoolId,studentNumber}},select:{restoredAt:true}});
   if(existing&&!existing.restoredAt)throw new Error("ALREADY_REMOVED");
   // Re-read/lock a portal account that may have been created concurrently.
   const accounts=await tx.$queryRaw<{id:string;fullName:string;email:string;updatedAt:Date;disabledAt:Date|null}[]> `
    SELECT "id","fullName","email","updatedAt","disabledAt" FROM "User" WHERE "schoolId"=${schoolId} AND "role"='STUDENT' AND upper(btrim("studentNumber"))=${studentNumber} FOR UPDATE
   `;
   const account=accounts[0]??null;
   const classCount=await tx.enrollment.count({where:{studentNumber:{equals:studentNumber,mode:"insensitive"},subject:{schoolId}}});
   if(!account&&!directory&&!classCount)throw new Error("STUDENT_NOT_FOUND");
   if(Boolean(account)!==Boolean(parsed.data.accountId)||(account&&account.id!==parsed.data.accountId))throw new Error("ROSTER_CHANGED");
   if(Boolean(directory)!==Boolean(parsed.data.directoryUpdatedAt)||(directory&&directory.updatedAt.getTime()!==new Date(parsed.data.directoryUpdatedAt!).getTime()))throw new Error("ROSTER_CHANGED");
   if(account&&(!parsed.data.updatedAt||account.updatedAt.getTime()!==new Date(parsed.data.updatedAt).getTime()))throw new Error("ROSTER_CHANGED");
   if(account?.disabledAt)throw new Error("ACCOUNT_ALREADY_DISABLED");
   const fullName=account?.fullName||directory?.fullName||parsed.data.fullName,email=account?.email||directory?.email||parsed.data.email||null;
   const removal=await tx.studentSchoolRemoval.upsert({where:{schoolId_studentNumber:{schoolId,studentNumber}},create:{schoolId,studentNumber,fullName,email,reason:parsed.data.reason,notes:parsed.data.notes||null,removedAt:now,removedById:manager.id},update:{fullName,email,reason:parsed.data.reason,notes:parsed.data.notes||null,removedAt:now,removedById:manager.id,restoredAt:null,restoredById:null},select:{id:true}});
   if(account){
    const disabled=await tx.user.updateMany({where:{id:account.id,schoolId,role:"STUDENT",disabledAt:null,updatedAt:account.updatedAt},data:{disabledAt:now,emailVerifiedAt:null,emailIdentityChangedAt:now,passwordChangedAt:now}});
    if(disabled.count!==1)throw new Error("ROSTER_CHANGED");
    await tx.passwordResetToken.deleteMany({where:{userId:account.id}});await tx.emailChangeToken.deleteMany({where:{userId:account.id}});await tx.securityOtp.deleteMany({where:{userId:account.id}});
   }
   await tx.auditEvent.create({data:{actorId:manager.id,action:"manually removed student from active school roster: "+parsed.data.reason,entity:"student-school-removal",entityId:removal.id}});
   return {archived:true,hadPortalAccount:Boolean(account)};
  });
  let driveAccessCleanupPending = false;
  if (result.hadPortalAccount && parsed.data.accountId) {
   try {
    const cleanup = await reconcileGoogleDrivePermissionEntitlements({schoolId,recipientUserId:parsed.data.accountId,purpose:"CLASS_MATERIAL"});
    driveAccessCleanupPending = cleanup.pending > 0;
   } catch (cause) {
    console.error("Archived student Drive permission cleanup deferred:", cause);
    driveAccessCleanupPending = true;
   }
  }
  return NextResponse.json({ok:true,...result,driveAccessCleanupPending},{headers:{"Cache-Control":"no-store"}});
 }catch(error){
  if(error instanceof Error&&error.message==="ALREADY_REMOVED")return NextResponse.json({error:"This student is already archived. Refresh the roster."},{status:409});
  if(error instanceof Error&&error.message==="STUDENT_NOT_FOUND")return NextResponse.json({error:"No matching student account, directory record, or class roster entry was found in this school."},{status:404});
  if(error instanceof Error&&error.message==="ROSTER_CHANGED")return NextResponse.json({error:"The student record changed while you were reviewing it. Refresh the roster and try again."},{status:409});
  if(error instanceof Error&&error.message==="ACCOUNT_ALREADY_DISABLED")return NextResponse.json({error:"This portal account is already disabled. Contact the portal administrator before changing this record."},{status:409});
  throw error;
 }
}
export async function PATCH(request:Request,{params}:Context){
 const {schoolId}=await params;const manager=await requireSchoolAdmin(schoolId);if(!manager)return NextResponse.json({error:"School administrator access is required."},{status:403});
 const parsed=restoreSchema.safeParse(await request.json().catch(()=>null));if(!parsed.success)return NextResponse.json({error:"Confirm the archived student record and enter your current password."},{status:400});
 const password=await verifyManagerPassword(request,manager,parsed.data.currentPassword);if(!password.ok)return NextResponse.json({error:password.error},{status:password.status});
 const studentNumber=parsed.data.studentNumber.trim().toUpperCase(),now=new Date();
 try{
  const result=await prisma.$transaction(async tx=>{
   const rows=await tx.$queryRaw<{id:string;removedAt:Date;restoredAt:Date|null}[]> `
    SELECT "id","removedAt","restoredAt" FROM "StudentSchoolRemoval" WHERE "schoolId"=${schoolId} AND "studentNumber"=${studentNumber} FOR UPDATE
   `;
   const removal=rows[0];if(!removal||removal.restoredAt||removal.removedAt.getTime()!==new Date(parsed.data.updatedAt).getTime())throw new Error("REMOVAL_CHANGED");
   const accounts=await tx.$queryRaw<{id:string}[]> `
    SELECT "id" FROM "User" WHERE "schoolId"=${schoolId} AND "role"='STUDENT' AND upper(btrim("studentNumber"))=${studentNumber} FOR UPDATE
   `;
   const account=accounts[0]??null;
   const restored=await tx.studentSchoolRemoval.updateMany({where:{id:removal.id,schoolId,restoredAt:null,removedAt:removal.removedAt},data:{restoredAt:now,restoredById:manager.id}});
   if(restored.count!==1)throw new Error("REMOVAL_CHANGED");
   if(account){
    await tx.user.updateMany({where:{id:account.id,schoolId,role:"STUDENT"},data:{disabledAt:null,emailVerifiedAt:null,emailIdentityChangedAt:now,passwordChangedAt:now}});
    await tx.passwordResetToken.deleteMany({where:{userId:account.id}});await tx.emailChangeToken.deleteMany({where:{userId:account.id}});await tx.securityOtp.deleteMany({where:{userId:account.id}});
   }
   await tx.auditEvent.create({data:{actorId:manager.id,action:"restored student to active school roster; email OTP required",entity:"student-school-removal",entityId:removal.id}});
   return {restored:true,emailOtpRequired:Boolean(account)};
  });
  return NextResponse.json({ok:true,...result},{headers:{"Cache-Control":"no-store"}});
 }catch(error){if(error instanceof Error&&error.message==="REMOVAL_CHANGED")return NextResponse.json({error:"This archive record changed or was already restored. Refresh the roster."},{status:409});throw error;}
}
