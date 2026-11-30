/**
 * Helper Konversi & Pengunduh Media Sosial Otomatis (Khusus Konten Video)
 * Mendukung TikTok Video (No Watermark), Instagram Reels/Video,
 * Facebook Video/Reels, dan YouTube Shorts/Videos.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const {
  AttachmentBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} = require('discord.js');
const { ttdl, igdl, fbdown, youtube, aio } = require('btch-downloader');

/**
 * Hitung batas maksimal upload file Discord berdasarkan Boost Tier server
 * Server biasa (Tier 0 & Tier 1) batas maksimal Discord adalah 10 MB!
 */
function getGuildMaxUploadBytes(guild) {
  const tier = guild?.premiumTier || 0;
  if (tier >= 3) return 95 * 1024 * 1024; // 95 MB
  if (tier === 2) return 48 * 1024 * 1024; // 48 MB
  return Math.floor(9.5 * 1024 * 1024);   // 9.5 MB aman untuk limit 10 MB Discord
}

const PLATFORM_INFO = {
  tiktok: {
    name: 'TikTok',
    channelKeyword: 'tiktok-convert',
    icon: '🎵',
    color: 0xFE2C55,
  },
  instagram: {
    name: 'Instagram',
    channelKeyword: 'instagram-convert',
    icon: '📸',
    color: 0xE1306C,
  },
  facebook: {
    name: 'Facebook',
    channelKeyword: 'facebook-convert',
    icon: '📘',
    color: 0x1877F2,
  },
  youtube: {
    name: 'YouTube',
    channelKeyword: 'youtube-convert',
    icon: '▶️',
    color: 0xFF0000,
  },
};

/**
 * Ekstrak URL dari pesan teks
 */
function extractUrls(text) {
  if (!text) return [];
  const urlRegex = /(https?:\/\/[^\s<>]+)/gi;
  const matches = text.match(urlRegex) || [];
  return matches.map((u) => u.replace(/[),;.]+$/, ''));
}

/**
 * Deteksi platform dari URL
 */
function detectPlatform(url) {
  if (!url) return null;
  const u = url.toLowerCase();
  if (u.includes('tiktok.com')) return 'tiktok';
  if (u.includes('instagram.com') || u.includes('instagr.am')) return 'instagram';
  if (u.includes('facebook.com') || u.includes('fb.watch') || u.includes('fb.com')) return 'facebook';
  if (u.includes('youtube.com') || u.includes('youtu.be')) return 'youtube';
  return null;
}

/**
 * Cek platform apa yang diharapkan oleh channel berdasarkan namanya
 */
function getExpectedPlatform(channelName) {
  if (!channelName) return null;
  const name = channelName.toLowerCase();
  if (name.includes('tiktok-convert')) return 'tiktok';
  if (name.includes('instagram-convert')) return 'instagram';
  if (name.includes('facebook-convert')) return 'facebook';
  if (name.includes('youtube-convert')) return 'youtube';
  return null;
}

function isConvertChannel(channelName) {
  return Boolean(getExpectedPlatform(channelName));
}

/**
 * Cek apakah URL media adalah gambar statis (bukan video / proxy token video)
 */
function isStaticImageUrl(urlStr, itemType = '') {
  const t = String(itemType || '').toLowerCase();
  if (t === 'image' || t === 'photo' || t === 'jpg' || t === 'png') return true;
  if (t === 'video' || t === 'mp4') return false;

  const u = String(urlStr || '').toLowerCase();
  // Jika URL memakai JWT token (fastdl.muscdn.app / snapcdn.app), cek isi payload JWT jika ada
  const tokenMatch = u.match(/[?&]token=([a-z0-9_-]+\.[a-z0-9_-]+)/i);
  if (tokenMatch) {
    try {
      const payloadJson = JSON.parse(Buffer.from(tokenMatch[1].split('.')[1], 'base64').toString('utf8'));
      const innerType = String(payloadJson?.type || '').toLowerCase();
      const innerUrl = String(payloadJson?.url || '').toLowerCase();
      if (innerType === 'image' || innerType === 'photo') return true;
      if (innerType === 'video' || innerUrl.includes('.mp4')) return false;
    } catch (_) {}
  }

  return /\.(jpg|jpeg|png|webp|heic)(\?|$)/i.test(u) && !u.includes('.mp4');
}

/**
 * Helper untuk mengunduh buffer dari URL dengan batas timeout & batas ukuran maksimum
 */
