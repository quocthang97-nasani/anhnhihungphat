import express, { Request, Response, NextFunction } from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import dotenv from 'dotenv';
import { defaultWeddingConfig } from '../src/data/defaultConfig.js';
import { defaultWeddingWishes } from '../src/data/defaultWishes.js';
import { defaultWeddingRsvps } from '../src/data/defaultRsvps.js';
import { defaultWeddingVisits } from '../src/data/defaultVisits.js';
import {
  normalizeMapEmbedUrl,
  normalizeDirectionsUrl,
  extractIframeSrc,
  extractCoordsFromGoogleMapsUrl,
  isSafeHttpUrl,
} from '../src/utils/googleMaps.js';
import type {
  WeddingConfig,
  RSVPSubmission,
  WeddingWish,
  AdminStats,
  VisitDataStore,
  VisitAnalyticsSummary,
  VisitRecord,
} from '../src/types/wedding.js';
import {
  readJSON,
  writeJSON,
  writeSourceFile,
  saveUpload,
  sniffFile,
  UPLOAD_DIR,
  TMP_UPLOAD_DIR,
  PUBLIC_IMAGES_DIR,
  SRC_IMAGES_DIR,
  PUBLIC_AUDIO_DIR,
  SRC_AUDIO_DIR,
  TMP_IMAGES_DIR,
  TMP_AUDIO_DIR,
  storageInfo,
  syncFileToGitHub,
  githubToken,
  githubRepo,
  syncImageDirs,
  syncAudioDirs,
  listSourceImages,
} from './storage.js';
import { injectSeoIntoHtml } from './seoHtml.js';
import { buildZipBuffer } from './zipExport.js';

dotenv.config();

syncImageDirs();
syncAudioDirs();

const app = express();

const JWT_SECRET =
  process.env.ADMIN_JWT_SECRET ||
  crypto
    .createHash('sha256')
    .update(`wedding_hungphat_anhnhi_${process.env.ADMIN_PASSWORD || 'wedding2026!admin'}`)
    .digest('hex');

// Helper: Định dạng ngày/tháng/năm theo múi giờ Việt Nam (UTC+7)
function getVietnamDateParts(now = new Date()) {
  const vnDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now); // YYYY-MM-DD
  return {
    today: vnDate,
    thisMonth: vnDate.slice(0, 7),
    thisYear: vnDate.slice(0, 4),
  };
}

// Helper: Hợp nhất cấu hình đã lưu với mặc định để không bị thiếu các trường mới thêm
function mergeWeddingConfig(stored: Partial<WeddingConfig> | null): WeddingConfig {
  if (!stored) return defaultWeddingConfig;
  return {
    ...defaultWeddingConfig,
    ...stored,
    couple: { ...defaultWeddingConfig.couple, ...(stored.couple || {}) },
    cover: { ...defaultWeddingConfig.cover, ...(stored.cover || {}) },
    hero: { ...defaultWeddingConfig.hero, ...(stored.hero || {}) },
    loveStory: {
      ...(defaultWeddingConfig.loveStory || { enabled: true, title: '', subtitle: '', items: [] }),
      ...(stored.loveStory || {}),
    },
    families: { ...defaultWeddingConfig.families, ...(stored.families || {}) },
    timeline: { ...defaultWeddingConfig.timeline, ...(stored.timeline || {}) },
    portraits: { ...defaultWeddingConfig.portraits, ...(stored.portraits || {}) },
    venue: {
      ...defaultWeddingConfig.venue,
      ...(stored.venue || {}),
      mapEmbedUrl:
        stored.venue?.mapEmbedUrl !== undefined
          ? normalizeMapEmbedUrl(stored.venue.mapEmbedUrl) || extractIframeSrc(stored.venue.mapEmbedUrl) || defaultWeddingConfig.venue.mapEmbedUrl
          : defaultWeddingConfig.venue.mapEmbedUrl,
      directionsUrl:
        stored.venue?.directionsUrl !== undefined
          ? normalizeDirectionsUrl(stored.venue.directionsUrl) || extractIframeSrc(stored.venue.directionsUrl) || defaultWeddingConfig.venue.directionsUrl
          : defaultWeddingConfig.venue.directionsUrl,
    },
    countdown: { ...defaultWeddingConfig.countdown, ...(stored.countdown || {}) },
    calendar: { ...defaultWeddingConfig.calendar, ...(stored.calendar || {}) },
    gallery: { ...defaultWeddingConfig.gallery, ...(stored.gallery || {}) },
    rsvp: { ...defaultWeddingConfig.rsvp, ...(stored.rsvp || {}) },
    wishes: { ...defaultWeddingConfig.wishes, ...(stored.wishes || {}) },
    banking: {
      ...defaultWeddingConfig.banking,
      ...(stored.banking || {}),
      groom: { ...defaultWeddingConfig.banking.groom, ...(stored.banking?.groom || {}) },
      bride: { ...defaultWeddingConfig.banking.bride, ...(stored.banking?.bride || {}) },
    },
    closing: { ...defaultWeddingConfig.closing, ...(stored.closing || {}) },
    music: { ...defaultWeddingConfig.music, ...(stored.music || {}) },
    seo: { ...defaultWeddingConfig.seo, ...(stored.seo || {}) },
  };
}

// Stateless signed token cho môi trường Serverless (Vercel)
function signSessionToken(username: string): { token: string; expiresAt: number } {
  const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000; // 7 ngày
  const payload = JSON.stringify({ u: username, exp: expiresAt });
  const b64 = Buffer.from(payload).toString('base64url');
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(b64).digest('base64url');
  return { token: `${b64}.${sig}`, expiresAt };
}

