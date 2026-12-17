"use server";
import { plannerMode, plannerModel } from "@/lib/navigator/config";

/** Public labels only, never engine settings or credentials. Same source as the existing Navigator page. */
export async function readPlannerDisplay(){const mode=plannerMode(); return {mode,model:mode==="llm"?plannerModel():undefined};}
