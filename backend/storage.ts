/**
 * Lớp lưu trữ đa nền tảng (Vercel Serverless, VPS, máy cá nhân).
 *
 * Hỗ trợ các lớp lưu trữ theo thứ tự ưu tiên:
 * 1. Dữ liệu JSON (Cấu hình, RSVP, Lời chúc, Lượt truy cập, Tài khoản Admin):
 *    - Upstash Redis / Vercel KV (nếu có UPSTASH_REDIS_REST_URL / KV_REST_API_URL)
 *    - GitHub repository read-through & auto-sync (nếu có GITHUB_TOKEN)
 *    - Local file /tmp (bộ nhớ tạm trên Vercel Serverless) & ./data (khi chạy local/VPS)
 * 2. Upload file (Ảnh, MP3):
 *    - Vercel Blob (nếu có BLOB_READ_WRITE_TOKEN) -> Lưu trữ CDN vĩnh viễn
 *    - GitHub repository (nếu có GITHUB_TOKEN) -> Tự động commit vào public/images & src/assets/images
 *    - Local disk ./public/images & ./src/assets/images (khi chạy local/VPS)
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { Redis } from '@upstash/redis';
import { put } from '@vercel/blob';

const redisUrl = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
export const redis = redisUrl && redisToken ? new Redis({ url: redisUrl, token: redisToken }) : null;

export const blobToken = process.env.BLOB_READ_WRITE_TOKEN;
export const isVercel = !!process.env.VERCEL;

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOAD_DIR = path.resolve(process.cwd(), 'uploads');
export const PUBLIC_IMAGES_DIR = path.resolve(process.cwd(), 'public', 'images');
export const SRC_IMAGES_DIR = path.resolve(process.cwd(), 'src', 'assets', 'images');
export const PUBLIC_AUDIO_DIR = path.resolve(process.cwd(), 'public', 'audio');
export const SRC_AUDIO_DIR = path.resolve(process.cwd(), 'src', 'audio');
export const TMP_DATA_DIR = path.resolve('/tmp', 'wedding-data');
export const TMP_UPLOAD_DIR = path.resolve('/tmp', 'wedding-uploads');
export const TMP_IMAGES_DIR = path.resolve('/tmp', 'wedding-images');
export const TMP_AUDIO_DIR = path.resolve('/tmp', 'wedding-audio');

// GitHub auto-sync (nếu cung cấp GITHUB_TOKEN trên Vercel Environment Variables)
export const githubToken = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
function normalizeGitHubRepo(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
}
export const githubRepo = normalizeGitHubRepo(
  process.env.GITHUB_REPO || 'quocthang97-nasani/anhnhihungphat'
);

export const storageInfo = {
  isVercel,
  files: blobToken ? 'blob' : githubToken ? 'github' : 'local',
  json: redis ? 'redis' : githubToken ? 'github' : 'file',
  hasRedis: !!redis,
  hasBlob: !!blobToken,
  hasGitHub: !!githubToken,
  githubRepo,
  jsonBackend: redis
    ? 'Upstash Redis' + (githubToken ? ' + GitHub Auto-Sync' : '')
    : githubToken
    ? 'GitHub Repository Auto-Sync'
    : isVercel
    ? 'Serverless Runtime /tmp (Tạm thời — cần GITHUB_TOKEN để lưu vĩnh viễn)'
    : 'Tệp cục bộ ./data & src/data/*.ts',
  filesBackend: blobToken
    ? 'Vercel Blob CDN'
    : githubToken
    ? 'GitHub public/images & src/assets/images'
    : isVercel
    ? 'Serverless /tmp (Tạm thời)'
    : 'Tệp cục bộ public/images & src/assets/images',
};

// In-memory short TTL cache for GitHub reads on serverless
const githubReadCache = new Map<string, { value: unknown; cachedAt: number }>();
const CACHE_TTL_MS = 4000;

// Sequential commit queue for GitHub API to prevent SHA conflicts
let gitHubCommitQueue = Promise.resolve(true);

async function putGitHubFileOnce(
  filePathInRepo: string,
  contentBuffer: Buffer,
  commitMessage: string,
  token: string
): Promise<{ ok: boolean; status: number }> {
  const url = `https://api.github.com/repos/${githubRepo}/contents/${filePathInRepo}`;
  let sha: string | undefined;

  try {
    const getRes = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github.v3+json',
        'User-Agent': 'Wedding-App-CMS',
      },
    });
    if (getRes.ok) {
      const getData = (await getRes.json()) as { sha?: string };
      sha = getData.sha;
    }
  } catch {}

  const body: Record<string, unknown> = {
    message: commitMessage,
    content: contentBuffer.toString('base64'),
  };
  if (sha) body.sha = sha;

  const putRes = await fetch(url, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github.v3+json',
      'Content-Type': 'application/json',
      'User-Agent': 'Wedding-App-CMS',
    },
    body: JSON.stringify(body),
  });

  if (!putRes.ok) {
    const errText = await putRes.text().catch(() => '');
    console.warn(`Lỗi GitHub PUT ${filePathInRepo}: ${putRes.status}`, errText);
  }
  return { ok: putRes.ok, status: putRes.status };
}

/** Tự động đồng bộ commit tệp lên GitHub repository qua GitHub REST API */
export async function syncFileToGitHub(
  filePathInRepo: string,
  contentBuffer: Buffer,
  commitMessage: string,
  explicitToken?: string
): Promise<boolean> {
  const token = explicitToken || githubToken;
  if (!token || !githubRepo) return false;

  const task = async () => {
    try {
      let result = await putGitHubFileOnce(filePathInRepo, contentBuffer, commitMessage, token);
      // Nếu xung đột SHA (409), thử đọc SHA mới nhất và ghi lại 1 lần
      if (!result.ok && result.status === 409) {
        result = await putGitHubFileOnce(filePathInRepo, contentBuffer, commitMessage, token);
      }
      return result.ok;
    } catch (err) {
      console.warn(`Lỗi đồng bộ GitHub cho ${filePathInRepo}:`, err);
      return false;
    }
  };

  gitHubCommitQueue = gitHubCommitQueue.then(task).catch(() => false);
  return gitHubCommitQueue;
}

