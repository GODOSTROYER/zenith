/** Only the finite envelope may reach a reviewer. Private provider locators never leave the server reader. */
import type {Sql} from '@/lib/controlplane/types';
import {resolveConfigurationParts,type ExecutionConfigScope} from './private';
export type {ExecutionConfigScope,ExecutionConfigCode} from './private';
export async function inspectExecutionConfiguration(tx:Sql,input:ExecutionConfigScope){const x=await resolveConfigurationParts(tx,input);return x.ok?{ok:true as const,...x.summary}:x;}
export async function readExecutionConfiguration(tx:Sql,input:ExecutionConfigScope){const x=await inspectExecutionConfiguration(tx,input);return x.ok?x:null;}