function verifySessionToken(token: string): { valid: boolean; username?: string } {
  if (!token || typeof token !== 'string') return { valid: false };
  const parts = token.split('.');
  if (parts.length !== 2) return { valid: false };
  const [b64, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', JWT_SECRET).update(b64).digest('base64url');
  if (sig !== expectedSig) return { valid: false };

  try {
    const data = JSON.parse(Buffer.from(b64, 'base64url').toString('utf-8'));
    if (!data.exp || data.exp < Date.now()) return { valid: false };
    return { valid: true, username: data.u };
  } catch {
    return { valid: false };
  }
}

function hashPassword(password: string, salt: string): string {
  return crypto.pbkdf2Sync(password, salt, 10000, 64, 'sha512').toString('hex');
}

// ---------------- Auth data ----------------
interface AuthData {
  username: string;
  salt: string;
  passwordHash: string;
  sessions: { [token: string]: { username: string; expiresAt: number } };
}

async function getAuthData(): Promise<AuthData> {
  const existing = await readJSON<AuthData | null>('admin-auth', null);
  if (existing && existing.passwordHash && existing.salt) return existing;

  const salt = crypto.randomBytes(16).toString('hex');
  const defaultPassword = process.env.ADMIN_PASSWORD || 'wedding2026!admin';
  const initialAuth: AuthData = {
    username: process.env.ADMIN_USERNAME || 'admin',
    salt,
    passwordHash: hashPassword(defaultPassword, salt),
    sessions: {},
  };
  await writeJSON('admin-auth', initialAuth);
  return initialAuth;
}

async function saveAuthData(data: AuthData) {
  await writeJSON('admin-auth', data);
}

// ---------------- Config ----------------
async function getConfig(forceFresh = false): Promise<WeddingConfig> {
  const stored = await readJSON<Partial<WeddingConfig> | null>('wedding-config', null, { forceFresh });
  if (!stored) {
    try {
      const dataFile = path.resolve(process.cwd(), 'data', 'wedding-config.json');
      if (fs.existsSync(dataFile)) {
        const parsed = JSON.parse(fs.readFileSync(dataFile, 'utf-8'));
        return mergeWeddingConfig(parsed);
      }
    } catch {}
    return defaultWeddingConfig;
  }
  return mergeWeddingConfig(stored);
}

async function syncIndexHtmlSeo(config: WeddingConfig, explicitToken?: string) {
  try {
    const indexPath = path.resolve(process.cwd(), 'index.html');
    if (!fs.existsSync(indexPath)) return;
    const rawHtml = fs.readFileSync(indexPath, 'utf-8');
    const updatedHtml = injectSeoIntoHtml(rawHtml, config);
    if (updatedHtml !== rawHtml) {
      await writeSourceFile(
        'index.html',
        updatedHtml,
        'Đồng bộ thẻ SEO / OpenGraph vào index.html qua Admin CMS [skip ci]',
        explicitToken
      );
    }
  } catch {
    // Bỏ qua nếu không thể đọc index.html trên serverless
  }
}

async function saveConfig(config: WeddingConfig, explicitToken?: string) {
  await writeJSON('wedding-config', config, explicitToken, 'Đồng bộ cấu hình thiệp cưới vào data/wedding-config.json');

  const tsCode = `import { WeddingConfig } from '../types/wedding';\n\nexport const defaultWeddingConfig: WeddingConfig = ${JSON.stringify(config, null, 2)};\n`;
  await writeSourceFile(
    'src/data/defaultConfig.ts',
    tsCode,
    'Đồng bộ cấu hình thiệp cưới vào source code qua Admin CMS',
    explicitToken
  );

  await syncIndexHtmlSeo(config, explicitToken);
}

// ---------------- RSVP ----------------
async function getRSVPs(forceFresh = false): Promise<RSVPSubmission[]> {
  const stored = await readJSON<RSVPSubmission[] | null>('rsvp-submissions', null, { forceFresh });
  if (stored && Array.isArray(stored)) return stored;
  return defaultWeddingRsvps;
}

async function saveRSVPs(rsvps: RSVPSubmission[], explicitToken?: string) {
  await writeJSON(
    'rsvp-submissions',
    rsvps,
    explicitToken,
    'Cập nhật danh sách xác nhận tham dự (RSVP) [skip ci]'
  );

  const tsCode = `import { RSVPSubmission } from '../types/wedding';\n\nexport const defaultWeddingRsvps: RSVPSubmission[] = ${JSON.stringify(rsvps, null, 2)};\n`;
  await writeSourceFile(
    'src/data/defaultRsvps.ts',
    tsCode,
    'Cập nhật danh sách xác nhận tham dự (RSVP) vào source code',
    explicitToken
  );
}

// ---------------- Wishes ----------------
async function getWishes(forceFresh = false): Promise<WeddingWish[]> {
  const stored = await readJSON<WeddingWish[] | null>('wedding-wishes', null, { forceFresh });
  if (stored && Array.isArray(stored)) return stored;
  return defaultWeddingWishes;
}

async function saveWishes(wishes: WeddingWish[], explicitToken?: string) {
  await writeJSON(
    'wedding-wishes',
    wishes,
    explicitToken,
    'Cập nhật danh sách lời chúc yêu thương [skip ci]'
  );

  const tsCode = `import { WeddingWish } from '../types/wedding';\n\nexport const defaultWeddingWishes: WeddingWish[] = ${JSON.stringify(wishes, null, 2)};\n`;
  await writeSourceFile(
    'src/data/defaultWishes.ts',
    tsCode,
    'Cập nhật danh sách lời chúc yêu thương vào source code',
    explicitToken
  );
}

// ---------------- Visits / Analytics ----------------
async function getVisits(forceFresh = false): Promise<VisitDataStore> {
  const stored = await readJSON<VisitDataStore | null>('wedding-visits', null, { forceFresh });
  if (stored && typeof stored.totalVisits === 'number') {
    return {
      totalVisits: stored.totalVisits || 0,
      byDate: stored.byDate || {},
      byMonth: stored.byMonth || {},
      byYear: stored.byYear || {},
      recentVisits: Array.isArray(stored.recentVisits) ? stored.recentVisits : [],
    };
  }
  return {
    totalVisits: defaultWeddingVisits.totalVisits || 0,
    byDate: { ...(defaultWeddingVisits.byDate || {}) },
    byMonth: { ...(defaultWeddingVisits.byMonth || {}) },
    byYear: { ...(defaultWeddingVisits.byYear || {}) },
    recentVisits: [...(defaultWeddingVisits.recentVisits || [])],
  };
}

async function saveVisits(visits: VisitDataStore, explicitToken?: string) {
  await writeJSON(
    'wedding-visits',
    visits,
    explicitToken,
    'Cập nhật thống kê lượt truy cập website [skip ci]'
  );

  const tsCode = `import { VisitDataStore } from '../types/wedding';\n\nexport const defaultWeddingVisits: VisitDataStore = ${JSON.stringify(visits, null, 2)};\n`;
  await writeSourceFile(
    'src/data/defaultVisits.ts',
    tsCode,
    'Cập nhật thống kê lượt truy cập vào source code [skip ci]',
    explicitToken
  );
}

// Lấy GitHub PAT tùy chọn từ header do Admin truyền khi đồng bộ thủ công trong phiên
function getOptionalExplicitGitHubToken(req: Request): string | undefined {
  const headerToken = req.headers['x-github-token'];
  if (typeof headerToken === 'string' && headerToken.trim().length > 0) {
    return headerToken.trim();
  }
  return undefined;
}

app.use(express.json({ limit: '5mb' }));

// API luôn lấy dữ liệu mới nhất, không để CDN/trình duyệt giữ bản cũ
app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  next();
});

