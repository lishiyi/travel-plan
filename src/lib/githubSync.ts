import type { GitHubSyncConfig } from '../types/trip';

const SYNC_CONFIG_KEY = 'tp_github_sync_config_v1';

export const DEFAULT_GITHUB_SYNC_CONFIG: GitHubSyncConfig = {
  owner: '',
  repo: '',
  branch: 'main',
  filePath: 'exports/current.enc.json',
  token: '',
  encryptBeforePush: true,
};

const GITHUB_FETCH_TIMEOUT_MS = 20_000;
const MAX_AUTO_RETRY_AFTER_MS = 5_000;

function parseRetryAfterMs(res: Response): number | null {
  const retryAfter = res.headers.get('Retry-After');
  if (retryAfter) {
    const secs = Number(retryAfter);
    if (Number.isFinite(secs) && secs >= 0) {
      return Math.ceil(secs * 1000);
    }
    const dateMs = Date.parse(retryAfter);
    if (!Number.isNaN(dateMs)) {
      return Math.max(0, dateMs - Date.now());
    }
  }
  const remaining = res.headers.get('X-RateLimit-Remaining');
  const reset = res.headers.get('X-RateLimit-Reset');
  if (remaining === '0' && reset) {
    const resetSec = Number(reset);
    if (Number.isFinite(resetSec)) {
      return Math.max(0, resetSec * 1000 - Date.now());
    }
  }
  return null;
}

async function fetchGitHub(
  url: string,
  init: RequestInit,
  timeoutMs = GITHUB_FETCH_TIMEOUT_MS
): Promise<Response> {
  const executeOnce = async (): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        throw new Error('GitHub 网络请求超时（20 秒），请检查网络后重试');
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  };

  let res = await executeOnce();
  if (res.status === 429 || (res.status === 403 && res.headers.get('X-RateLimit-Remaining') === '0')) {
    const retryMs = parseRetryAfterMs(res);
    if (retryMs !== null && retryMs <= MAX_AUTO_RETRY_AFTER_MS) {
      await new Promise((resolve) => setTimeout(resolve, Math.max(250, retryMs)));
      res = await executeOnce();
    }
    if (res.status === 429 || (res.status === 403 && res.headers.get('X-RateLimit-Remaining') === '0')) {
      const waitSec = Math.max(1, Math.ceil((parseRetryAfterMs(res) ?? 60_000) / 1000));
      throw new Error(`触发 GitHub API 限流（HTTP ${res.status}），请约 ${waitSec} 秒后再试`);
    }
  }
  return res;
}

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

