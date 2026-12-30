import {expect,test} from 'bun:test';
import {checkDependencies} from '../scripts/dependencies.ts';

test('runtime cycles via bare imports and re-exports fail; type-only back edges do not',()=>{
  const graph=new Map([
    ['engine/a.ts',"export {x} from './b.ts';"],
    ['engine/b.ts',"import './c.ts'; export const x=1;"],
    ['engine/c.ts',"import type {x} from './a.ts';"]
  ]);
  expect(checkDependencies(graph)).toBe(3);
  graph.set('engine/c.ts',"import './a.ts';");
  expect(()=>checkDependencies(graph)).toThrow('engine/a.ts -> engine/b.ts -> engine/c.ts -> engine/a.ts');
});

test('orchestration and protocol boundaries apply even without a cycle',()=>{
  const graph=new Map([['engine/core/front.ts','export const x=1;']]);
  graph.set('engine/rules/war.ts',"export {x} from '../core/front.ts';");
  expect(()=>checkDependencies(graph)).toThrow('Domain imports orchestration');
  graph.delete('engine/rules/war.ts');
  graph.set('protocol/domain.ts',"import '../engine/core/front.ts';");
  expect(()=>checkDependencies(graph)).toThrow('Reverse protocol dependency');
});
