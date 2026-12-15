/**
 * Tiện ích chuẩn hóa & trích xuất liên kết Google Maps (Iframe Embed & Directions URL)
 * dùng chung cho cả Frontend, Admin CMS và Backend.
 */

export function isSafeHttpUrl(url?: string): url is string {
  if (!url || typeof url !== 'string') return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Nếu người dùng dán cả thẻ <iframe src="..."></iframe> từ Google Maps,
 * tự động trích xuất giá trị thuộc tính src="..." bên trong.
 */
export function extractIframeSrc(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';

  // Khớp src="..." hoặc src='...'
  const srcMatch = trimmed.match(/<iframe\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
  if (srcMatch) {
    const extracted = (srcMatch[1] || srcMatch[2] || srcMatch[3] || '').trim();
    return extracted.replace(/&amp;/g, '&');
  }

  return trimmed.replace(/&amp;/g, '&');
}

/**
 * Trích xuất tọa độ (lat, lng) từ URL Google Maps thông thường hoặc URL embed (?pb=...)
 */
export function extractCoordsFromGoogleMapsUrl(
  url: string
): { lat: string; lng: string } | null {
  if (!url) return null;

  // 1. Tọa độ ghim chính xác trong /maps/place/.../data=...!3dLAT!4dLNG
  const pinMatch = url.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
  if (pinMatch) {
    return { lat: pinMatch[1], lng: pinMatch[2] };
  }

  // 2. Tọa độ trong chuỗi embed ?pb=... (!2dLNG!3dLAT)
  const pbMatch = url.match(/!2d(-?\d+(?:\.\d+)?)!3d(-?\d+(?:\.\d+)?)/);
  if (pbMatch) {
    return { lat: pbMatch[2], lng: pbMatch[1] };
  }

  // 3. Tọa độ viewport @LAT,LNG
  const atMatch = url.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (atMatch) {
    return { lat: atMatch[1], lng: atMatch[2] };
  }

  // 4. Tham số ?q=LAT,LNG hoặc ?query=LAT,LNG hoặc ?ll=LAT,LNG
  try {
    const parsed = new URL(url);
    const q =
      parsed.searchParams.get('q') ||
      parsed.searchParams.get('query') ||
      parsed.searchParams.get('ll') ||
      parsed.searchParams.get('destination');
    if (q) {
      const coordOnly = q.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
      if (coordOnly) {
        return { lat: coordOnly[1], lng: coordOnly[2] };
      }
    }
  } catch {
    // Ignore parse error
  }

  return null;
}

/**
 * Kiểm tra xem URL có phải link rút gọn Google Maps (maps.app.goo.gl hoặc goo.gl/maps) hay không
 */
export function isShortGoogleMapsUrl(raw?: string): boolean {
  const cleaned = extractIframeSrc(raw);
  if (!isSafeHttpUrl(cleaned)) return false;
  try {
    const parsed = new URL(cleaned);
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'maps.app.goo.gl' ||
      (host === 'goo.gl' && parsed.pathname.startsWith('/maps'))
    );
  } catch {
    return false;
  }
}

/**
 * Chuẩn hóa giá trị nhập vào ô "URL Google Maps Embed (Iframe)".
 * - Tự động tách URL từ <iframe src="..."></iframe>
 * - Giữ nguyên nếu đã là URL /maps/embed hoặc đã có output=embed
 * - Chuyển đổi URL google.com/maps/place/... hoặc search sang dạng output=embed để iframe hiển thị được
 * - Trả về '' nếu là link rút gọn maps.app.goo.gl (cần server resolve) hoặc URL không hợp lệ
 */
export function normalizeMapEmbedUrl(raw?: string): string {
  const cleaned = extractIframeSrc(raw);
  if (!isSafeHttpUrl(cleaned)) return '';

  try {
    const parsed = new URL(cleaned);
    const host = parsed.hostname.toLowerCase();
    const isGoogleMapsHost =
      host === 'www.google.com' ||
      host === 'google.com' ||
      host === 'maps.google.com' ||
      host.startsWith('www.google.') ||
      host.startsWith('maps.google.');

    // Link rút gọn không thể nhúng trực tiếp vào <iframe>
    if (isShortGoogleMapsUrl(cleaned)) {
      return '';
    }

    // Nếu đã là link /maps/embed hoặc đã có output=embed thì giữ nguyên
    if (
      parsed.pathname.includes('/maps/embed') ||
      parsed.searchParams.get('output') === 'embed'
    ) {
      return cleaned;
    }

    // Nếu là link Google Maps thường (ví dụ /maps/place/..., /maps/search/..., ?q=...)
    if (isGoogleMapsHost) {
      const coords = extractCoordsFromGoogleMapsUrl(cleaned);
      if (coords) {
        return `https://maps.google.com/maps?q=${coords.lat},${coords.lng}&t=&z=17&ie=UTF8&iwloc=&output=embed`;
      }

      const placeMatch = parsed.pathname.match(/\/maps\/place\/([^/]+)/);
      if (placeMatch?.[1]) {
        const placeName = decodeURIComponent(placeMatch[1].replace(/\+/g, ' '));
        return `https://maps.google.com/maps?q=${encodeURIComponent(placeName)}&t=&z=16&ie=UTF8&iwloc=&output=embed`;
      }

      const q = parsed.searchParams.get('q') || parsed.searchParams.get('query');
      if (q) {
        return `https://maps.google.com/maps?q=${encodeURIComponent(q)}&t=&z=16&ie=UTF8&iwloc=&output=embed`;
      }
    }

    return cleaned;
  } catch {
    return '';
  }
}

/**
 * Chuẩn hóa URL "Đường dẫn chỉ đường (Google Maps Link)".
 * - Tự động tách URL nếu lỡ dán cả thẻ <iframe ...>
 * - Nếu lỡ dán URL /maps/embed?pb=... thì tự chuyển sang link mở Google Maps / tọa độ chuẩn để bấm chỉ đường không bị lỗi
 */
export function normalizeDirectionsUrl(raw?: string): string {
  const cleaned = extractIframeSrc(raw);
  if (!isSafeHttpUrl(cleaned)) return '';

  try {
    const parsed = new URL(cleaned);
    // Nếu người dùng lỡ dán link /maps/embed vào ô chỉ đường -> chuyển sang link Google Maps mở ứng dụng bản đồ
    if (parsed.pathname.includes('/maps/embed') || parsed.searchParams.get('output') === 'embed') {
      const coords = extractCoordsFromGoogleMapsUrl(cleaned);
      if (coords) {
        return `https://www.google.com/maps/search/?api=1&query=${coords.lat},${coords.lng}`;
      }
      const q = parsed.searchParams.get('q');
      if (q) {
        return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
      }
    }

    return cleaned;
  } catch {
    return '';
  }
}

/**
 * Tạo link chỉ đường dự phòng từ URL embed hoặc địa chỉ nếu directionsUrl trống/lỗi
 */
export function buildFallbackDirectionsUrl(embedUrl?: string, venueAddress?: string): string {
  const cleanedEmbed = extractIframeSrc(embedUrl);
  if (cleanedEmbed) {
    const coords = extractCoordsFromGoogleMapsUrl(cleanedEmbed);
    if (coords) {
      return `https://www.google.com/maps/search/?api=1&query=${coords.lat},${coords.lng}`;
    }
  }
  if (venueAddress && venueAddress.trim()) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(venueAddress.trim())}`;
  }
  return '';
}
