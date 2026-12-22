/** @vitest-environment jsdom */
import {expect,it,vi} from 'vitest';
import {RailwayDirectoryView} from '@/app/samples/railway/railway-directory-view';
import {railwayDirectorySnapshot} from '@/lib/templates/railway-directory';
import entries from '@/lib/templates/railway-top100.json';
import method from '@/lib/templates/railway-top100-method.json';
import {button,click,mount,type} from '../../screens/platform/render';

it('puts explicit page turns at the first new results, never steals focus on a filter or at either boundary',()=>{
  const directory=railwayDirectorySnapshot(entries,method)!;
  const h=mount(<RailwayDirectoryView directory={directory}/>);
  const heading=h.querySelector<HTMLHeadingElement>('h2')!;
  const scroll=vi.fn();Object.defineProperty(heading,'scrollIntoView',{configurable:true,value:scroll});
  const backward=button(h,'Previous page');backward.focus();click(backward);
  expect(document.activeElement).toBe(backward);expect(scroll).not.toHaveBeenCalled();
  const external=button(h,'External candidates');external.focus();click(external);expect(document.activeElement).toBe(external);
  const forward=button(h,'Next page');forward.focus();click(forward);
  expect(document.activeElement).toBe(heading);expect(heading.tabIndex).toBe(-1);
  expect(heading.textContent).toContain('16–20 of 20 templates · Page 2 of 2');expect(scroll).toHaveBeenCalledWith({block:'start',behavior:'instant'});
  forward.focus();click(forward);expect(document.activeElement).toBe(forward);expect(scroll).toHaveBeenCalledTimes(1);
  backward.focus();click(backward);expect(document.activeElement).toBe(heading);expect(heading.textContent).toContain('Page 1 of 2');
  const input=h.querySelector<HTMLInputElement>('input[type=search]')!;input.focus();type(input,'PostgreSQL');
  expect(document.activeElement).toBe(input);expect(scroll).toHaveBeenCalledTimes(2);
});