/** Đọc tệp JSON trực tiếp từ GitHub repository nếu có GITHUB_TOKEN */
async function readFileFromGitHub<T>(filePathInRepo: string, token: string): Promise<T | null> {
  try {
    const url = `https://api.github.com/repos/${githubRepo}/contents/${filePathInRepo}`;
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github.v3+json',
        'User-Agent': 'Wedding-App-CMS',
      },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { content?: string; encoding?: string };
    if (data.content && data.encoding === 'base64') {
      const decoded = Buffer.from(data.content.replace(/\n/g, ''), 'base64').toString('utf-8');
      return JSON.parse(decoded) as T;
    }
    return null;
  } catch {
    return null;
  }
}

/** Ghi trực tiếp vào file nguồn TypeScript (src/data/...) và đồng bộ GitHub */
export async function writeSourceFile(
  filePathInRepo: string,
  content: string,
  commitMessage: string,
  explicitToken?: string
): Promise<boolean> {
  // 1. Ghi tệp cục bộ nếu môi trường cho phép ghi đĩa (local / VPS)
  try {
    const fullPath = path.resolve(process.cwd(), filePathInRepo);
    const dir = path.dirname(fullPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(fullPath, content, 'utf-8');
  } catch {
    // Trên Vercel đĩa là Read-only
  }

  // 2. Đồng bộ lên GitHub (await để Vercel Serverless không ngắt kết nối sớm)
  const token = explicitToken || githubToken;
  if (token) {
    return await syncFileToGitHub(
      filePathInRepo,
      Buffer.from(content, 'utf-8'),
      commitMessage,
      token
    );
  }
  return false;
}

// ---------------- JSON ----------------
export async function readJSON<T>(
  name: string,
  fallback: T,
  options?: { forceFresh?: boolean }
): Promise<T> {
  // 1. Upstash Redis (nhanh và ổn định nhất trên Serverless)
  if (redis) {
    try {
      const value = await redis.get<T>(`wedding:${name}`);
      if (value !== null && value !== undefined) return value;
    } catch (e) {
      console.warn(`Lỗi đọc Redis cho ${name}, chuyển sang GitHub / tệp cục bộ:`, e);
    }
  }

  // 2. Nếu có GITHUB_TOKEN (và không có Redis): đọc bản mới nhất từ GitHub
  //    (dùng cache ngắn 4s trừ khi forceFresh = true để đồng nhất giữa nhiều serverless instance)
  if (githubToken && name !== 'admin-auth') {
    const cached = githubReadCache.get(name);
    if (!options?.forceFresh && cached && Date.now() - cached.cachedAt < CACHE_TTL_MS) {
      return cached.value as T;
    }
    const ghData = await readFileFromGitHub<T>(`data/${name}.json`, githubToken);
    if (ghData !== null && ghData !== undefined) {
      githubReadCache.set(name, { value: ghData, cachedAt: Date.now() });
      try {
        if (!fs.existsSync(TMP_DATA_DIR)) fs.mkdirSync(TMP_DATA_DIR, { recursive: true });
        fs.writeFileSync(path.join(TMP_DATA_DIR, `${name}.json`), JSON.stringify(ghData, null, 2), 'utf-8');
      } catch {}
      return ghData;
    }
  }

  // 3. Khi không chạy trên Vercel (local / VPS): ưu tiên tệp nguồn ./data/${name}.json
  if (!isVercel) {
    try {
      const file = path.join(DATA_DIR, `${name}.json`);
      if (fs.existsSync(file)) {
        return JSON.parse(fs.readFileSync(file, 'utf-8')) as T;
      }
    } catch {}
  }

  // 4. /tmp/wedding-data (trên Vercel Serverless: chỉ ưu tiên nếu mới hơn bản deploy trong ./data)
  try {
    const tmpFile = path.join(TMP_DATA_DIR, `${name}.json`);
    const dataFile = path.join(DATA_DIR, `${name}.json`);
    if (fs.existsSync(tmpFile)) {
      if (!fs.existsSync(dataFile) || fs.statSync(tmpFile).mtimeMs > fs.statSync(dataFile).mtimeMs) {
        return JSON.parse(fs.readFileSync(tmpFile, 'utf-8')) as T;
      }
    }
  } catch {}

  // 5. Tệp đóng gói sẵn trong kho mã ./data/${name}.json
  try {
    const file = path.join(DATA_DIR, `${name}.json`);
    if (fs.existsSync(file)) {
      return JSON.parse(fs.readFileSync(file, 'utf-8')) as T;
    }
  } catch {}

  return fallback;
}

export async function writeJSON<T>(
  name: string,
  value: T,
  explicitToken?: string,
  commitMessage?: string
): Promise<void> {
  const jsonString = JSON.stringify(value, null, 2);

  // Cập nhật ngay cache in-memory
  githubReadCache.set(name, { value, cachedAt: Date.now() });

  // 1. Upstash Redis (lưu trữ phân tán vĩnh viễn trên cloud)
  if (redis) {
    try {
      await redis.set(`wedding:${name}`, value);
    } catch (err) {
      console.warn(`Lỗi ghi Redis cho ${name}:`, err);
    }
  }

  // 2. Luôn ghi vào /tmp để phiên làm việc hiện tại trên Vercel lấy được ngay
  try {
    if (!fs.existsSync(TMP_DATA_DIR)) fs.mkdirSync(TMP_DATA_DIR, { recursive: true });
    fs.writeFileSync(path.join(TMP_DATA_DIR, `${name}.json`), jsonString, 'utf-8');
  } catch {}

  // 3. Ghi vào ./data/${name}.json (khi chạy trên local / VPS có quyền ghi đĩa)
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(path.join(DATA_DIR, `${name}.json`), jsonString, 'utf-8');
  } catch {
    // Trên Vercel đĩa gốc là Read-Only, đã được /tmp, Redis và GitHub xử lý
  }

  // 4. Đồng bộ commit lên repo GitHub (await để hoàn tất trước khi hàm Serverless kết thúc)
  const token = explicitToken || githubToken;
  if (token && name !== 'admin-auth') {
    await syncFileToGitHub(
      `data/${name}.json`,
      Buffer.from(jsonString, 'utf-8'),
      commitMessage || `Cập nhật dữ liệu ${name}.json từ Admin CMS`,
      token
    );
  }
}