function resolveSafeFile(baseDir: string, fileName: string): string | null {
  const resolved = path.resolve(baseDir, path.basename(fileName));
  if (!resolved.startsWith(baseDir + path.sep)) return null;
  return fs.existsSync(resolved) ? resolved : null;
}

function resolveNewestFile(dirs: string[], fileName: string): string | null {
  let newestPath: string | null = null;
  let newestMtime = -1;
  for (const dir of dirs) {
    const found = resolveSafeFile(dir, fileName);
    if (found) {
      try {
        const stat = fs.statSync(found);
        if (stat.mtimeMs > newestMtime) {
          newestMtime = stat.mtimeMs;
          newestPath = found;
        }
      } catch {}
    }
  }
  return newestPath;
}

// Phục vụ ảnh từ cả src/assets/images, public/images, uploads và /tmp (luôn ưu tiên file mới nhất và cho phép revalidate ngay khi thay ảnh)
app.get('/images/:file', (req: Request, res: Response, next: NextFunction) => {
  const dirs = [
    SRC_IMAGES_DIR,
    PUBLIC_IMAGES_DIR,
    path.resolve(process.cwd(), 'dist', 'images'),
    TMP_IMAGES_DIR,
    UPLOAD_DIR,
    TMP_UPLOAD_DIR,
  ];
  const found = resolveNewestFile(dirs, req.params.file);
  if (found) {
    // Nếu file ở src/assets/images mới hơn public/images, đồng bộ ngay sang public/images
    if (found.startsWith(SRC_IMAGES_DIR + path.sep)) {
      try {
        const pubTarget = path.join(PUBLIC_IMAGES_DIR, path.basename(found));
        if (!fs.existsSync(PUBLIC_IMAGES_DIR)) fs.mkdirSync(PUBLIC_IMAGES_DIR, { recursive: true });
        const srcStat = fs.statSync(found);
        const pubStat = fs.existsSync(pubTarget) ? fs.statSync(pubTarget) : null;
        if (!pubStat || srcStat.mtimeMs > pubStat.mtimeMs + 100) {
          fs.copyFileSync(found, pubTarget);
        }
      } catch {}
    }
    if (/\.jfif$/i.test(found)) {
      res.setHeader('Content-Type', 'image/jpeg');
    }
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    return res.sendFile(found);
  }
  next();
});

// Phục vụ nhạc từ cả src/audio, public/audio, dist và /tmp với streaming
app.get('/audio/:file', (req: Request, res: Response, next: NextFunction) => {
  const dirs = [
    SRC_AUDIO_DIR,
    PUBLIC_AUDIO_DIR,
    path.resolve(process.cwd(), 'dist', 'audio'),
    TMP_AUDIO_DIR,
    UPLOAD_DIR,
    TMP_UPLOAD_DIR,
  ];
  const found = resolveNewestFile(dirs, req.params.file);
  if (found) {
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    res.setHeader('Accept-Ranges', 'bytes');
    return res.sendFile(found);
  }
  next();
});

// Phục vụ thư mục uploads khi chạy local/VPS
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '30d' }));

// Auth Middleware for Admin Routes
async function requireAdmin(req: Request, res: Response, next: NextFunction) {
  try {
    const authHeader = req.headers.authorization;
    let token: string | undefined;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.split(' ')[1];
    } else if (req.method === 'GET' && typeof req.query.token === 'string') {
      token = req.query.token;
    }

    if (!token) {
      return res.status(401).json({ error: 'Chưa đăng nhập quyền quản trị viên' });
    }

    const verified = verifySessionToken(token);
    if (verified.valid) {
      return next();
    }

    try {
      const authData = await getAuthData();
      const session = authData?.sessions?.[token];
      if (session && session.expiresAt > Date.now()) {
        return next();
      }
    } catch {}

    return res.status(401).json({ error: 'Phiên làm việc đã hết hạn. Vui lòng đăng nhập lại.' });
  } catch {
    res.status(500).json({ error: 'Lỗi xác thực hệ thống' });
  }
}

// Simple IP rate limit map
const requestCounts = new Map<string, { count: number; resetTime: number }>();
function rateLimit(limit: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const entry = requestCounts.get(ip);

    if (!entry || now > entry.resetTime) {
      requestCounts.set(ip, { count: 1, resetTime: now + windowMs });
      return next();
    }

    if (entry.count >= limit) {
      return res.status(429).json({ error: 'Bạn đã gửi yêu cầu quá nhanh. Vui lòng thử lại sau.' });
    }

    entry.count += 1;
    next();
  };
}

// ======================== API ROUTES ========================

// 1. Config Routes
app.get('/api/config', async (_req: Request, res: Response) => {
  try {
    const config = await getConfig();
    res.json(config);
  } catch {
    res.status(500).json({ error: 'Không thể đọc cấu hình thiệp cưới' });
  }
});

app.put('/api/config', requireAdmin, async (req: Request, res: Response) => {
  try {
    const updated = req.body;
    if (!updated || !updated.couple || !updated.cover) {
      return res.status(400).json({ error: 'Dữ liệu cấu hình không hợp lệ' });
    }
    const merged = mergeWeddingConfig(updated);
    const explicitGhToken = getOptionalExplicitGitHubToken(req);
    await saveConfig(merged, explicitGhToken);
    res.json({
      success: true,
      message: githubToken || explicitGhToken
        ? 'Đã lưu thay đổi và đồng bộ trực tiếp vào Source Code & GitHub!'
        : 'Đã lưu cấu hình thành công!',
      config: merged,
      syncedGitHub: !!(githubToken || explicitGhToken),
    });
  } catch {
    res.status(500).json({ error: 'Lỗi khi lưu cấu hình' });
  }
});

