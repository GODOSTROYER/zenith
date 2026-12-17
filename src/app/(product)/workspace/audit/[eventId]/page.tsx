import type { Metadata } from "next";
import { AuditDetail } from "../audit-detail";
export const metadata: Metadata = { title: "Audit event" };
export default async function Page({params}:{params:Promise<{eventId:string}>}) { const {eventId}=await params;return <AuditDetail eventId={eventId}/>; }