// ---------------- FILES ----------------
export interface SniffedFile {
  kind: 'image' | 'audio';
  ext: string;
  mime: string;
}

/** Nhận diện loại file thật bằng "magic bytes", không tin tên file / content-type do client gửi. */
export function sniffFile(buf: Buffer): SniffedFile | null {
  if (buf.length < 12) return null;
  const ascii = (a: number, b: number) => buf.subarray(a, b).toString('latin1');

  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { kind: 'image', ext: 'jpg', mime: 'image/jpeg' };
  if (buf[0] === 0x89 && ascii(1, 4) === 'PNG') return { kind: 'image', ext: 'png', mime: 'image/png' };
  if (ascii(0, 4) === 'GIF8') return { kind: 'image', ext: 'gif', mime: 'image/gif' };
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return { kind: 'image', ext: 'webp', mime: 'image/webp' };

  if (ascii(0, 3) === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0))
    return { kind: 'audio', ext: 'mp3', mime: 'audio/mpeg' };
  if (ascii(0, 4) === 'OggS') return { kind: 'audio', ext: 'ogg', mime: 'audio/ogg' };
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return { kind: 'audio', ext: 'wav', mime: 'audio/wav' };
  if (ascii(4, 8) === 'ftyp') return { kind: 'audio', ext: 'm4a', mime: 'audio/mp4' };
  return null;
}