async function fetchMediaBuffer(url, maxBytes, timeoutMs = 40000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      },
    });
    clearTimeout(timer);

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: Gagal mengunduh file media`);
    }

    const contentLength = Number(res.headers.get('content-length') || 0);
    if (maxBytes && contentLength > maxBytes) {
      await res.body?.cancel?.().catch(() => {});
      return { tooLarge: true, size: contentLength, buffer: null };
    }

    const arrayBuffer = await res.arrayBuffer();
    const buf = Buffer.from(arrayBuffer);
    if (maxBytes && buf.length > maxBytes) {
      return { tooLarge: true, size: buf.length, buffer: null };
    }
    return { tooLarge: false, size: buf.length, buffer: buf };
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

/**
 * Konversi & Download TikTok (Khusus Video No Watermark)
 * Prioritas 1: TikWM (ukuran ringan ~2-6 MB H.264 sehingga langsung bisa di-upload ke chat Discord <10MB)
 * Prioritas 2: Siputzx API v1 & v2 (SD diprioritaskan agar muat limit upload Discord)
 * Prioritas 3: btch-downloader ttdl
 */
async function convertTikTok(url) {
  // 1. Mesin Utama: TikWM API publik (No Watermark, ringan & cepat untuk upload Discord)
  try {
    const tikRes = await fetch(`https://www.tikwm.com/api/?url=${encodeURIComponent(url)}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
      signal: AbortSignal.timeout(12000),
    });
    if (tikRes.ok) {
      const json = await tikRes.json();
      const data = json?.data;
      if (data) {
        if (Array.isArray(data.images) && data.images.length > 0 && !data.play) {
          return { success: false, isPhotoOnly: true };
        }
        const playUrl = data.play || data.wmplay;
        const hdUrl = data.hdplay
          ? (data.hdplay.startsWith('http') ? data.hdplay : `https://www.tikwm.com${data.hdplay}`)
          : null;
        if (playUrl) {
          const fullPlayUrl = playUrl.startsWith('http') ? playUrl : `https://www.tikwm.com${playUrl}`;
          return {
            success: true,
            type: 'video',
            title: data.title || 'TikTok Video',
            author: data.author?.nickname || data.author?.unique_id || 'TikTok',
            videoUrl: fullPlayUrl,
            fallbackVideoUrl: hdUrl,
            thumbnail: data.cover || '',
            quality: 'HD No Watermark',
          };
        }
      }
    }
  } catch (e) {
    console.warn('[CONVERT TIKTOK] TikWM gagal, mencoba Siputzx v1:', e.message);
  }

  // 2. Fallback: Siputzx API (/api/d/tiktok) — utamakan SD dulu agar muat batas 10MB Discord!
  try {
    const res = await fetch(`https://api.siputzx.my.id/api/d/tiktok?url=${encodeURIComponent(url)}`, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) {
      const json = await res.json();
      const d = json?.data;
      if (json?.status && d) {
        if (d.type === 'photo' || d.type === 'image' || (Array.isArray(d.images) && d.images.length > 0 && !d.video)) {
          return { success: false, isPhotoOnly: true };
        }
        const sdUrl = d.video?.sd?.url || (typeof d.video === 'string' ? d.video : null) || d.urls?.[0];
        const hdUrl = d.video?.hd?.url || null;
        const videoUrl = sdUrl || hdUrl;
        if (videoUrl) {
          return {
            success: true,
            type: 'video',
            title: d.description || d.title || 'TikTok Video',
            author: d.author || d.username || 'TikTok',
            videoUrl,
            fallbackVideoUrl: hdUrl && hdUrl !== videoUrl ? hdUrl : null,
            thumbnail: d.cover || '',
          };
        }
      }
    }
  } catch (e) {
    console.warn('[CONVERT TIKTOK] Siputzx v1 gagal, mencoba Siputzx v2:', e.message);
  }

  // 3. Fallback: Siputzx API v2 (/api/d/tiktok/v2)
  try {
    const res = await fetch(`https://api.siputzx.my.id/api/d/tiktok/v2?url=${encodeURIComponent(url)}`, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) {
      const json = await res.json();
      const d = json?.data;
      if (json?.status && d) {
        const videoUrl = d.download?.video?.[0] || d.video?.[0] || d.play;
        if (videoUrl) {
          return {
            success: true,
            type: 'video',
            title: d.title || 'TikTok Video',
            videoUrl,
            thumbnail: d.thumbnail || '',
          };
        }
      }
    }
  } catch (e) {
    console.warn('[CONVERT TIKTOK] Siputzx v2 gagal, mencoba ttdl:', e.message);
  }

  // 4. Fallback: Xemoz TikTok v2 API
  try {
    const res = await fetch(`https://api-xemoz-official.my.id/api/donwloader/tiktokv2.php?url=${encodeURIComponent(url)}`, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(12000),
    });
    if (res.ok) {
      const d = await res.json();
      if (d?.status) {
        if (d.isSlide && !d.video && !d.play) {
          return { success: false, isPhotoOnly: true };
        }
        const videoUrl = d.video?.noWatermark || d.video?.url || (typeof d.video === 'string' ? d.video : null) || d.play || d.media?.video;
        if (videoUrl) {
          return {
            success: true,
            type: 'video',
            title: d.description || d.title || 'TikTok Video',
            author: d.author || 'TikTok',
            videoUrl,
            thumbnail: d.cover || d.thumbnail || '',
          };
        }
      }
    }
  } catch (e) {
    console.warn('[CONVERT TIKTOK] Xemoz tiktokv2 gagal, mencoba ttdl:', e.message);
  }

  // 5. Fallback: ttdl dari btch-downloader
  try {
    const res = await ttdl(url);
    if (res && res.status) {
      const videoUrl = Array.isArray(res.video) && res.video.length > 0 ? res.video[0] : null;
      if (videoUrl) {
        return {
          success: true,
          type: 'video',
          title: res.title || 'TikTok Video',
          videoUrl,
          thumbnail: res.thumbnail || '',
        };
      }
    }
  } catch (e) {
    console.warn('[CONVERT TIKTOK] ttdl gagal:', e.message);
  }

  throw new Error('Gagal mengekstrak video TikTok. Pastikan video bersifat publik dan tidak dihapus.');
}

