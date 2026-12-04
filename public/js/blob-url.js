// الصور المحفوظة نصاً (data:…;base64) تُحوَّل مرة واحدة إلى رابط blob: قصير.
// الشاشة تُرسم بـ innerHTML مع كل لمسة: بدون هذا يُعاد تحليل ميغابايتات من base64 (صور الأصناف والشعار)
// في كل رسم، فيثقل البيع على الأجهزة الضعيفة. الرابط يبقى ما بقيت الصفحة، ويُحرَّر عند تغيّر الصورة.
const urls = new Map(); // المفتاح → {v, url}

export function blobUrl(key, v, src) {
  if (typeof src !== 'string' || !src.startsWith('data:') || typeof URL === 'undefined' || !URL.createObjectURL || typeof atob === 'undefined') return src;
  const hit = urls.get(key);
  if (hit && hit.v === v) return hit.url;
  try {
    const comma = src.indexOf(',');
    const type = /^data:([^;,]+)/.exec(src)?.[1] ?? 'application/octet-stream';
    const bin = atob(src.slice(comma + 1));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes], { type }));
    if (hit) URL.revokeObjectURL(hit.url);
    urls.set(key, { v, url });
    return url;
  } catch { return src; }
}