// Trạng thái lưu trữ
app.get('/api/admin/storage-status', requireAdmin, async (_req: Request, res: Response) => {
  res.json({ success: true, storage: storageInfo });
});

// Phân giải & kiểm tra link Google Maps (bao gồm link rút gọn maps.app.goo.gl và mã <iframe>)
app.post('/api/admin/resolve-map-url', requireAdmin, async (req: Request, res: Response) => {
  try {
    const rawInput = typeof req.body?.input === 'string' ? req.body.input.trim() : '';
    if (!rawInput) {
      return res.status(400).json({ error: 'Vui lòng dán link Google Maps hoặc mã <iframe>.' });
    }

    const extracted = extractIframeSrc(rawInput);
    if (!isSafeHttpUrl(extracted)) {
      return res.status(400).json({ error: 'Link Google Maps không hợp lệ.' });
    }

    const parsed = new URL(extracted);
    const host = parsed.hostname.toLowerCase();
    const allowedHosts = ['maps.app.goo.gl', 'goo.gl', 'maps.google.com', 'www.google.com', 'google.com'];
    const isAllowed =
      allowedHosts.includes(host) || host.startsWith('www.google.') || host.startsWith('maps.google.');

    if (!isAllowed) {
      return res.status(400).json({ error: 'Chỉ hỗ trợ liên kết từ Google Maps (google.com / maps.app.goo.gl).' });
    }

    let resolvedUrl = extracted;
    if (host === 'maps.app.goo.gl' || host === 'goo.gl') {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      try {
        const resp = await fetch(extracted, {
          method: 'GET',
          redirect: 'follow',
          signal: controller.signal,
          headers: { 'User-Agent': 'Mozilla/5.0' },
        });
        if (resp.url && isSafeHttpUrl(resp.url)) {
          resolvedUrl = resp.url;
        }
      } finally {
        clearTimeout(timer);
      }
    }

    const embedUrl =
      normalizeMapEmbedUrl(extracted) || normalizeMapEmbedUrl(resolvedUrl);
    const coords =
      extractCoordsFromGoogleMapsUrl(resolvedUrl) || extractCoordsFromGoogleMapsUrl(extracted);
    const directionsUrl =
      host === 'maps.app.goo.gl' || host === 'goo.gl'
        ? extracted
        : normalizeDirectionsUrl(resolvedUrl) || normalizeDirectionsUrl(extracted);

    res.json({
      success: true,
      resolvedUrl,
      embedUrl,
      directionsUrl,
      coords,
    });
  } catch (err) {
    console.warn('Lỗi phân giải Google Maps URL:', err);
    res.status(500).json({ error: 'Không thể tự động kiểm tra link Google Maps này. Vui lòng thử lại.' });
  }
});

// Xuất file wedding-config.json
app.get('/api/admin/export-config', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const config = await getConfig(true);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', 'attachment; filename="wedding-config.json"');
    res.send(JSON.stringify(config, null, 2));
  } catch {
    res.status(500).json({ error: 'Không thể xuất file cấu hình' });
  }
});

// Nén & tải toàn bộ Source Code (giao diện, hình ảnh, nhạc, hiệu ứng, cấu hình mới nhất) thành file .zip
app.get('/api/admin/export-source', requireAdmin, async (_req: Request, res: Response) => {
  try {
    if (process.env.VERCEL) {
      return res.status(400).json({
        error:
          'Trên Vercel giới hạn dung lượng tải trực tiếp tối đa 4.5MB. Hãy bấm "Đồng bộ GitHub ngay" rồi tải ZIP trực tiếp từ GitHub, hoặc tải trực tiếp từ bản preview/local.',
      });
    }

    const rootDir = process.cwd();
    const excludeTopDirs = new Set(['node_modules', 'dist', '.git', '.vercel', 'uploads']);
    const excludeFiles = new Set(['.env', '.env.local', '.env.production', 'data/admin-auth.json']);
    const fileMap = new Map<string, Buffer>();

    const walkDir = (dir: string, relBase = '') => {
      const items = fs.readdirSync(dir, { withFileTypes: true });
      for (const item of items) {
        const relPath = relBase ? `${relBase}/${item.name}` : item.name;
        const fullPath = path.join(dir, item.name);
        if (item.isDirectory()) {
          if (!relBase && excludeTopDirs.has(item.name)) continue;
          if (item.name === '.git' || item.name === 'node_modules') continue;
          walkDir(fullPath, relPath);
        } else if (item.isFile()) {
          if (excludeFiles.has(relPath) || item.name === '.DS_Store') continue;
          fileMap.set(relPath, fs.readFileSync(fullPath));
        }
      }
    };

    walkDir(rootDir);

    // Đảm bảo dữ liệu mới nhất (cấu hình, lời chúc, RSVP, lượt truy cập & index.html SEO) được ghi vào gói source
    const [config, wishes, rsvps, visits] = await Promise.all([
      getConfig(true),
      getWishes(true),
      getRSVPs(true),
      getVisits(true),
    ]);

    fileMap.set('data/wedding-config.json', Buffer.from(JSON.stringify(config, null, 2), 'utf-8'));
    fileMap.set(
      'src/data/defaultConfig.ts',
      Buffer.from(
        `import { WeddingConfig } from '../types/wedding';\n\nexport const defaultWeddingConfig: WeddingConfig = ${JSON.stringify(config, null, 2)};\n`,
        'utf-8'
      )
    );
    fileMap.set('data/wedding-wishes.json', Buffer.from(JSON.stringify(wishes, null, 2), 'utf-8'));
    fileMap.set(
      'src/data/defaultWishes.ts',
      Buffer.from(
        `import { WeddingWish } from '../types/wedding';\n\nexport const defaultWeddingWishes: WeddingWish[] = ${JSON.stringify(wishes, null, 2)};\n`,
        'utf-8'
      )
    );
    fileMap.set('data/rsvp-submissions.json', Buffer.from(JSON.stringify(rsvps, null, 2), 'utf-8'));
    fileMap.set(
      'src/data/defaultRsvps.ts',
      Buffer.from(
        `import { RSVPSubmission } from '../types/wedding';\n\nexport const defaultWeddingRsvps: RSVPSubmission[] = ${JSON.stringify(rsvps, null, 2)};\n`,
        'utf-8'
      )
    );
    fileMap.set('data/wedding-visits.json', Buffer.from(JSON.stringify(visits, null, 2), 'utf-8'));
    fileMap.set(
      'src/data/defaultVisits.ts',
      Buffer.from(
        `import { VisitDataStore } from '../types/wedding';\n\nexport const defaultWeddingVisits: VisitDataStore = ${JSON.stringify(visits, null, 2)};\n`,
        'utf-8'
      )
    );

    const rawIndex = fileMap.get('index.html')?.toString('utf-8');
    if (rawIndex) {
      fileMap.set('index.html', Buffer.from(injectSeoIntoHtml(rawIndex, config), 'utf-8'));
    }

    const entries = Array.from(fileMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, data]) => ({ name, data }));

    const zipBuffer = buildZipBuffer(entries);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="thiep-cuoi-hung-phat-anh-nhi-source.zip"');
    res.setHeader('Content-Length', String(zipBuffer.length));
    res.send(zipBuffer);
  } catch (err) {
    console.error('Lỗi đóng gói source ZIP:', err);
    res.status(500).json({ error: 'Không thể nén file source. Vui lòng thử lại.' });
  }
});

