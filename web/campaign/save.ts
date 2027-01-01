import { maxSaveBytes, savePath, saveVersion, type CampaignResponse, type SaveRequest } from '../campaign.ts';

function post(body: string) {
  return fetch(savePath, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin', cache: 'no-store', redirect: 'error', body });
}

export async function downloadSave(code: string, window: string): Promise<CampaignResponse> {
  const response = await post(JSON.stringify({ op: 'export', code, window } satisfies SaveRequest));
  if (!response.ok) return await response.json() as CampaignResponse;
  const filename = response.headers.get('content-disposition')?.match(/^attachment; filename="([\w.-]+\.json)"$/)?.[1];
  if (!filename) throw Error();
  const link = document.createElement('a');
  link.download = filename;
  link.href = URL.createObjectURL(await response.blob());
  try { link.click(); }
  finally { setTimeout(() => URL.revokeObjectURL(link.href), 30000); }
  return {};
}

export async function readSave(file: File): Promise<string> {
  if (!file.size || file.size > maxSaveBytes) throw Error(`请选择不超过 ${maxSaveBytes / 1024 / 1024} MiB 的 JSON 存档。`);
  try {
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    const data = JSON.parse(raw);
    if (data?.version === saveVersion && typeof data.historical === 'boolean') return raw;
  } catch { throw Error('无法读取存档，请检查文件是否为完整的 UTF-8 JSON。'); }
  throw Error('存档版本或剧本格式不匹配。');
}

export async function uploadSave(raw: string, replace: string | null): Promise<CampaignResponse> {
  // Preserve duplicate keys and numeric tokens for the server's strict parser.
  const response = await post(`{"op":"import","replace":${JSON.stringify(replace)},"file":${raw}}`);
  const result = await response.json() as CampaignResponse;
  if (!response.ok && !result.error) throw Error();
  return result;
}