/**
 * Konversi & Download Instagram (Khusus Video / Reels)
 */
async function convertInstagram(url) {
  // 0. Ekstrak langsung dari halaman Embed publik Instagram (/p/<shortcode>/embed/captioned/)
  const scMatch = url.match(/instagram\.com\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)/i);
  if (scMatch && scMatch[1]) {
    try {
      const embedRes = await fetch(`https://www.instagram.com/p/${scMatch[1]}/embed/captioned/`, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml',
        },
        signal: AbortSignal.timeout(12000),
      });
      if (embedRes.ok) {
        const html = await embedRes.text();
        const vMatch =
          html.match(/\\"video_url\\":\\"(https?:\\\/\\\/[^"\\]+)\\"/) ||
          html.match(/"video_url"\s*:\s*"(https?:[^"]+)"/);
        if (vMatch && vMatch[1]) {
          const cleanVideoUrl = vMatch[1]
            .replace(/\\\\u0026/g, '&')
            .replace(/\\u0026/g, '&')
            .replace(/\\\\\//g, '/')
            .replace(/\\\//g, '/');
          if (cleanVideoUrl.startsWith('http')) {
            return {
              success: true,
              title: 'Instagram Reels',
              videoUrl: cleanVideoUrl,
              thumbnail: '',
              quality: 'HD Quality',
            };
          }
        }
      }
    } catch (e) {
      console.warn('[CONVERT INSTAGRAM] Direct embed gagal, lanjut ke API:', e.message);
    }
  }

  // 1. Coba igdl dari btch-downloader (support tokenized CDN URLs seperti fastdl/snapcdn)
  try {
    const res = await igdl(url);
    const list = Array.isArray(res) ? res : Array.isArray(res?.result) ? res.result : [];
    const mediaList = list.filter((r) => r && r.url);
    if (mediaList.length > 0) {
      const videoItems = mediaList.filter((item) => !isStaticImageUrl(item.url, item.type));
      if (videoItems.length > 0) {
        return {
          success: true,
          videoUrl: videoItems[0].url,
          thumbnail: videoItems[0].thumbnail || '',
        };
      }
      return { success: false, isPhotoOnly: true };
    }
  } catch (e) {
    console.warn('[CONVERT INSTAGRAM] igdl gagal, mencoba Siputzx:', e.message);
  }

  // 2. Fallback Siputzx API (/api/d/fastdl, /api/d/igram, /api/d/sssinstagram)
  for (const ep of ['fastdl', 'igram', 'sssinstagram']) {
    try {
      const res = await fetch(`https://api.siputzx.my.id/api/d/${ep}?url=${encodeURIComponent(url)}`, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(18000),
      });
      if (res.ok) {
        const json = await res.json();
        const rawData = json?.data;
        const items = Array.isArray(rawData)
          ? rawData
          : Array.isArray(rawData?.urls)
            ? rawData.urls
            : Array.isArray(rawData?.downloads)
              ? rawData.downloads
              : rawData?.url
                ? [rawData]
                : [];

        if (json?.status && items.length > 0) {
          const vid = items.find((it) => {
            const u = typeof it === 'string' ? it : it?.url || '';
            return u && !isStaticImageUrl(u, it?.type);
          });
          const mediaUrl = typeof vid === 'string' ? vid : vid?.url;
          if (mediaUrl) {
            return {
              success: true,
              title: rawData?.title || 'Instagram Reels',
              videoUrl: mediaUrl,
              thumbnail: vid?.thumbnail || rawData?.thumbnail || '',
            };
          }
          return { success: false, isPhotoOnly: true };
        }
      }
    } catch (e) {
      console.warn(`[CONVERT INSTAGRAM] Siputzx ${ep} gagal:`, e.message);
    }
  }

  // 3. Fallback AIO
  try {
    const aioRes = await aio(url);
    if (aioRes && aioRes.status) {
      const mediaUrl = aioRes.url || aioRes.download || aioRes.video;
      if (mediaUrl) {
        if (!isStaticImageUrl(mediaUrl, aioRes.type)) {
          return {
            success: true,
            videoUrl: mediaUrl,
            thumbnail: aioRes.thumbnail || '',
          };
        }
        return { success: false, isPhotoOnly: true };
      }
    }
  } catch (e) {
    console.warn('[CONVERT INSTAGRAM] Fallback AIO gagal:', e.message);
  }

  throw new Error('Gagal mengunduh video Instagram. Pastikan akun tidak diprivat.');
}