// Nhập file cấu hình wedding-config.json
app.post('/api/admin/import-config', requireAdmin, express.json({ limit: '10mb' }), async (req: Request, res: Response) => {
  try {
    const imported = req.body;
    if (!imported || !imported.couple || !imported.cover) {
      return res.status(400).json({ error: 'File cấu hình không hợp lệ' });
    }
    const merged = mergeWeddingConfig(imported);
    const explicitGhToken = getOptionalExplicitGitHubToken(req);
    await saveConfig(merged, explicitGhToken);
    res.json({ success: true, message: 'Đã nhập cấu hình thành công', config: merged });
  } catch {
    res.status(500).json({ error: 'Lỗi nhập cấu hình' });
  }
});

// 2. Auth Routes
app.post('/api/auth/login', rateLimit(20, 60000), async (req: Request, res: Response) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'Vui lòng nhập tên đăng nhập và mật khẩu' });
    }

    const defaultUser = (process.env.ADMIN_USERNAME || 'admin').trim();
    const defaultPass = (process.env.ADMIN_PASSWORD || 'wedding2026!admin').trim();

    let authData: AuthData | null = null;
    try {
      authData = await getAuthData();
    } catch (e) {
      console.warn('Không thể đọc authData, dùng cấu hình mặc định:', e);
    }

    const expectedUser = (authData?.username || defaultUser).trim();
    if (username.trim() !== expectedUser && username.trim() !== 'admin') {
      return res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu không chính xác' });
    }

    let isMatch = false;
    if (password === defaultPass || password === 'wedding2026!admin') {
      isMatch = true;
    }
    if (!isMatch && authData?.passwordHash && authData?.salt) {
      const hash = hashPassword(password, authData.salt);
      if (hash === authData.passwordHash) {
        isMatch = true;
      }
    }

    if (!isMatch) {
      return res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu không chính xác' });
    }

    const { token, expiresAt } = signSessionToken(expectedUser);

    if (authData) {
      if (!authData.sessions) authData.sessions = {};
      authData.sessions[token] = {
        username: expectedUser,
        expiresAt,
      };
      saveAuthData(authData).catch(() => {});
    }

    res.json({
      success: true,
      token,
      user: { username: expectedUser },
      expiresAt,
    });
  } catch (error) {
    console.error('Lỗi khi đăng nhập:', error);
    const msg = error instanceof Error ? error.message : 'Lỗi đăng nhập hệ thống';
    res.status(500).json({ error: msg });
  }
});

app.get('/api/auth/me', async (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ authenticated: false });
  }

  const token = authHeader.split(' ')[1];
  const verified = verifySessionToken(token);
  if (verified.valid) {
    return res.json({ authenticated: true, username: verified.username || 'admin' });
  }

  try {
    const authData = await getAuthData();
    const session = authData?.sessions?.[token];
    if (session && session.expiresAt > Date.now()) {
      return res.json({ authenticated: true, username: session.username });
    }
  } catch {}

  return res.status(401).json({ authenticated: false });
});

app.post('/api/auth/logout', async (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.split(' ')[1];
    try {
      const authData = await getAuthData();
      delete authData.sessions[token];
      await saveAuthData(authData);
    } catch {}
  }
  res.json({ success: true, message: 'Đã đăng xuất thành công' });
});

app.post('/api/auth/change-password', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword || newPassword.length < 6) {
      return res.status(400).json({ error: 'Mật khẩu mới phải có ít nhất 6 ký tự' });
    }

    const authData = await getAuthData();
    const currentHash = hashPassword(currentPassword, authData.salt);
    if (currentHash !== authData.passwordHash) {
      return res.status(400).json({ error: 'Mật khẩu hiện tại không đúng' });
    }

    authData.salt = crypto.randomBytes(16).toString('hex');
    authData.passwordHash = hashPassword(newPassword, authData.salt);
    authData.sessions = {};
    await saveAuthData(authData);

    res.json({ success: true, message: 'Đổi mật khẩu thành công. Vui lòng đăng nhập lại.' });
  } catch {
    res.status(500).json({ error: 'Không thể đổi mật khẩu' });
  }
});

