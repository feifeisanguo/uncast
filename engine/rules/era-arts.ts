import type {TechniqueEffect} from '../../protocol/domain.ts';

// Only the original tactic text selects a family. A teachable skill is not a
// tactic, and the register cannot supply executable effects or multipliers.
export function eraArtEffect(name:string):TechniqueEffect {
  if(/鼓舞|回复|慰抚|支援|斗志|逆境|大义|王佐|太平要术|天衣无缝|降神舞/.test(name))return 'rally';
  if(/守备阵|守备命令|守备采配|固守|坚守|铁壁|防强化|防御|速防|方圆阵|不屈|不动|仁王立|足止|攻弱化|攻击弱化|消沉/.test(name))return 'guard';
  if(/弓|弩|齐射|连射|乱射|猛射/.test(name))return 'volley';
  return 'assault';
}

export function eraArt(name:string,aptitude:number,leadership:number,might:number) {
  const effect=eraArtEffect(name);
  const bonus=aptitude+leadership+might;
  const powerPermille=effect==='assault'?1200+bonus:effect==='volley'?1000+bonus:0;
  return {effect,powerPermille,distance:effect==='volley'?2 as const:1 as const};
}