function slugify(name: string): string {
  const base = name
    .replace(/\.[^.]+$/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return base || 'file';
}

/** Lưu file, trả về URL công khai để dán vào cấu hình thiệp. */
export async function saveUpload(
  buf: Buffer,
  originalName: string,
  sniffed: SniffedFile,
  explicitToken?: string
): Promise<string> {
  const slug = slugify(originalName);
  const fileName = `${slug}-${crypto.randomBytes(4).toString('hex')}.${sniffed.ext}`;
  const ghToken = explicitToken || githubToken;

  if (sniffed.kind === 'image') {
    try {
      if (!fs.existsSync(PUBLIC_IMAGES_DIR)) fs.mkdirSync(PUBLIC_IMAGES_DIR, { recursive: true });
      fs.writeFileSync(path.join(PUBLIC_IMAGES_DIR, fileName), buf);
    } catch {}

    try {
      if (!fs.existsSync(SRC_IMAGES_DIR)) fs.mkdirSync(SRC_IMAGES_DIR, { recursive: true });
      fs.writeFileSync(path.join(SRC_IMAGES_DIR, fileName), buf);
    } catch {}

    try {
      if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });
      fs.writeFileSync(path.join(UPLOAD_DIR, fileName), buf);
    } catch {}

    try {
      if (!fs.existsSync(TMP_IMAGES_DIR)) fs.mkdirSync(TMP_IMAGES_DIR, { recursive: true });
      fs.writeFileSync(path.join(TMP_IMAGES_DIR, fileName), buf);
    } catch {}

    if (blobToken) {
      try {
        const blob = await put(`wedding/images/${fileName}`, buf, {
          access: 'public',
          contentType: sniffed.mime,
          addRandomSuffix: false,
        });
        return blob.url;
      } catch (err) {
        console.warn('Lỗi Vercel Blob:', err);
      }
    }

    if (ghToken) {
      try {
        await syncFileToGitHub(
          `public/images/${fileName}`,
          buf,
          `Thêm ảnh mới: ${originalName} vào public/images`,
          ghToken
        );
        await syncFileToGitHub(
          `src/assets/images/${fileName}`,
          buf,
          `Đồng bộ ảnh mới: ${originalName} vào src/assets/images`,
          ghToken
        );
      } catch (err) {
        console.warn('Lỗi commit ảnh lên GitHub:', err);
      }
    }

    return `/images/${fileName}`;
  }

  if (sniffed.kind === 'audio') {
    try {
      if (!fs.existsSync(PUBLIC_AUDIO_DIR)) fs.mkdirSync(PUBLIC_AUDIO_DIR, { recursive: true });
      fs.writeFileSync(path.join(PUBLIC_AUDIO_DIR, fileName), buf);
    } catch {}

    try {
      if (!fs.existsSync(SRC_AUDIO_DIR)) fs.mkdirSync(SRC_AUDIO_DIR, { recursive: true });
      fs.writeFileSync(path.join(SRC_AUDIO_DIR, fileName), buf);
    } catch {}

    try {
      if (!fs.existsSync(TMP_AUDIO_DIR)) fs.mkdirSync(TMP_AUDIO_DIR, { recursive: true });
      fs.writeFileSync(path.join(TMP_AUDIO_DIR, fileName), buf);
    } catch {}

    if (blobToken) {
      try {
        const blob = await put(`wedding/audio/${fileName}`, buf, {
          access: 'public',
          contentType: sniffed.mime,
          addRandomSuffix: false,
        });
        return blob.url;
      } catch {}
    }

    if (ghToken) {
      try {
        await syncFileToGitHub(
          `public/audio/${fileName}`,
          buf,
          `Thêm nhạc mới: ${originalName} vào public/audio`,
          ghToken
        );
        await syncFileToGitHub(
          `src/audio/${fileName}`,
          buf,
          `Đồng bộ nhạc mới: ${originalName} vào src/audio`,
          ghToken
        );
      } catch {}
    }

    return `/audio/${fileName}`;
  }

  return `/uploads/${fileName}`;
}

