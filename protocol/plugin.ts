// Protocol v1. Metadata never grants authority. No runtime imports in this contract.
export type Digest = (canonicalText: string) => string;
export type Tier = 'L0' | 'L1' | 'L2' | 'L3';
export type Hook = 'M4.production' | 'W2.ration' | 'W0.tactics' | 'W4.initiative' | 'W4.battle' | 'W5.attrition' | 'W5.care' | 'C3.governance'
  | 'M4.policy' | 'C5.paths' | 'M0.regimes' | 'W0.siege';
export type Op = 'production' | 'ration' | 'bindTactics' | 'scoreInitiative' | 'battle' | 'attrition' | 'care' | 'governance'
  | 'adjustPolicy' | 'weightPaths' | 'filterRegimes' | 'filterSiege';
export interface PluginManifest {
  id: string; version: string; protocolVersion: 1;
  /** Non-blank single-line text, at most 1000 Unicode code points; describes what the plugin adds, never grants trust. */
  description: string;
  metadata?: {name?:string; author?:string; tags?:string[]};
  modules: {boundary?:{entry:'clock.json'}; content?:{entry:string}; rules?:{entry:string;runtime:'declarative'}; rolls?:{entry:string}; counters?:{entry:string}; ai?:{entry:string;runtime:'declarative'}; ui?:{entry:string}};
  dependencies?: {requires?:Record<string,string>; optional?:Record<string,string>; conflicts?:string[]; contracts?:Record<string,string>};
  provides?:Record<string,string>;
  /** Local keys only. The host supplies the plugin ID namespace, never the declaration. */
  state?:{tier:'L0'|'L1';ownedFields?:[]} | {tier:'L2';version:1;ownedFields:string[]} | {tier:'L3';ownedFields?:never};
  capabilities?:{read:string[];propose:string[]};
}
export interface RuleDecl { hook: Hook; op: Op; }
/** RNG-001: one private world observation per point and absolute week, never a ledger operation. */
export interface RollPointDecl {
  id:string; version:string; owner:string; domain:'strategy'; phase:'W5'; event:'weatherObserved';
  zeroPolicy:'calendar'; lowPolicy:'calendar'; fullPolicy:'digestUniform'; visibility:'private';
  range:readonly [0,3]; calendar:readonly number[];
}
export interface RegisteredRoll extends RollPointDecl { ownerVersion:string; }
/** phase is the commit window, not the earlier phase which emitted the event. */
export interface CounterDecl { field:string; event:string; phase:'W6'|'C6'; }
export interface PluginPack {manifest:PluginManifest; files:Record<string,unknown>}
export interface Preset {id:string; plugins:string[];bindings:Record<string,string>}
export interface CoreBoundary {boundary:'CLOCK-001';implementation:'kernel.d4.11';unload:'never'}
export interface GameplayRules {
  readonly policy?: Readonly<Record<'develop'|'attack'|'defend'|'transport'|'manual',
    Readonly<Record<'agriculture'|'commerce'|'recruit'|'cityDefense',number>>>>;
  readonly paths?: {
    readonly base:number;readonly perFact:number;readonly factCap:number;readonly flagBonus:number;
    readonly cards:readonly {
      readonly id:string;readonly path:'martial'|'civil'|'virtue'|'trade'|'risk';readonly flag:string;readonly title:string;
    }[];
  };
  readonly regimes?: {readonly enabled:readonly ('monarchy'|'council'|'military')[]};
  readonly siege?: {
    readonly methods:readonly ('assault'|'flood'|'fire'|'tunnel'|'blockade'|'persuade'|'insider'|'feint')[];
    readonly tunnelWeeks:readonly number[];
  };
  readonly initiative?: {readonly recon:number;readonly terrainPrep:number;readonly commandPrep:number};
  readonly tactics?: {
    readonly command:number;
    readonly techniques:readonly {
      readonly id:string;readonly slot:1|2|3;readonly commandCost:20|40|60;
      readonly powerPermille:number;readonly range:'weapon'|1|2;
    }[];
  };
}
export interface CompiledRuleset {
  readonly gameplay?:GameplayRules;
  readonly boundaries:Readonly<Record<string,Readonly<CoreBoundary>>>;
  /** Selected normalized data only. Recompile and compare the lock before replay. */
  readonly packs:readonly PluginPack[];
  readonly protocolVersion:1;
  readonly manifestHash:string;
  readonly orderedPlugins:readonly string[];
  readonly bindings:Readonly<Record<string,string>>;
  readonly hooks:Readonly<Partial<Record<Hook,string>>>;
  readonly coefficients:Readonly<Partial<Record<'yieldRate'|'grainPerThousand'|'baseDamagePermille'|'deadPermille'|'woundedPermille'|'desertionPermille'|'hungerLoss'|'cityMoraleLoss',number>>>;
  readonly rolls:readonly Readonly<RegisteredRoll>[];
  readonly counters:Readonly<Record<string,readonly Readonly<CounterDecl>[]>>;
  readonly lock:unknown;
}
