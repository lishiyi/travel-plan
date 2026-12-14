import type { GitHubSyncConfig } from '../types/trip';

const SYNC_CONFIG_KEY = 'tp_github_sync_config_v1';

export const DEFAULT_GITHUB_SYNC_CONFIG: GitHubSyncConfig = {
  owner: '',
  repo: '',
  branch: 'main',
  filePath: 'trips/current.enc.json',
  token: '',
  encryptBeforePush: true,
};

// Stored strictly in localStorage — never exported inside Trip JSON files.
export function loadGitHubSyncConfig(): GitHubSyncConfig {
  try {
    const raw = localStorage.getItem(SYNC_CONFIG_KEY);
    if (!raw) return { ...DEFAULT_GITHUB_SYNC_CONFIG };
    const parsed = JSON.parse(raw) as Partial<GitHubSyncConfig>;
    return {
      ...DEFAULT_GITHUB_SYNC_CONFIG,
      ...parsed,
    };
  } catch {
    return { ...DEFAULT_GITHUB_SYNC_CONFIG };
  }
}

export function saveGitHubSyncConfig(config: GitHubSyncConfig): void {
  localStorage.setItem(SYNC_CONFIG_KEY, JSON.stringify(config));
}

export function clearGitHubSyncConfig(): void {
  localStorage.removeItem(SYNC_CONFIG_KEY);
}

function encodeContentBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function decodeContentBase64(b64: string): string {
  const clean = b64.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function buildHeaders(token: string): HeadersInit {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token.trim()}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
  };
}

export interface GitHubTripFile {
  name: string;
  path: string;
  sha: string;
  size: number;
}

function validateRepoConfig(config: GitHubSyncConfig): void {
  if (!config.owner.trim() || !config.repo.trim() || !config.token.trim()) {
    throw new Error('请填写完整的 Owner、Repo 与 Fine-grained PAT');
  }
}

function validateConfig(config: GitHubSyncConfig): void {
  validateRepoConfig(config);
  if (!config.filePath.trim()) {
    throw new Error('请填写完整的文件路径');
  }
}

export async function testGitHubConnection(config: GitHubSyncConfig): Promise<{ repoName: string; isPrivate: boolean }> {
  validateRepoConfig(config);
  const url = `https://api.github.com/repos/${encodeURIComponent(config.owner.trim())}/${encodeURIComponent(config.repo.trim())}`;
  const res = await fetch(url, { headers: buildHeaders(config.token) });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`连接失败（HTTP ${res.status}）${errText ? `: ${errText.slice(0, 120)}` : ''}`);
  }
  const data = (await res.json()) as { full_name?: string; private?: boolean };
  return {
    repoName: data.full_name ?? `${config.owner}/${config.repo}`,
    isPrivate: Boolean(data.private),
  };
}

function contentsUrlForPath(config: GitHubSyncConfig, rawPath: string): string {
  const cleanPath = rawPath.trim().replace(/^\/+|\/+$/g, '');
  const encodedPath = cleanPath
    ? cleanPath
        .split('/')
        .map((seg) => encodeURIComponent(seg))
        .join('/')
    : '';
  const suffix = encodedPath ? `/${encodedPath}` : '';
  return `https://api.github.com/repos/${encodeURIComponent(config.owner.trim())}/${encodeURIComponent(config.repo.trim())}/contents${suffix}`;
}

function contentsUrl(config: GitHubSyncConfig): string {
  return contentsUrlForPath(config, config.filePath);
}

export async function listGitHubTripFiles(
  config: GitHubSyncConfig,
  dirPath = 'trips'
): Promise<GitHubTripFile[]> {
  validateRepoConfig(config);
  const branch = config.branch.trim() || 'main';
  const url = `${contentsUrlForPath(config, dirPath)}?ref=${encodeURIComponent(branch)}`;
  const res = await fetch(url, { headers: buildHeaders(config.token), cache: 'no-store' });
  if (res.status === 404) {
    throw new Error(`远端仓库分支 ${branch} 中尚未找到目录 ${dirPath}`);
  }
  if (!res.ok) {
    throw new Error(`获取行程列表失败（HTTP ${res.status}）`);
  }
  const data = (await res.json()) as unknown;
  if (!Array.isArray(data)) {
    throw new Error(`路径 ${dirPath} 不是一个目录`);
  }
  return data
    .filter((item): item is { type: string; name: string; path: string; sha?: string; size?: number } => {
      if (!item || typeof item !== 'object') return false;
      const obj = item as Record<string, unknown>;
      return (
        obj.type === 'file' &&
        typeof obj.name === 'string' &&
        typeof obj.path === 'string' &&
        (obj.name.endsWith('.trip.json') || obj.name.endsWith('.enc.json'))
      );
    })
    .map((item) => ({
      name: item.name,
      path: item.path,
      sha: item.sha ?? '',
      size: typeof item.size === 'number' ? item.size : 0,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function pullFromGitHub(
  config: GitHubSyncConfig,
  overridePath?: string
): Promise<{ text: string; sha: string }> {
  const targetPath = (overridePath ?? config.filePath).trim();
  validateRepoConfig(config);
  if (!targetPath) {
    throw new Error('请填写完整的文件路径');
  }
  const branch = config.branch.trim() || 'main';
  const url = `${contentsUrlForPath(config, targetPath)}?ref=${encodeURIComponent(branch)}`;
  const res = await fetch(url, { headers: buildHeaders(config.token), cache: 'no-store' });
  if (res.status === 404) {
    throw new Error(`远端仓库分支 ${branch} 中尚未找到文件 ${targetPath}`);
  }
  if (!res.ok) {
    throw new Error(`拉取失败（HTTP ${res.status}）`);
  }
  const data = (await res.json()) as { content?: string; sha?: string; encoding?: string };
  if (!data.content || data.encoding !== 'base64') {
    throw new Error('无法解析 GitHub 返回的文件内容');
  }
  return {
    text: decodeContentBase64(data.content),
    sha: data.sha ?? '',
  };
}

export async function pushToGitHub(
  config: GitHubSyncConfig,
  jsonText: string,
  commitMessage: string
): Promise<{ sha: string }> {
  validateConfig(config);
  const branch = config.branch.trim() || 'main';
  const baseUrl = contentsUrl(config);

  // Fetch current SHA if file already exists
  let existingSha: string | undefined;
  const checkRes = await fetch(`${baseUrl}?ref=${encodeURIComponent(branch)}`, {
    headers: buildHeaders(config.token),
    cache: 'no-store',
  });
  if (checkRes.ok) {
    const existing = (await checkRes.json()) as { sha?: string };
    existingSha = existing.sha;
  } else if (checkRes.status !== 404) {
    throw new Error(`读取远端文件状态失败（HTTP ${checkRes.status}）`);
  }

  const body: Record<string, unknown> = {
    message: commitMessage,
    content: encodeContentBase64(jsonText),
    branch,
  };
  if (existingSha) {
    body.sha = existingSha;
  }

  const putRes = await fetch(baseUrl, {
    method: 'PUT',
    headers: buildHeaders(config.token),
    body: JSON.stringify(body),
  });
  if (!putRes.ok) {
    const errText = await putRes.text().catch(() => '');
    throw new Error(`推送失败（HTTP ${putRes.status}）${errText ? `: ${errText.slice(0, 120)}` : ''}`);
  }
  const result = (await putRes.json()) as { content?: { sha?: string } };
  return { sha: result.content?.sha ?? '' };
}
