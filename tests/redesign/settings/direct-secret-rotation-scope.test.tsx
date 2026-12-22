/** @vitest-environment jsdom */
import {beforeEach,describe,expect,it,vi} from 'vitest';
import {SecretsSection} from '@/app/(product)/p/[slug]/settings/secrets';
import type {AnyManifest} from '@/lib/domain/types';
import {button,click,mount,type} from '../../screens/platform/render';

const read=vi.hoisted(()=>vi.fn());
vi.mock('@/lib/client/secrets',async original=>({...await original<typeof import('@/lib/client/secrets')>(),useSecrets:read}));
vi.mock('@/app/(product)/p/[slug]/settings/access',()=>({useGate:()=>()=>undefined}));
// Exercise the real Settings route's input and confirmation props; never plan a real secret mutation.
vi.mock('@/components/screens/shared',async original=>({...await original<typeof import('@/components/screens/shared')>(),
  ActionConfirm:({description}:{description:string})=><section role="dialog">{description}</section>}));
beforeEach(()=>{read.mockReset();});
describe('the direct workspace-secret Rotate flow',()=>{
  it.each([
    ['vault:OLD_KEY','shared workspace reference'],
    ['vault:project/service/NEW_KEY','project-scoped reference'],
    ['vault:odd/shape','not isolated to the selected environment'],
  ])('states the scope of %s before entry and at confirmation, without claiming the current environment is isolated', (ref,scope)=>{
    read.mockReturnValue({store:{workspaceId:'workspace',configured:true,secrets:[{ref,version:1,exists:true,createdAt:'2026-12-01T00:00:00.000Z',createdBy:'Fixture'}]},refresh:vi.fn()});
    const h=mount(<SecretsSection workspaceId="workspace" workspaceName="Example" projectId="project" slug="example" manifest={{services:[]} as unknown as AnyManifest} role="admin"/>);
    click(button(h,'Rotate'));const field=h.querySelector<HTMLInputElement>('input[type=password]')!;
    const hint=document.getElementById(field.getAttribute('aria-describedby')!)?.textContent;
    expect(hint).toContain(scope);expect(hint).toMatch(/every service that uses/);expect(hint).toContain('cannot be recovered');
    if(ref==='vault:OLD_KEY')expect(hint).not.toContain('project');
    expect(h.textContent).toContain('separately qualified secret delivery');
    expect(h.textContent).not.toContain('pick a new value up');
    type(field,'temporary-test-only');click(button(h,'Preview and rotate'));
    const dialog=h.querySelector('[role=dialog]')!;expect(dialog.textContent).toContain(scope);
    expect(dialog.textContent).not.toMatch(/temporary-test-only|vault:/);
  });
});