/**
 * Konversi & Download Facebook (Khusus Video / Reels)
 */
async function convertFacebook(url) {
  // 1. Mesin Utama: Siputzx API (/api/d/facebook) — simpan SD sebagai cadangan jika HD melebihi limit 10MB Discord
  try {
    const res = await fetch(`https://api.siputzx.my.id/api/d/facebook?url=${encodeURIComponent(url)}`, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(16000),
    });
    if (res.ok) {
      const json = await res.json();
      const d = json?.data;
      if (json?.status && d && Array.isArray(d.downloads) && d.downloads.length > 0) {
        const hd = d.downloads.find((x) => x.url && (x.quality || '').toLowerCase().includes('hd'));
        const sd = d.downloads.find((x) => x.url && !(x.quality || '').toLowerCase().includes('hd'));
        const primary = hd || sd || d.downloads[0];
        if (primary && primary.url) {
          return {
            success: true,
            title: d.title || 'Facebook Video',
            videoUrl: primary.url,
            fallbackVideoUrl: sd && sd.url !== primary.url ? sd.url : null,
            thumbnail: d.thumbnail || '',
            quality: primary.quality || 'HD Quality',
          };
        }
      }
    }
  } catch (e) {
    console.warn('[CONVERT FACEBOOK] Siputzx gagal, mencoba fbdown:', e.message);
  }

  // 2. Fallback: fbdown dari btch-downloader
  try {
    const res = await fbdown(url);
    if (res && (res.status || res.HD || res.Normal_video)) {
      const videoUrl = res.HD || res.Normal_video;
      if (videoUrl) {
        return {
          success: true,
          videoUrl,
          fallbackVideoUrl: res.Normal_video && res.Normal_video !== videoUrl ? res.Normal_video : null,
          quality: res.HD ? 'HD Quality' : 'Normal Quality',
        };
      }
    }
  } catch (e) {
    console.warn('[CONVERT FACEBOOK] fbdown gagal, mencoba AIO:', e.message);
  }

  // 3. Fallback AIO
  try {
    const aioRes = await aio(url);
    if (aioRes && aioRes.status) {
      const videoUrl = aioRes.url || aioRes.download || aioRes.video;
      if (videoUrl) {
        return {
          success: true,
          videoUrl,
          quality: 'Standard',
        };
      }
    }
  } catch (e) {
    console.warn('[CONVERT FACEBOOK] Fallback AIO gagal:', e.message);
  }

  throw new Error('Gagal mengunduh video Facebook. Pastikan postingan video/reels bersifat publik.');
}

