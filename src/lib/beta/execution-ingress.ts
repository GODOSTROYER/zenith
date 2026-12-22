/** Platform-side feature gate only, never execution authority. Closed until an
 * operator separately commissions native admission. Do not read browser flags. */
export function executionIngress(e:Readonly<Record<string,string|undefined>>=process.env){
 if (e.ZENITH_BETA_PROFILE!=='aws-private'||e.ZENITH_WAITLIST_GATE_ENABLED!=='1'||e.ZENITH_DEMO_MODE==='1'||e.ZENITH_STORE!=='postgres'||e.ZENITH_PLATFORM_DB!=='postgres')return;
 const configured=e.ZENITH_BETA_EXECUTION_INTAKE;if(configured!=='review'&&configured!=='request')return;
 try {
  const u=new URL(e.ZENITH_PLATFORM_ORIGIN??'');
  const local=['localhost','127.0.0.1','[::1]'].includes(u.hostname);
  if(u.username||u.password||u.hash||u.search||u.pathname!=='/'||!(u.protocol==='https:'||(local&&e.NODE_ENV!=='production'&&u.protocol==='http:'))||local&&e.NODE_ENV==='production')return;
  return {stage:configured as 'review'|'request',origin:u.origin};
 }catch{return;}
}