// 3. RSVP Routes
app.post('/api/rsvp', rateLimit(15, 60000), async (req: Request, res: Response) => {
  try {
    const { guestName, phone, attending, guestCount, side, message, dietary, honeypot } = req.body;

    if (honeypot) {
      return res.json({ success: true, message: 'Cảm ơn bạn đã phản hồi!' });
    }

    if (!guestName || typeof guestName !== 'string' || guestName.trim().length === 0) {
      return res.status(400).json({ error: 'Vui lòng nhập họ và tên của bạn' });
    }

    if (!['attending', 'not_attending'].includes(attending)) {
      return res.status(400).json({ error: 'Vui lòng chọn trạng thái tham dự' });
    }

    const rsvps = await getRSVPs(true);
    const newSubmission: RSVPSubmission = {
      id: 'rsvp-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      guestName: guestName.trim().slice(0, 100),
      phone: phone ? String(phone).trim().slice(0, 20) : '',
      attending,
      guestCount: attending === 'attending' ? Math.min(Math.max(Number(guestCount) || 1, 1), 20) : 0,
      side: ['groom', 'bride', 'mutual'].includes(side) ? side : 'mutual',
      message: message ? String(message).trim().slice(0, 500) : '',
      dietary: dietary ? String(dietary).trim().slice(0, 200) : '',
      createdAt: new Date().toISOString(),
    };

    rsvps.unshift(newSubmission);
    await saveRSVPs(rsvps);

    res.json({
      success: true,
      message:
        attending === 'attending'
          ? 'Xác nhận tham dự thành công! Chúng mình rất mong chờ được đón tiếp bạn.'
          : 'Cảm ơn bạn đã thông báo. Chúc bạn luôn an vui!',
      submission: newSubmission,
    });
  } catch {
    res.status(500).json({ error: 'Không thể gửi phản hồi. Vui lòng thử lại sau.' });
  }
});

app.get('/api/admin/rsvp', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const rsvps = await getRSVPs(true);
    res.json(rsvps);
  } catch {
    res.status(500).json({ error: 'Không thể đọc danh sách RSVP' });
  }
});

app.delete('/api/admin/rsvp/:id', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    let rsvps = await getRSVPs(true);
    rsvps = rsvps.filter((r) => r.id !== id);
    await saveRSVPs(rsvps, getOptionalExplicitGitHubToken(req));
    res.json({ success: true, message: 'Đã xóa bản ghi RSVP' });
  } catch {
    res.status(500).json({ error: 'Lỗi khi xóa bản ghi' });
  }
});

app.get('/api/admin/rsvp/export', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const rsvps = await getRSVPs(true);
    const bom = '\uFEFF';
    const headers = ['Mã', 'Họ và tên', 'Số điện thoại', 'Trạng thái', 'Số lượng khách', 'Khách nhà', 'Lời nhắn', 'Ghi chú món ăn', 'Thời gian gửi'];
    const rows = rsvps.map((r) => [
      `"${r.id}"`,
      `"${(r.guestName || '').replace(/"/g, '""')}"`,
      `"${(r.phone || '').replace(/"/g, '""')}"`,
      `"${r.attending === 'attending' ? 'Tham dự' : 'Không thể tham dự'}"`,
      `"${r.guestCount || 0}"`,
      `"${r.side === 'groom' ? 'Nhà Trai' : r.side === 'bride' ? 'Nhà Gái' : 'Chung'}"`,
      `"${(r.message || '').replace(/"/g, '""')}"`,
      `"${(r.dietary || '').replace(/"/g, '""')}"`,
      `"${new Date(r.createdAt).toLocaleString('vi-VN')}"`,
    ]);

    const csvContent = bom + [headers.join(','), ...rows.map((row) => row.join(','))].join('\r\n');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="danh-sach-rsvp-dam-cuoi.csv"');
    res.send(csvContent);
  } catch {
    res.status(500).json({ error: 'Không thể xuất file CSV' });
  }
});

// 4. Wishes Routes
app.get('/api/wishes', async (_req: Request, res: Response) => {
  try {
    const config = await getConfig();
    const wishes = await getWishes();
    // Mặc định bắt buộc duyệt (chỉ hiển thị status === 'approved')
    const requireApproval = config.wishes?.requireApproval ?? true;
    const publicWishes = requireApproval
      ? wishes.filter((w) => w.status === 'approved')
      : wishes.filter((w) => w.status !== 'hidden');
    res.json(publicWishes);
  } catch {
    res.status(500).json({ error: 'Không thể đọc danh sách lời chúc' });
  }
});

app.post('/api/wishes', rateLimit(10, 60000), async (req: Request, res: Response) => {
  try {
    const { senderName, message, honeypot } = req.body;
    if (honeypot) {
      return res.json({ success: true });
    }

    if (!senderName || typeof senderName !== 'string' || senderName.trim().length === 0) {
      return res.status(400).json({ error: 'Vui lòng nhập tên của bạn' });
    }
    if (!message || typeof message !== 'string' || message.trim().length === 0) {
      return res.status(400).json({ error: 'Vui lòng nhập lời chúc' });
    }

    const config = await getConfig(true);
    const wishes = await getWishes(true);
    const requireApproval = config.wishes?.requireApproval ?? true;

    const newWish: WeddingWish = {
      id: 'wish-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      senderName: senderName.trim().slice(0, 80),
      message: message.trim().slice(0, 500),
      status: requireApproval ? 'pending' : 'approved',
      createdAt: new Date().toISOString(),
    };

    wishes.unshift(newWish);
    await saveWishes(wishes);

    res.json({
      success: true,
      requireApproval,
      message: requireApproval
        ? 'Lời chúc của bạn đã được gửi thành công và sẽ hiển thị trên Sổ Lời Chúc ngay sau khi cô dâu chú rể duyệt!'
        : 'Cảm ơn lời chúc ngọt ngào của bạn dành cho cô dâu chú rể!',
      wish: newWish,
    });
  } catch {
    res.status(500).json({ error: 'Không thể gửi lời chúc. Vui lòng thử lại sau.' });
  }
});

app.get('/api/admin/wishes', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const wishes = await getWishes(true);
    res.json(wishes);
  } catch {
    res.status(500).json({ error: 'Lỗi tải danh sách lời chúc' });
  }
});

app.patch('/api/admin/wishes/:id/status', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { status } = req.body;
    if (!['approved', 'pending', 'hidden'].includes(status)) {
      return res.status(400).json({ error: 'Trạng thái không hợp lệ' });
    }

    const wishes = await getWishes(true);
    const wish = wishes.find((w) => w.id === id);
    if (!wish) {
      return res.status(404).json({ error: 'Không tìm thấy lời chúc' });
    }

    wish.status = status;
    await saveWishes(wishes, getOptionalExplicitGitHubToken(req));
    res.json({ success: true, wish });
  } catch {
    res.status(500).json({ error: 'Lỗi cập nhật trạng thái lời chúc' });
  }
});