/**
 * Ekstrak Video ID dari link YouTube / Shorts / youtu.be
 */
function extractYouTubeVideoId(url) {
  if (!url) return null;
  const m =
    url.match(/(?:youtube\.com\/shorts\/|youtu\.be\/|youtube\.com\/embed\/)([a-zA-Z0-9_-]{11})/) ||
    url.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
  return m ? m[1] : null;
}

/**
 * Gabungkan buffer video MP4 & audio M4A menggunakan ffmpeg-static (-c copy, instan <1 detik)
 */
function muxVideoAndAudioBuffers(videoBuf, audioBuf) {
  return new Promise((resolve, reject) => {
    let ffmpegPath;
    try {
      ffmpegPath = require('ffmpeg-static');
    } catch (_) {
      ffmpegPath = null;
    }
    if (!ffmpegPath) {
      try {
        ffmpegPath = require('@ffmpeg-installer/ffmpeg').path;
      } catch (_) {}
    }
    if (!ffmpegPath) return reject(new Error('ffmpeg binary tidak ditemukan'));

    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const tmpDir = os.tmpdir();
    const vPath = path.join(tmpDir, `yt_v_${id}.mp4`);
    const aPath = path.join(tmpDir, `yt_a_${id}.m4a`);
    const outPath = path.join(tmpDir, `yt_out_${id}.mp4`);

    const cleanup = () => {
      for (const f of [vPath, aPath, outPath]) {
        try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch (_) {}
      }
    };

    try {
      fs.writeFileSync(vPath, videoBuf);
      fs.writeFileSync(aPath, audioBuf);

      execFile(
        ffmpegPath,
        ['-y', '-i', vPath, '-i', aPath, '-c', 'copy', '-movflags', '+faststart', '-shortest', outPath],
        { timeout: 25000 },
        (err) => {
          if (err || !fs.existsSync(outPath)) {
            cleanup();
            return reject(err || new Error('Gagal menggabungkan video & audio YouTube'));
          }
          try {
            const merged = fs.readFileSync(outPath);
            cleanup();
            resolve(merged);
          } catch (readErr) {
            cleanup();
            reject(readErr);
          }
        }
      );
    } catch (writeErr) {
      cleanup();
      reject(writeErr);
    }
  });
}

/**
 * Konversi & Download YouTube (Shorts & Video)
 * Mendukung adaptive stream (@distube/ytdl-core v5 visionos + ffmpeg-static muxing) karena YouTube sudah menghapus stream muxed!
 */
