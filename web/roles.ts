import type { ReliefRole } from './contract.ts';

const labels: Record<ReliefRole, string> = {
  ruler: '势力主',
  governor: '太守',
  minister: '重臣',
  general: '部将',
};

export function reliefRoleLabel(role: ReliefRole): string {
  return labels[role];
}