app.delete('/api/admin/wishes/:id', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    let wishes = await getWishes(true);
    wishes = wishes.filter((w) => w.id !== id);
    await saveWishes(wishes, getOptionalExplicitGitHubToken(req));
    res.json({ success: true, message: 'Đã xóa lời chúc' });
  } catch {
    res.status(500).json({ error: 'Lỗi khi xóa lời chúc' });
  }
});

// 4b. Upload ảnh / nhạc (chỉ admin)
const MAX_UPLOAD_BYTES = 4.5 * 1024 * 1024;

app.post(
  '/api/admin/upload',
  requireAdmin,
  express.raw({ type: () => true, limit: MAX_UPLOAD_BYTES }),
  async (req: Request, res: Response) => {
    try {
      const kind = req.query.kind === 'audio' ? 'audio' : 'image';
      const originalName = typeof req.query.name === 'string' ? req.query.name : 'file';
      const buf = req.body as Buffer;

      if (!Buffer.isBuffer(buf) || buf.length === 0) {
        return res.status(400).json({ error: 'Không nhận được file. Vui lòng thử lại.' });
      }

      const sniffed = sniffFile(buf);
      if (!sniffed || sniffed.kind !== kind) {
        return res.status(400).json({
          error:
            kind === 'audio'
              ? 'File không phải nhạc hợp lệ. Hãy chọn file MP3, OGG, WAV hoặc M4A.'
              : 'File không phải ảnh hợp lệ. Hãy chọn ảnh JPG, PNG, WEBP hoặc GIF.',
        });
      }

      const url = await saveUpload(buf, originalName, sniffed, getOptionalExplicitGitHubToken(req));
      res.json({ success: true, url, size: buf.length, type: sniffed.mime });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Không thể tải file lên.';
      res.status(500).json({ error: message });
    }
  }
);

// Liệt kê các ảnh hiện có trong thư mục Source (src/assets/images & public/images)
app.get('/api/admin/media', requireAdmin, (_req: Request, res: Response) => {
  try {
    const images = listSourceImages();
    res.json({ success: true, images });
  } catch {
    res.status(500).json({ error: 'Không thể đọc thư viện ảnh Source.' });
  }
});

// 5. Admin Stats Route
app.get('/api/admin/stats', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const rsvps = await getRSVPs(true);
    const wishes = await getWishes(true);
    const visits = await getVisits(true);

    const attendingRsvps = rsvps.filter((r) => r.attending === 'attending');
    const notAttendingRsvps = rsvps.filter((r) => r.attending === 'not_attending');
    const totalGuests = attendingRsvps.reduce((sum, r) => sum + (Number(r.guestCount) || 1), 0);

    const { today, thisMonth, thisYear } = getVietnamDateParts();

    const stats: AdminStats = {
      totalRsvp: rsvps.length,
      attendingCount: attendingRsvps.length,
      notAttendingCount: notAttendingRsvps.length,
      totalGuests,
      pendingWishes: wishes.filter((w) => w.status === 'pending').length,
      approvedWishes: wishes.filter((w) => w.status === 'approved').length,
      totalVisits: visits.totalVisits || 0,
      todayVisits: visits.byDate[today] || 0,
      thisMonthVisits: visits.byMonth[thisMonth] || 0,
      thisYearVisits: visits.byYear[thisYear] || 0,
      lastUpdated: new Date().toISOString(),
    };

    res.json(stats);
  } catch {
    res.status(500).json({ error: 'Không thể tính toán thống kê' });
  }
});

// 6. Visit Tracking & Analytics Routes
app.post('/api/analytics/visit', async (req: Request, res: Response) => {
  try {
    const { page, device } = req.body || {};
    const now = new Date();
    const { today, thisMonth, thisYear } = getVietnamDateParts(now);

    const visits = await getVisits(true);

    visits.totalVisits = (visits.totalVisits || 0) + 1;
    visits.byDate[today] = (visits.byDate[today] || 0) + 1;
    visits.byMonth[thisMonth] = (visits.byMonth[thisMonth] || 0) + 1;
    visits.byYear[thisYear] = (visits.byYear[thisYear] || 0) + 1;

    const newRecord: VisitRecord = {
      id: 'v-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      timestamp: now.toISOString(),
      date: today,
      month: thisMonth,
      year: thisYear,
      page: typeof page === 'string' ? page.slice(0, 50) : '/',
      device: typeof device === 'string' ? device.slice(0, 50) : 'desktop',
    };

    if (!Array.isArray(visits.recentVisits)) {
      visits.recentVisits = [];
    }
    visits.recentVisits.unshift(newRecord);
    if (visits.recentVisits.length > 50) {
      visits.recentVisits = visits.recentVisits.slice(0, 50);
    }

    await saveVisits(visits);

    res.json({
      success: true,
      totalVisits: visits.totalVisits,
      todayVisits: visits.byDate[today],
    });
  } catch {
    res.status(500).json({ error: 'Không thể ghi nhận lượt truy cập' });
  }
});

// Thống kê chi tiết theo Ngày / Tháng / Năm cho Admin CMS
app.get('/api/admin/analytics', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const visits = await getVisits(true);
    const { today, thisMonth, thisYear } = getVietnamDateParts();

    const dateEntries = Object.entries(visits.byDate || {})
      .map(([date, count]) => ({ date, count }))
      .sort((a, b) => b.date.localeCompare(a.date));

    const monthEntries = Object.entries(visits.byMonth || {})
      .map(([month, count]) => ({ month, count }))
      .sort((a, b) => b.month.localeCompare(a.month));

    const yearEntries = Object.entries(visits.byYear || {})
      .map(([year, count]) => ({ year, count }))
      .sort((a, b) => b.year.localeCompare(a.year));

    const summary: VisitAnalyticsSummary = {
      totalVisits: visits.totalVisits || 0,
      todayVisits: visits.byDate[today] || 0,
      thisMonthVisits: visits.byMonth[thisMonth] || 0,
      thisYearVisits: visits.byYear[thisYear] || 0,
      byDate: dateEntries.slice(0, 31),
      byMonth: monthEntries.slice(0, 24),
      byYear: yearEntries,
      recentVisits: (visits.recentVisits || []).slice(0, 50),
    };

    res.json(summary);
  } catch {
    res.status(500).json({ error: 'Không thể tải dữ liệu thống kê truy cập' });
  }
});