async function convertYouTube(url, maxBytes = 9.5 * 1024 * 1024) {
  // 1. Mesin Utama: @distube/ytdl-core v5 (Muxing Adaptive Video MP4 + Audio M4A via ffmpeg-static)
  try {
    const { Ytdl } = require('@distube/ytdl-core');
    const yt = new Ytdl();
    const info = await yt.getInfo(url);

    // Cek apakah masih ada muxed stream langsung
    const directMuxed = info.formats.find((f) => f.hasAudio && f.hasVideo && f.url);
    if (directMuxed) {
      return {
        success: true,
        title: info.videoDetails?.title || 'YouTube Video',
        author: info.videoDetails?.author?.name || 'YouTube',
        thumbnail: info.videoDetails?.thumbnails?.[0]?.url || '',
        videoUrl: directMuxed.url,
        quality: directMuxed.qualityLabel || '360p MP4',
      };
    }

    // Ambil adaptive video MP4 (utamakan <= 480p / 360p yang muat di batas upload Discord) + adaptive audio M4A
    const videoCandidates = info.formats
      .filter((f) => f.hasVideo && !f.hasAudio && f.container === 'mp4' && f.url && !(f.codecs || '').startsWith('av01'))
      .sort((a, b) => (a.bitrate || 0) - (b.bitrate || 0));

    // Pilih resolusi tertinggi yang estimasi ukurannya (video + audio) masih muat di maxBytes (mis. 360p / 480p)
    const audioFormat = info.formats
      .filter((f) => f.hasAudio && !f.hasVideo && f.container === 'mp4' && f.url)
      .sort((a, b) => (a.bitrate || 0) - (b.bitrate || 0))[0];

    const audioSizeEst = Number(audioFormat?.contentLength || 0);
    const fittingVideos = videoCandidates.filter((v) => {
      const vLen = Number(v.contentLength || 0);
      return vLen > 0 ? (vLen + audioSizeEst) <= maxBytes * 0.94 : (v.height || 360) <= 360;
    });
    const chosenVideo = fittingVideos[fittingVideos.length - 1] || videoCandidates[0];

    if (chosenVideo && audioFormat) {
      const [vDl, aDl] = await Promise.all([
        fetchMediaBuffer(chosenVideo.url, maxBytes, 35000),
        fetchMediaBuffer(audioFormat.url, maxBytes, 35000),
      ]);

      if (vDl.buffer && aDl.buffer) {
        const mergedBuf = await muxVideoAndAudioBuffers(vDl.buffer, aDl.buffer);
        return {
          success: true,
          title: info.videoDetails?.title || 'YouTube Video',
          author: info.videoDetails?.author?.name || 'YouTube',
          thumbnail: info.videoDetails?.thumbnails?.[0]?.url || '',
          videoUrl: url,
          preDownloadedBuffer: mergedBuf,
          quality: chosenVideo.qualityLabel || '360p MP4',
        };
      }
    }
  } catch (err) {
    console.warn('[CONVERT YOUTUBE] ytdl v5 adaptive mux gagal, mencoba fallback:', err.message);
  }

  // 2. Mesin Cadangan: btch-downloader youtube & aio
  try {
    const res = await youtube(url);
    const mp4Url = res?.mp4 || res?.video || res?.url || res?.result?.mp4 || res?.data?.mp4;
    if (mp4Url) {
      return {
        success: true,
        title: res.title || 'YouTube Video',
        author: res.author || 'YouTube',
        thumbnail: res.thumbnail || '',
        videoUrl: mp4Url,
        quality: '360p/720p',
      };
    }
  } catch (e) {
    console.warn('[CONVERT YOUTUBE] btch.youtube gagal:', e.message);
  }

  try {
    const aioRes = await aio(url);
    const mp4Url = aioRes?.url || aioRes?.download || aioRes?.video;
    if (mp4Url) {
      return {
        success: true,
        title: aioRes.title || 'YouTube Video',
        videoUrl: mp4Url,
        thumbnail: aioRes.thumbnail || '',
        quality: 'MP4',
      };
    }
  } catch (_) {}

  throw new Error('Gagal mengunduh video YouTube. Pastikan link video bersifat publik dan durasi tidak terlalu panjang.');
}

/**
 * Eksekutor Utama Konversi & Pengiriman Media ke Channel
 */