function syncTwoAssetDirs(dirA: string, dirB: string, extRegex: RegExp): void {
  if (isVercel) return;
  try {
    if (!fs.existsSync(dirA)) fs.mkdirSync(dirA, { recursive: true });
    if (!fs.existsSync(dirB)) fs.mkdirSync(dirB, { recursive: true });

    const syncDirection = (srcDir: string, dstDir: string) => {
      if (!fs.existsSync(srcDir)) return;
      for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
        if (!entry.isFile() || !extRegex.test(entry.name)) continue;
        const srcFile = path.join(srcDir, entry.name);
        const dstFile = path.join(dstDir, entry.name);
        try {
          const srcStat = fs.statSync(srcFile);
          if (!fs.existsSync(dstFile)) {
            fs.copyFileSync(srcFile, dstFile);
          } else {
            const dstStat = fs.statSync(dstFile);
            if (srcStat.mtimeMs > dstStat.mtimeMs + 100 && srcStat.size !== dstStat.size) {
              fs.copyFileSync(srcFile, dstFile);
            } else if (srcStat.mtimeMs > dstStat.mtimeMs + 500) {
              fs.copyFileSync(srcFile, dstFile);
            }
          }
        } catch {
          // Ignore individual copy error
        }
      }
    };

    syncDirection(dirA, dirB);
    syncDirection(dirB, dirA);
  } catch {
    // Ignore on read-only FS
  }
}

const IMAGE_FILE_REGEX = /\.(jpe?g|jfif|png|webp|gif|svg)$/i;
const AUDIO_FILE_REGEX = /\.(mp3|ogg|wav|m4a|aac)$/i;

export function syncImageDirs(): void {
  syncTwoAssetDirs(SRC_IMAGES_DIR, PUBLIC_IMAGES_DIR, IMAGE_FILE_REGEX);
}

export function syncAudioDirs(): void {
  syncTwoAssetDirs(SRC_AUDIO_DIR, PUBLIC_AUDIO_DIR, AUDIO_FILE_REGEX);
}

export interface SourceMediaItem {
  filename: string;
  url: string;
  size: number;
  updatedAt: string;
  mtimeMs: number;
}

export function listSourceImages(): SourceMediaItem[] {
  syncImageDirs();
  const seen = new Map<string, SourceMediaItem>();
  for (const dir of [SRC_IMAGES_DIR, PUBLIC_IMAGES_DIR]) {
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || !IMAGE_FILE_REGEX.test(entry.name)) continue;
      const fullPath = path.join(dir, entry.name);
      try {
        const stat = fs.statSync(fullPath);
        const existing = seen.get(entry.name);
        if (!existing || stat.mtimeMs > existing.mtimeMs) {
          seen.set(entry.name, {
            filename: entry.name,
            url: `/images/${entry.name}`,
            size: stat.size,
            updatedAt: new Date(stat.mtimeMs).toISOString(),
            mtimeMs: stat.mtimeMs,
          });
        }
      } catch {}
    }
  }
  return Array.from(seen.values()).sort((a, b) => b.mtimeMs - a.mtimeMs);
}

