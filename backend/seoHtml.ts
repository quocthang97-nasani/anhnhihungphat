import { WeddingConfig } from '../src/types/wedding.js';

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function resolveSeoImageUrl(imageUrl: string, originUrl?: string): string {
  const trimmed = (imageUrl || '').trim();
  if (!trimmed) {
    return originUrl ? `${originUrl}/og-image.jpg` : '/og-image.jpg';
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  const normalizedPath = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return originUrl ? `${originUrl}${normalizedPath}` : normalizedPath;
}

function upsertMetaTag(
  html: string,
  attrName: 'name' | 'property',
  attrValue: string,
  content: string
): string {
  const escapedContent = escapeHtmlAttr(content);
  const regex = new RegExp(
    `<meta\\s+[^>]*${attrName}=["']${attrValue}["'][^>]*>`,
    'i'
  );
  const newTag = `<meta ${attrName}="${attrValue}" content="${escapedContent}" />`;
  if (regex.test(html)) {
    return html.replace(regex, newTag);
  }
  return html.replace('</head>', `    ${newTag}\n  </head>`);
}

export function injectSeoIntoHtml(
  html: string,
  config: Partial<WeddingConfig> | null | undefined,
  options?: { originUrl?: string; pageUrl?: string }
): string {
  const seo = config?.seo;
  const pageTitle =
    seo?.pageTitle?.trim() || 'Hùng Phát & Anh Nhi · Thiệp Cưới Online';
  const metaDescription =
    seo?.metaDescription?.trim() ||
    seo?.socialDescription?.trim() ||
    'Trân trọng kính mời bạn đến chung vui trong ngày cưới của Hùng Phát và Anh Nhi.';
  const socialTitle = seo?.socialTitle?.trim() || pageTitle;
  const socialDescription =
    seo?.socialDescription?.trim() || metaDescription;
  const socialImage = resolveSeoImageUrl(
    seo?.socialImageUrl || '/og-image.jpg',
    options?.originUrl
  );

  let updated = html;

  if (/<title>[\s\S]*?<\/title>/i.test(updated)) {
    updated = updated.replace(
      /<title>[\s\S]*?<\/title>/i,
      `<title>${escapeHtmlText(pageTitle)}</title>`
    );
  } else {
    updated = updated.replace(
      '</head>',
      `    <title>${escapeHtmlText(pageTitle)}</title>\n  </head>`
    );
  }

  updated = upsertMetaTag(updated, 'name', 'description', metaDescription);
  updated = upsertMetaTag(updated, 'property', 'og:title', socialTitle);
  updated = upsertMetaTag(updated, 'property', 'og:description', socialDescription);
  updated = upsertMetaTag(updated, 'property', 'og:image', socialImage);
  if (options?.pageUrl) {
    updated = upsertMetaTag(updated, 'property', 'og:url', options.pageUrl);
  }
  updated = upsertMetaTag(updated, 'name', 'twitter:title', socialTitle);
  updated = upsertMetaTag(updated, 'name', 'twitter:description', socialDescription);
  updated = upsertMetaTag(updated, 'name', 'twitter:image', socialImage);

  return updated;
}
