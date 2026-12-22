/** Server-only: verified, published native previous operation and its active,
 * unchanged source + environment-specific grants. Never reads secret bytes. */
import type {Sql} from '@/lib/controlplane/types';
import {resolveConfigurationParts,type ExecutionConfigScope} from './private';
import type {RetainedOperation} from './historic-source';
export const resolveRetainedConfigurationParts=(tx:Sql,scope:ExecutionConfigScope,prior:RetainedOperation)=>resolveConfigurationParts(tx,scope,prior);