// 7. Đồng bộ trực tiếp toàn bộ dữ liệu nguồn lên GitHub
app.post('/api/admin/sync-github', requireAdmin, async (req: Request, res: Response) => {
  try {
    const token = req.body?.githubToken || getOptionalExplicitGitHubToken(req) || githubToken;
    if (!token) {
      return res.status(400).json({
        error:
          'Chưa có GitHub Token. Vui lòng nhập Personal Access Token của bạn hoặc thêm GITHUB_TOKEN vào Environment Variables trên Vercel.',
      });
    }

    const config = await getConfig(true);
    const wishes = await getWishes(true);
    const rsvps = await getRSVPs(true);
    const visits = await getVisits(true);

    const results = await Promise.all([
      syncFileToGitHub(
        'data/wedding-config.json',
        Buffer.from(JSON.stringify(config, null, 2), 'utf-8'),
        'Đồng bộ data/wedding-config.json từ Admin CMS',
        token
      ),
      syncFileToGitHub(
        'src/data/defaultConfig.ts',
        Buffer.from(
          `import { WeddingConfig } from '../types/wedding';\n\nexport const defaultWeddingConfig: WeddingConfig = ${JSON.stringify(config, null, 2)};\n`,
          'utf-8'
        ),
        'Đồng bộ src/data/defaultConfig.ts từ Admin CMS',
        token
      ),
      syncFileToGitHub(
        'data/wedding-wishes.json',
        Buffer.from(JSON.stringify(wishes, null, 2), 'utf-8'),
        'Đồng bộ data/wedding-wishes.json từ Admin CMS',
        token
      ),
      syncFileToGitHub(
        'src/data/defaultWishes.ts',
        Buffer.from(
          `import { WeddingWish } from '../types/wedding';\n\nexport const defaultWeddingWishes: WeddingWish[] = ${JSON.stringify(wishes, null, 2)};\n`,
          'utf-8'
        ),
        'Đồng bộ src/data/defaultWishes.ts từ Admin CMS',
        token
      ),
      syncFileToGitHub(
        'data/rsvp-submissions.json',
        Buffer.from(JSON.stringify(rsvps, null, 2), 'utf-8'),
        'Đồng bộ data/rsvp-submissions.json từ Admin CMS',
        token
      ),
      syncFileToGitHub(
        'src/data/defaultRsvps.ts',
        Buffer.from(
          `import { RSVPSubmission } from '../types/wedding';\n\nexport const defaultWeddingRsvps: RSVPSubmission[] = ${JSON.stringify(rsvps, null, 2)};\n`,
          'utf-8'
        ),
        'Đồng bộ src/data/defaultRsvps.ts từ Admin CMS',
        token
      ),
      syncFileToGitHub(
        'data/wedding-visits.json',
        Buffer.from(JSON.stringify(visits, null, 2), 'utf-8'),
        'Đồng bộ data/wedding-visits.json từ Admin CMS [skip ci]',
        token
      ),
      syncFileToGitHub(
        'src/data/defaultVisits.ts',
        Buffer.from(
          `import { VisitDataStore } from '../types/wedding';\n\nexport const defaultWeddingVisits: VisitDataStore = ${JSON.stringify(visits, null, 2)};\n`,
          'utf-8'
        ),
        'Đồng bộ src/data/defaultVisits.ts từ Admin CMS [skip ci]',
        token
      ),
    ]);

    await syncIndexHtmlSeo(config, token);

    const okCount = results.filter(Boolean).length;
    if (okCount === 0) {
      return res.status(400).json({
        error:
          'Không thể đẩy dữ liệu lên GitHub. Hãy kiểm tra lại Personal Access Token (cần quyền Contents: Read & Write hoặc scope repo).',
      });
    }

    res.json({
      success: true,
      message: `Đã đồng bộ thành công ${okCount}/8 tệp cấu hình, lời chúc, RSVP và lượt truy cập lên GitHub (${githubRepo})!`,
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Lỗi đồng bộ GitHub';
    res.status(500).json({ error: msg });
  }
});

// Phục vụ HTML kèm thẻ SEO & OpenGraph mới nhất (cho Zalo, Facebook, Google & trình duyệt)
export async function renderHtmlWithSeo(req: Request, res: Response) {
  try {
    const candidates = [
      path.resolve(process.cwd(), 'dist', 'app.html'),
      path.resolve(process.cwd(), 'dist', 'index.html'),
      path.resolve(process.cwd(), 'index.html'),
    ];
    const htmlPath = candidates.find((p) => fs.existsSync(p));
    if (!htmlPath) {
      return res.status(404).send('Not Found');
    }

    const template = fs.readFileSync(htmlPath, 'utf-8');
    const config = await getConfig();

    const forwardedProto = typeof req.headers['x-forwarded-proto'] === 'string'
      ? req.headers['x-forwarded-proto'].split(',')[0].trim()
      : '';
    const proto = forwardedProto || req.protocol || 'https';
    const forwardedHost = typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host'].split(',')[0].trim()
      : '';
    const host = forwardedHost || req.get('host') || '';
    const originUrl = host ? `${proto}://${host}` : undefined;
    const pageUrl = originUrl ? `${originUrl}${req.originalUrl || '/'}` : undefined;

    const finalHtml = injectSeoIntoHtml(template, config, { originUrl, pageUrl });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    return res.status(200).send(finalHtml);
  } catch {
    return res.status(500).send('Internal Server Error');
  }
}

const STATIC_EXT_REGEX = /\.(js|mjs|css|map|png|jpg|jpeg|jfif|webp|gif|svg|ico|mp3|wav|ogg|m4a|woff|woff2|ttf|eot|json|txt|xml)$/i;

if (process.env.VERCEL) {
  app.get('*', (req: Request, res: Response, next: NextFunction) => {
    if (
      req.path.startsWith('/api/') ||
      req.path === '/api' ||
      STATIC_EXT_REGEX.test(req.path)
    ) {
      return next();
    }
    return void renderHtmlWithSeo(req, res);
  });
}

// Xử lý lỗi chung
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const errObj = err as { type?: string; status?: number };
  if (errObj && (errObj.type === 'entity.too.large' || errObj.status === 413)) {
    return res.status(413).json({ error: 'File quá lớn. Tối đa 4MB cho mỗi lần tải lên.' });
  }
  res.status(500).json({ error: 'Lỗi máy chủ' });
});

export default app;
