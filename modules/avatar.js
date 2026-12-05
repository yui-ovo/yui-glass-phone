// Raster validation/re-encoding adapted from yui-pocket readDecoration.
import { validateAvatarUrl } from './contacts.js';
function photoType(bytes) {
  const ascii = (start, end) => String.fromCharCode(...bytes.slice(start, end));
  if (bytes[0] === 137 && ascii(1, 4) === 'PNG') return 'image/png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (['GIF87a', 'GIF89a'].includes(ascii(0, 6))) return 'image/gif';
  if (ascii(4, 8) === 'ftyp') {
    const brands = [ascii(8, 12)];
    const boxEnd = Math.min(bytes.length, new DataView(bytes.buffer).getUint32(0));
    for (let i = 16; i + 4 <= boxEnd; i += 4) brands.push(ascii(i, i + 4));
    if (brands.some(b => ['avif', 'avis'].includes(b))) return 'image/avif';
    if (brands.some(b => ['heic', 'heix', 'hevc', 'hevx'].includes(b))) return 'image/heic';
    if (brands.some(b => ['mif1', 'msf1'].includes(b))) return 'image/heif';
  }
}
export async function readAvatar(file, document) {
  if (!file.size) throw Error('选中的照片是空文件，请重新选择');
  if (file.size > 32 * 1024 * 1024) throw Error('这张原图超过 32 MB，请选较小的照片');
  const bytes = new Uint8Array(await file.slice(0, 128).arrayBuffer());
  const type = photoType(bytes);
  if (!type) throw Error('无法识别这张图片，请选择 JPG、PNG、WebP、GIF 或设备支持的 HEIC、AVIF 照片');
  const url = URL.createObjectURL(file.slice(0, file.size, type));
  try {
    const image = document.createElement('img'); image.src = url;
    try { await image.decode(); }
    catch { throw Error('当前设备无法解码这张照片，请选择 JPG 或 PNG，也可以使用照片的截图'); }
    const { naturalWidth: width, naturalHeight: height } = image;
    if (!width || !height || width * height > 64_000_000) throw Error('图片尺寸无效或超过 6400 万像素，请选较小的照片');
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d'); if (!ctx) throw Error('当前浏览器无法处理图片');
    for (const edge of [512, 384, 256]) {
      const scale = Math.min(1, edge / Math.max(width, height));
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const result = canvas.toDataURL('image/webp', .86);
      if (result.length <= 380000 && /^data:image\/(png|jpeg|webp);base64,/.test(result)) return result;
    }
    throw Error('头像压缩失败，请换一张图片');
  } finally { URL.revokeObjectURL(url); }
}
export function loadAvatarUrl(value, document, signal) {
  const url = validateAvatarUrl(value);
  return new Promise((resolve, reject) => {
    const image = document.createElement('img'); image.referrerPolicy = 'no-referrer';
    const finish = (error) => { clearTimeout(timer); signal.removeEventListener('abort', abort); image.onload = image.onerror = null; if (error) { image.removeAttribute('src'); reject(error); } else resolve(url); };
    const abort = () => finish(Error('图片操作已取消'));
    const timer = setTimeout(() => finish(Error('图片加载超时，保留原头像')), 15000);
    image.onload = () => finish(!image.naturalWidth || image.naturalWidth > 4096 || image.naturalHeight > 4096 ? Error('图片尺寸请不超过 4096×4096') : null);
    image.onerror = () => finish(Error('图片加载失败，保留原头像'));
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort(); else image.src = url;
  });
}
