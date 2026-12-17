/** A local inventory only: never return, log, persist or transmit file values. */
export interface EnvFilePreview { keys:string[]; unrecognised:number; duplicates:number; }
export function previewEnvKeys(text:string):EnvFilePreview {
 const keys=new Set<string>();let unrecognised=0,duplicates=0;
 for(const line of text.split(/\r?\n/)){const s=line.trim();if(!s||s.startsWith("#"))continue;
  const match=/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(s);
  if(!match){unrecognised++;continue}const key=match[1]!;if(keys.has(key))duplicates++;keys.add(key);
 }
 return {keys:[...keys],unrecognised,duplicates};
}
