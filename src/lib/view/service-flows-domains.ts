/** A hostname only; align with the managed gateway. The API remains authoritative. */
export function validDomainName(raw:string):boolean {
 const host=raw.trim().toLowerCase();const labels=host.split(".");
 return host.length<=253 && labels.length>=2 && labels.every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) && !/^\d+(\.\d+){3}$/.test(host);
}

/** An empty query selects no domain, including while all responses are absent. */
export function scopedDomain<T extends {id:string}>(id:string|undefined,...candidates:(T|null|undefined)[]):T|undefined {
 if (!id) return undefined;
 return candidates.find((candidate): candidate is T => !!candidate && candidate.id===id);
}