async function handleMediaConvert(message, targetUrl, platform) {
  const pInfo = PLATFORM_INFO[platform];
  const progressMsg = await message.reply({
    content: `⏳ Lagi memproses dan mengunduh video **${pInfo.name}** lo bray, tunggu sebentar ya...`,
  });

  try {
    const maxBytes = getGuildMaxUploadBytes(message.guild);
    let data;
    if (platform === 'tiktok') {
      data = await convertTikTok(targetUrl);
    } else if (platform === 'instagram') {
      data = await convertInstagram(targetUrl);
    } else if (platform === 'facebook') {
      data = await convertFacebook(targetUrl);
    } else if (platform === 'youtube') {
      data = await convertYouTube(targetUrl, maxBytes);
    }

    if (data && data.isPhotoOnly) {
      await progressMsg.delete().catch(() => {});
      return await message.reply({
        content: `Waduh bray <@${message.author.id}>, channel converter ini cuma bisa convert konten **video** (Reels / TikTok Video / Video FB / YouTube Shorts), belum bisa convert postingan foto/gambar ya! 🗿`,
      });
    }

    if (!data || (!data.videoUrl && !data.preDownloadedBuffer)) {
      throw new Error('Gagal mengekstrak link video.');
    }

    // Unduh buffer video (atau gunakan buffer hasil muxing YouTube jika sudah siap)
    let videoBuffer = data.preDownloadedBuffer || null;
    if (!videoBuffer && data.videoUrl) {
      try {
        const primaryDl = await fetchMediaBuffer(data.videoUrl, maxBytes, 40000);
        if (!primaryDl.tooLarge && primaryDl.buffer) {
          videoBuffer = primaryDl.buffer;
        } else if (primaryDl.tooLarge && data.fallbackVideoUrl) {
          const fbDl = await fetchMediaBuffer(data.fallbackVideoUrl, maxBytes, 40000);
          if (!fbDl.tooLarge && fbDl.buffer) {
            videoBuffer = fbDl.buffer;
          }
        }
      } catch (e) {
        console.warn(`[${platform.toUpperCase()} BUFFER] Gagal download buffer utama:`, e.message);
        if (data.fallbackVideoUrl) {
          try {
            const fbDl = await fetchMediaBuffer(data.fallbackVideoUrl, maxBytes, 40000);
            if (!fbDl.tooLarge && fbDl.buffer) videoBuffer = fbDl.buffer;
          } catch (_) {}
        }
      }
    }

    const titleText = data.title || `${pInfo.name} Video`;
    const embed = new EmbedBuilder()
      .setColor(pInfo.color)
      .setTitle(`${pInfo.icon} ${titleText.substring(0, 200)}`)
      .setDescription(
        `Berhasil mengonversi video **${pInfo.name}**!\n` +
        (data.author ? `• Creator: **${data.author}**\n` : '') +
        (data.quality ? `• Kualitas: **${data.quality}**\n` : '')
      )
      .setFooter({ text: `FlyBot Video Downloader • Diminta oleh ${message.author.username}` })
      .setTimestamp();

    if (data.thumbnail && /^https?:\/\//i.test(data.thumbnail) && data.thumbnail.length <= 2000) {
      embed.setThumbnail(data.thumbnail);
    }

    // PENTING: Discord ButtonBuilder.setURL maksimal 512 karakter!
    // Link token CDN (Instagram/Facebook/YouTube/Siputzx) sering 600-1400 karakter & bikin crash jika dipasang di tombol!
    const buttons = [];
    if (typeof targetUrl === 'string' && targetUrl.length <= 512) {
      buttons.push(
        new ButtonBuilder()
          .setLabel('Buka Link Asli')
          .setStyle(ButtonStyle.Link)
          .setURL(targetUrl)
      );
    }
    if (
      typeof data.videoUrl === 'string' &&
      /^https?:\/\//i.test(data.videoUrl) &&
      data.videoUrl !== targetUrl &&
      data.videoUrl.length <= 512
    ) {
      buttons.push(
        new ButtonBuilder()
          .setLabel('Unduh File (Direct Link)')
          .setStyle(ButtonStyle.Link)
          .setURL(data.videoUrl)
      );
    }
    const components = buttons.length > 0 ? [new ActionRowBuilder().addComponents(...buttons)] : [];

    await progressMsg.delete().catch(() => {});

    // Kirim sebagai attachment MP4 langsung di Discord jika muat dalam batas server
    if (videoBuffer && videoBuffer.length <= maxBytes) {
      try {
        const file = new AttachmentBuilder(videoBuffer, { name: `${platform}_video.mp4` });
        return await message.reply({
          embeds: [embed],
          files: [file],
          components,
        });
      } catch (uploadErr) {
        console.warn(`[${platform.toUpperCase()} UPLOAD FALLBACK] Gagal upload file ke Discord (${uploadErr.message}), fallback ke link.`);
      }
    }

    // Fallback aman jika ukuran video melebihi batas upload server Discord (>10MB non-boost)
    const maxMbLabel = Math.round(maxBytes / (1024 * 1024));
    const directLinkNote =
      data.videoUrl.length <= 512
        ? 'Klik tombol **Unduh File (Direct Link)** di bawah untuk menonton atau mengunduh video resolusi penuh!'
        : `[Klik di sini untuk mengunduh / menonton video secara langsung](${data.videoUrl})`;

    embed.addFields({
      name: `Ukuran Video Melebihi Limit Upload Server (>${maxMbLabel} MB):`,
      value: directLinkNote.slice(0, 1024),
    });

    return await message.reply({
      embeds: [embed],
      components,
    });
  } catch (err) {
    console.error(`[MEDIA CONVERT ERROR - ${platform.toUpperCase()}]:`, err);
    await progressMsg.edit({
      content: `Waduh bray, gagal mengonversi video dari ${pInfo.name}:\n> *${err.message || 'Terjadi kesalahan sistem'}*\nPastikan link video bersifat publik dan tidak diprivat ya!`,
    }).catch(() => {});
  }
}

module.exports = {
  PLATFORM_INFO,
  extractUrls,
  detectPlatform,
  getExpectedPlatform,
  isConvertChannel,
  handleMediaConvert,
};
