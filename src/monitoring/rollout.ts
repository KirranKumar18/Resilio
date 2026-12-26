export type Design = 'v1'|'v2';
export interface Stage { percent:number; stable:number; candidate:number; errors:number; reason:string }

export async function rollout(share:number, visit:(design:Design)=>Promise<string>, report:(stage:Stage,first:boolean)=>void) {
  if (![10,20,30,40,50].includes(share)) throw new Error('Invalid initial traffic split.');
  async function batch(percent:number) {
    const stage:Stage={percent,stable:0,candidate:0,errors:0,reason:''};
    for (let i=0;i<10;i++) {
      const candidate=(i*7%10)<percent/10;
      const reason=await visit(candidate?'v2':'v1');
      stage[candidate?'candidate':'stable']++;
      if (reason) {stage.errors++; stage.reason=reason;}
      report({...stage},i===0);
      // Fail closed if the control is broken. Never promote on partial evidence.
      if (reason && !candidate) return 'abort';
      if (reason) return 'rollback';
    }
    return 'pass';
  }
  for (const percent of new Set([share,50,100])) {
    const outcome=await batch(percent);
    if (outcome==='abort') return 'aborted';
    if (outcome==='rollback') return await batch(0)==='pass'?'rollback':'aborted';
  }
  return 'promoted';
}
