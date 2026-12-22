"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {ApiError} from "@/lib/client/api";
import {GUIDE_KEYS,defaultGuideState,joinedGuideProgress,type GuideState,type GuideTourKey,type TourProgress} from "@/lib/guide/progress";
import { GuideOutbox,mergeGuideProgress,optionalStorage,patchGuideState,readAccountGuide,readGuideState,tourStorageKey,
  validSyncScope,writeAccountGuide,writeGuideState,type GuideSyncScope } from "./guide-storage";

type View={ready:boolean;state:GuideState;deviceOnly:boolean};
const initial=():View=>({ready:false,state:defaultGuideState(),deviceOnly:true});
const failedScope=(e:unknown)=>e instanceof ApiError&&[401,403,404,409].includes(e.status);
async function bounded<T>(parent:AbortSignal,ms:number,op:(signal:AbortSignal)=>Promise<T>):Promise<T>{
  const c=new AbortController(),signal=AbortSignal.any([parent,c.signal]);
  const timer=setTimeout(()=>c.abort(),ms);
  let rejectAbort!:()=>void;
  const stopped=new Promise<never>((_,reject)=>{rejectAbort=()=>reject(Error("Guide read or write stopped."));signal.addEventListener("abort",rejectAbort,{once:true});if(signal.aborted)rejectAbort();});
  try{return await Promise.race([op(signal),stopped]);}finally{clearTimeout(timer);signal.removeEventListener("abort",rejectAbort);}
}

/** One scoped controller, no global account queues. Cancellation invalidates every pending read and acknowledgement. */
export class GuideSyncSession {
  private readonly controller=new AbortController();
  private readonly key:string;
  private readonly outbox:GuideOutbox;
  private progress:GuideState=defaultGuideState();
  private ready=false;
  private accountKnown=false;
  private failed=false;
  private held=false;
  private running=false;
  private again=false;
  private reread=true;
  private retries=0;
  private timer:ReturnType<typeof setTimeout>|undefined;
  constructor(readonly scope:GuideSyncScope,private emit:(v:View)=>void,private storage:Storage|null=optionalStorage()){
    this.key=tourStorageKey(scope.workspaceId,scope.userId);
    this.outbox=new GuideOutbox(this.key,storage);
  }
  private render(){if(!this.controller.signal.aborted)this.emit({ready:this.ready,state:this.ready?this.progress:defaultGuideState(),
    deviceOnly:!this.scope.userId||!this.accountKnown||this.failed||this.outbox.hasPending()});}
  private merge(value:Partial<GuideState>){
    const local=mergeGuideProgress(this.progress,readGuideState(this.key,this.storage));
    this.progress=this.outbox.overlay(mergeGuideProgress(local,value));writeGuideState(this.key,this.progress,this.storage);
  }
  start(){
    this.held=!!this.scope.userId&&this.outbox.readHeld();
    this.progress=this.outbox.overlay(readGuideState(this.key,this.storage));this.ready=!this.scope.userId;this.render();
    if(this.scope.userId)void this.pump();
  }
  stop(){this.controller.abort();clearTimeout(this.timer);}
  reconnect(){
    if(!this.scope.userId||this.controller.signal.aborted)return;
    this.reread=true;this.retries=0;clearTimeout(this.timer);void this.pump();
  }
  update(t:GuideTourKey,patch:Partial<TourProgress>){
    if(!this.ready||this.controller.signal.aborted||this.held||this.outbox.readHeld()||!GUIDE_KEYS.includes(t))return;
    this.progress=this.outbox.overlay(mergeGuideProgress(this.progress,readGuideState(this.key,this.storage)));
    const proposed=patchGuideState(this.progress,t,patch)[t],next=joinedGuideProgress(this.progress[t],proposed);
    this.progress={...this.progress,[t]:next};
    if(this.scope.userId)this.outbox.put(t,next);
    writeGuideState(this.key,this.progress,this.storage);this.render();
    if(this.scope.userId){this.retries=0;clearTimeout(this.timer);void this.pump();}
  }
  private async pump(){
    if(this.running){this.again=true;return;}
    const signal=this.controller.signal;if(signal.aborted||!this.scope.userId)return;
    this.running=true;
    try{
      do{
        this.again=false;
        if(this.reread||!this.accountKnown){
          this.reread=false;
          const received=await bounded(signal,1800,s=>readAccountGuide(this.scope,s));signal.throwIfAborted();
          this.held=false;this.outbox.setHeld(false);this.merge(received);this.accountKnown=true;
        }
        for(const t of GUIDE_KEYS){
          const intent=this.outbox.current(t);if(!intent)continue;
          const account=await bounded(signal,5500,s=>writeAccountGuide(this.scope,t,intent,s));signal.throwIfAborted();
          this.outbox.ack(t,intent);this.merge(account);
        }
        this.failed=false;this.ready=true;this.render();
      }while(this.again&&!signal.aborted);
    }catch(e){
      if(signal.aborted)return;
      if(failedScope(e)){this.held=true;this.outbox.setHeld(true);}
      const lost=this.held||this.outbox.readHeld();this.ready=!lost;this.failed=true;this.accountKnown=false;this.reread=true;
      if(lost)this.progress=defaultGuideState(); // Discard old protected in-memory view, not the exact subject's persisted pending receipt.
      this.render();
      // Never retry a refusal automatically. A transient failure gets one delayed retry within this active scope;
      // a later online event or an explicit subsequent user choice can start another bounded attempt.
      if(!lost&&this.outbox.hasPending()&&this.retries<1){
        this.retries++;clearTimeout(this.timer);this.timer=setTimeout(()=>{void this.pump();},2500);
      }
    }finally{this.running=false;}
  }
}
export function useGuideProgressSync(scope:GuideSyncScope|null){
  const ws=scope?.workspaceId,user=scope?.userId,role=scope?.role;
  const key=validSyncScope(scope)?JSON.stringify([ws,user,role]):"";
  // A→B→A is a new read generation even when both A identities serialize identically.
  const token=useMemo(()=>({key}),[key]);
  const [view,setView]=useState<{token:object|null;view:View}>(()=>({token:null,view:initial()}));
  const active=useRef<{token:object;session:GuideSyncSession}|null>(null);
  useEffect(()=>{
    if(!key||!ws||!role||user===undefined)return;
    const session=new GuideSyncSession({workspaceId:ws,userId:user,role},v=>setView({token,view:v}));
    active.current={token,session};session.start();
    const online=()=>session.reconnect();window.addEventListener("online",online);
    return ()=>{active.current=null;session.stop();window.removeEventListener("online",online);};
  },[key,token,ws,user,role]);
  const update=useCallback((t:GuideTourKey,patch:Partial<TourProgress>)=>{if(key&&active.current?.token===token)active.current.session.update(t,patch);},[key,token]);
  return {...(key&&view.token===token?view.view:initial()),update};
}