export function encodeContentBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function decodeContentBase64(b64: string): string {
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

export class GitHubFileExistsError extends Error {
  readonly code = 'GITHUB_FILE_EXISTS' as const;
  readonly path: string;

  constructor(path: string, message?: string) {
    super(
      message ??
        `远端文件 ${path} 已存在且未提供已知 SHA，已拒绝盲目覆盖以避免数据丢失，请重新同步后再试`
    );
    this.name = 'GitHubFileExistsError';
    this.path = path;
  }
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
  const res = await fetchGitHub(url, { headers: buildHeaders(config.token) });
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
  const res = await fetchGitHub(url, { headers: buildHeaders(config.token), cache: 'no-store' });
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
  const res = await fetchGitHub(url, { headers: buildHeaders(config.token), cache: 'no-store' });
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
  commitMessage: string,
  expectedSha?: string
): Promise<{ sha: string }> {
  validateConfig(config);
  const branch = config.branch.trim() || 'main';
  const baseUrl = contentsUrl(config);

  let existingSha = expectedSha?.trim() || undefined;
  if (!existingSha) {
    // Fetch current SHA if file already exists when caller has no CAS baseline
    const checkRes = await fetchGitHub(`${baseUrl}?ref=${encodeURIComponent(branch)}`, {
      headers: buildHeaders(config.token),
      cache: 'no-store',
    });
    if (checkRes.ok) {
      const existing = (await checkRes.json()) as { sha?: string };
      existingSha = existing.sha;
    } else if (checkRes.status !== 404) {
      throw new Error(`读取远端文件状态失败（HTTP ${checkRes.status}）`);
    }
  }

  const body: Record<string, unknown> = {
    message: commitMessage,
    content: encodeContentBase64(jsonText),
    branch,
  };
  if (existingSha) {
    body.sha = existingSha;
  }

  const putRes = await fetchGitHub(baseUrl, {
    method: 'PUT',
    headers: buildHeaders(config.token),
    body: JSON.stringify(body),
  });
  if (putRes.status === 409) {
    throw new Error(`远端文件 ${config.filePath} 已被更新（冲突 HTTP 409），请先拉取最新版本后再推送`);
  }
  if (!putRes.ok) {
    const errText = await putRes.text().catch(() => '');
    throw new Error(`推送失败（HTTP ${putRes.status}）${errText ? `: ${errText.slice(0, 120)}` : ''}`);
  }
  const result = (await putRes.json()) as { content?: { sha?: string } };
  return { sha: result.content?.sha ?? '' };
}

export async function listGitHubDirFiles(
  config: GitHubSyncConfig,
  dirPath: string
): Promise<GitHubTripFile[]> {
  validateRepoConfig(config);
  const branch = config.branch.trim() || 'main';
  const url = `${contentsUrlForPath(config, dirPath)}?ref=${encodeURIComponent(branch)}`;
  const res = await fetchGitHub(url, { headers: buildHeaders(config.token), cache: 'no-store' });
  if (res.status === 404) {
    return [];
  }
  if (!res.ok) {
    throw new Error(`获取目录 ${dirPath} 列表失败（HTTP ${res.status}）`);
  }
  const data = (await res.json()) as unknown;
  if (!Array.isArray(data)) {
    return [];
  }
  return data
    .filter((item): item is { type: string; name: string; path: string; sha?: string; size?: number } => {
      if (!item || typeof item !== 'object') return false;
      const obj = item as Record<string, unknown>;
      return (
        obj.type === 'file' &&
        typeof obj.name === 'string' &&
        typeof obj.path === 'string'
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

export async function getGitHubFileRaw(
  config: GitHubSyncConfig,
  path: string
): Promise<{ base64: string; sha: string; size: number } | null> {
  validateRepoConfig(config);
  const targetPath = path.trim();
  if (!targetPath) {
    throw new Error('请填写完整的文件路径');
  }
  const branch = config.branch.trim() || 'main';
  const url = `${contentsUrlForPath(config, targetPath)}?ref=${encodeURIComponent(branch)}`;
  const res = await fetchGitHub(url, { headers: buildHeaders(config.token), cache: 'no-store' });
  if (res.status === 404) {
    return null;
  }
  if (!res.ok) {
    throw new Error(`读取远端文件 ${targetPath} 失败（HTTP ${res.status}）`);
  }
  const data = (await res.json()) as {
    content?: string;
    sha?: string;
    size?: number;
    encoding?: string;
  };
  if (data.content && data.encoding === 'base64') {
    return {
      base64: data.content.replace(/\s+/g, ''),
      sha: data.sha ?? '',
      size: typeof data.size === 'number' ? data.size : 0,
    };
  }
  // Files larger than 1MB return empty content in Contents API; fall back to Git Blobs API.
  if (data.sha) {
    const blobUrl = `https://api.github.com/repos/${encodeURIComponent(config.owner.trim())}/${encodeURIComponent(config.repo.trim())}/git/blobs/${encodeURIComponent(data.sha)}`;
    const blobRes = await fetchGitHub(blobUrl, {
      headers: buildHeaders(config.token),
      cache: 'no-store',
    });
    if (!blobRes.ok) {
      throw new Error(`读取远端大文件 ${targetPath} 失败（HTTP ${blobRes.status}）`);
    }
    const blobData = (await blobRes.json()) as {
      content?: string;
      sha?: string;
      size?: number;
      encoding?: string;
    };
    if (!blobData.content || blobData.encoding !== 'base64') {
      throw new Error(`无法解析远端文件 ${targetPath} 的内容`);
    }
    return {
      base64: blobData.content.replace(/\s+/g, ''),
      sha: data.sha,
      size:
        typeof blobData.size === 'number'
          ? blobData.size
          : typeof data.size === 'number'
            ? data.size
            : 0,
    };
  }
  throw new Error(`无法解析远端文件 ${targetPath} 的内容`);
}

export async function putGitHubFileBase64(
  config: GitHubSyncConfig,
  path: string,
  base64Content: string,
  commitMessage: string,
  knownSha?: string
): Promise<{ sha: string }> {
  validateRepoConfig(config);
  const targetPath = path.trim();
  if (!targetPath) {
    throw new Error('请填写完整的文件路径');
  }
  const branch = config.branch.trim() || 'main';
  const baseUrl = contentsUrlForPath(config, targetPath);

  const existingSha = knownSha?.trim() || undefined;

  const body: Record<string, unknown> = {
    message: commitMessage,
    content: base64Content.replace(/\s+/g, ''),
    branch,
  };
  if (existingSha) {
    body.sha = existingSha;
  }

  const putRes = await fetchGitHub(baseUrl, {
    method: 'PUT',
    headers: buildHeaders(config.token),
    body: JSON.stringify(body),
  });
  if (putRes.status === 409) {
    throw new Error(`远端文件 ${targetPath} 已被其他设备更新（冲突 HTTP 409），请重新同步重试`);
  }
  if (!existingSha && putRes.status === 422) {
    const errText = await putRes.text().catch(() => '');
    if (!errText || /sha|exist/i.test(errText)) {
      throw new GitHubFileExistsError(targetPath);
    }
    throw new Error(`写入远端文件 ${targetPath} 失败（HTTP 422）: ${errText.slice(0, 120)}`);
  }
  if (!putRes.ok) {
    const errText = await putRes.text().catch(() => '');
    throw new Error(
      `写入远端文件 ${targetPath} 失败（HTTP ${putRes.status}）${errText ? `: ${errText.slice(0, 120)}` : ''}`
    );
  }
  const result = (await putRes.json()) as { content?: { sha?: string } };
  return { sha: result.content?.sha ?? '' };
}

export async function deleteGitHubFile(
  config: GitHubSyncConfig,
  path: string,
  commitMessage: string,
  sha?: string
): Promise<void> {
  validateRepoConfig(config);
  const targetPath = path.trim();
  if (!targetPath) return;
  const branch = config.branch.trim() || 'main';
  const baseUrl = contentsUrlForPath(config, targetPath);

  let targetSha = sha;
  if (!targetSha) {
    const checkRes = await fetchGitHub(`${baseUrl}?ref=${encodeURIComponent(branch)}`, {
      headers: buildHeaders(config.token),
      cache: 'no-store',
    });
    if (checkRes.status === 404) {
      return;
    }
    if (!checkRes.ok) {
      throw new Error(`读取待删除文件状态失败（HTTP ${checkRes.status}）`);
    }
    const existing = (await checkRes.json()) as { sha?: string };
    targetSha = existing.sha;
    if (!targetSha) return;
  }

  const delRes = await fetchGitHub(baseUrl, {
    method: 'DELETE',
    headers: buildHeaders(config.token),
    body: JSON.stringify({
      message: commitMessage,
      sha: targetSha,
      branch,
    }),
  });
  if (delRes.status === 404) {
    return;
  }
  if (!delRes.ok) {
    const errText = await delRes.text().catch(() => '');
    throw new Error(
      `删除远端文件 ${targetPath} 失败（HTTP ${delRes.status}）${errText ? `: ${errText.slice(0, 120)}` : ''}`
    );
  }
}
