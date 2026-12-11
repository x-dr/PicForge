const { budget, marks, clamp } = require('./core');
const call = (fn, options) => new Promise((resolve, reject) => fn({ ...options, success: resolve, fail: reject }));
const fs = () => wx.getFileSystemManager();
const errorText = (e) => e && (e.message || e.errMsg) || '操作失败';
async function inspect(path, size) {
  if (!Number.isFinite(size) || size <= 0 || size > 20 * 1024 * 1024) throw Error('单张图片必须小于或等于 20 MiB');
  const file = await call(fs().readFile.bind(fs()), { filePath: path });
  require('./core').detect(file.data);
  const info = await call(wx.getImageInfo, { src: path });
  if (!Number.isInteger(info.width) || !Number.isInteger(info.height) || info.width < 1 || info.height < 1 || info.width > 8192 || info.height > 8192 || info.width * info.height > 12000000) throw Error('原图超过像素预算');
  // EXIF orientation is not guaranteed to agree across WeChat canvas implementations.
  if (info.orientation && info.orientation !== 'up') throw Error('请先在相册中校正照片方向并另存，再导入');
  return { path, size, width: info.width, height: info.height };
}
function load(canvas, img) {
  return new Promise((resolve, reject) => {
    const image = canvas.createImage();
    image.onload = () => {
      if (image.width !== img.width || image.height !== img.height) reject(Error('图片解码尺寸与预检不一致'));
      else resolve(image);
    };
    image.onerror = () => reject(Error('图片解码失败'));
    image.src = img.path;
  });
}
async function render(canvas, plan, settings, watermark, check) {
  const logo = watermark && watermark.kind === 'image' ? watermark.logo : null;
  budget(plan.width, plan.height, plan.placements.map(p => p.img), logo);
  if (watermark && watermark.kind === 'image' && !logo) throw Error('请选择 Logo');
  if (watermark && watermark.kind === 'text' && !watermark.text.trim()) throw Error('请输入水印文字');
  canvas.width = plan.width;
  canvas.height = plan.height;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw Error('Canvas 2D 不可用');
    if (settings.format === 'jpg' || (settings.mode === 'stitch' && !settings.transparent)) {
      ctx.fillStyle = settings.background;
      ctx.fillRect(0, 0, plan.width, plan.height);
    }
    for (const p of plan.placements) {
      check();
      const image = await load(canvas, p.img);
      check();
      ctx.save();
      try {
        const [x,y,w,h] = p.dst;
        if (p.rotation || p.flipX || p.flipY) {
          ctx.translate(plan.width / 2, plan.height / 2);
          ctx.rotate((p.rotation || 0) * Math.PI / 180);
          ctx.scale(p.flipX ? -1 : 1, p.flipY ? -1 : 1);
          ctx.drawImage(image, ...p.src, -w / 2, -h / 2, w, h);
        } else ctx.drawImage(image, ...p.src, x, y, w, h);
      } finally { ctx.restore(); }
    }
    if (watermark) {
      check();
      const px = Math.max(1, Math.min(plan.width, plan.height) * clamp(watermark.markSize, 1, 60, 5) / 100);
      const image = logo ? await load(canvas, logo) : null;
      check();
      ctx.font = px + 'px sans-serif';
      const mw = image ? px : Math.max(1, ctx.measureText(watermark.text).width);
      const mh = image ? px * logo.height / logo.width : px * 1.25;
      const g = marks(plan.width, plan.height, mw, mh, watermark);
      ctx.globalAlpha = clamp(watermark.opacity, 0, 100, 60) / 100;
      ctx.fillStyle = watermark.color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const [x,y] of g.centers) {
        ctx.save();
        ctx.translate(x,y);
        ctx.rotate(g.angle);
        ctx.scale(g.scale,g.scale);
        if (image) ctx.drawImage(image,-mw/2,-mh/2,mw,mh);
        else ctx.fillText(watermark.text,0,0);
        ctx.restore();
      }
    }
    check();
    const out = await call(wx.canvasToTempFilePath, {
      canvas, x: 0, y: 0, width: plan.width, height: plan.height,
      destWidth: plan.width, destHeight: plan.height, fileType: settings.format,
      quality: clamp(settings.quality, 1, 100, 85) / 100
    });
    try {
      check();
      const info = await call(wx.getImageInfo, { src: out.tempFilePath });
      const stat = await call(fs().stat.bind(fs()), { path: out.tempFilePath });
      check();
      if (info.width !== plan.width || info.height !== plan.height) throw Error('输出尺寸校验失败');
      const kind = String(info.type || '').toLowerCase();
      if (settings.format === 'jpg' ? !['jpeg','jpg'].includes(kind) : kind !== 'png') throw Error('输出格式校验失败');
      return { path: out.tempFilePath, width: info.width, height: info.height, size: stat.stats.size };
    } catch (e) { discard(out.tempFilePath); throw e; }
  } finally { canvas.width = 1; canvas.height = 1; }
}
function discard(path) { if (path) fs().unlink({ filePath: path, fail() {} }); }
module.exports = { call, inspect, render, discard, errorText };
