'use strict';
// 视频封面：ffmpeg 从第一个视频抽一帧，缓存到 data/covers/<key>.jpg
// ffmpeg 走 ffmpeg-static（本地已放好二进制；Docker 构建时 npm install 自动下载 linux 版）
const { spawn } = require('child_process');
const fsp = require('fs/promises');
const path = require('path');
const store = require('./store');

let ffmpegPath = null;
try { ffmpegPath = require('ffmpeg-static'); } catch (e) { /* 没装就跳过抽帧 */ }

const VIDEO_EXTS = ['mp4', 'mkv', 'avi', 'mov', 'wmv', 'flv', 'webm', 'm4v', 'ts', 'mpg', 'mpeg'];
const AUDIO_EXTS = ['mp3', 'flac', 'm4a', 'aac', 'ogg', 'wma'];

async function exists(p) {
  try { await fsp.access(p); return true; } catch (e) { return false; }
}

async function extract(input, out, args) {
  return new Promise(resolve => {
    // -q:v 5 质量/体积平衡；30 秒超时防止坏文件卡死
    const p = spawn(ffmpegPath, [...args, '-i', input, '-frames:v', '1', '-q:v', '5', '-y', out],
      { stdio: 'ignore', windowsHide: true });
    const t = setTimeout(() => { try { p.kill(); } catch (e) {} resolve(false); }, 30000);
    p.on('error', () => { clearTimeout(t); resolve(false); });
    p.on('close', code => { clearTimeout(t); resolve(code === 0); });
  });
}

// key：作品哈希标识；dir：作品目录。成功返回封面路径，失败返回 null
// 优先抽视频首帧（-ss 5 跳过片头黑屏），没有视频再抽音频内嵌专辑图；第一层都没有则往下钻一层（最多 3 个子文件夹）
async function ensureVideoCover(key, dir, depth = 0) {
  if (!ffmpegPath || !(await exists(ffmpegPath))) return null;
  const out = path.join(store.COVER_DIR, key + '.jpg');
  if (await exists(out)) return out; // 已抽过，直接用缓存
  let ents;
  try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch (e) { return null; }
  const byExt = list => ents
    .filter(e => e.isFile() && list.includes(path.extname(e.name).slice(1).toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  for (const v of byExt(VIDEO_EXTS).slice(0, 3)) {
    if (await extract(path.join(dir, v.name), out, ['-ss', '5'])) return out;
  }
  for (const a of byExt(AUDIO_EXTS).slice(0, 2)) { // 音频：内嵌封面图（? 表示没有视频流也不报错）
    if (await extract(path.join(dir, a.name), out, ['-map', '0:v:0?'])) return out;
  }
  if (depth < 1) {
    const dirs = ents.filter(e => e.isDirectory() && !e.name.startsWith('.'))
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    for (const d of dirs.slice(0, 3)) {
      if (await ensureVideoCover(key, path.join(dir, d.name), depth + 1)) return out;
    }
  }
  return null;
}

module.exports = { ensureVideoCover };
