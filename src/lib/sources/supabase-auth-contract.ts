/** One basic Auth contract. Both AWS ownership modes measure the same exact protocol.
 * This is a list of complete HTTP requests, not path prefixes or a general Supabase grant.
 * Keep its representation stable: already-strict Managed enrollments hash this object. */
const allowed=Object.freeze([
 'GET /auth/v1/user',
 'POST /auth/v1/logout',
 'POST /auth/v1/token?grant_type=password',
 'POST /auth/v1/token?grant_type=refresh_token',
] as const);
export const supabaseAuthContract=Object.freeze({format:'zenith.supabase-auth-origin.v1',allowed,exactMethodPathQuery:true,terminateAndRevalidateTLS:true,allowRedirects:false,allowAlternateAuthority:false,allowMethodOverride:false,rejectNonCanonicalUri:true,allowUpgrade:false,allowConnect:false,allowOtherAuthRoutes:false} as const);
export function permitsBasicSupabaseAuthRoute(method:unknown,rawTarget:unknown):boolean {
 return (method==='GET'||method==='POST')&&typeof rawTarget==='string'&&allowed.some(v=>v===method+' '+rawTarget);
}
/** A static hint cannot prove which method will be sent. The relay is the enforcement point. */
export const isBasicSupabaseAuthPath=(raw:string)=>allowed.some(v=>v.slice(v.indexOf(' ')+1)===raw);
