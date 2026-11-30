const {
  ChannelType,
  PermissionFlagsBits,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} = require('discord.js');
const {
  getTemplateConfig,
  setTemplateConfig,
  getOrCreateChannel,
  getOrCreateRole,
} = require('./templateSetupHelper');
const { setFeatureDisabled } = require('./featureToggleHelper');

/**
 * Daftar Lengkap 42 Fitur Individual FlyBot untuk perintah `/add`
 * Memungkinkan server yang TIDAK memakai `/setup` All-in-One menambahkan channel fitur apa pun satu per satu!
 */
const ADD_FEATURE_CATALOG = [
  // === GROUP 1: ENTERTAINMENT, AI & DESAIN ===
  {
    key: 'hd-foto',
    name: '🤖︱hd-foto — Studio Auto-HD Upscale Foto AI',
    channelName: '🤖︱hd-foto',
    categoryLabel: 'ENTERTAINMENT & AI',
    group: 'ai_desain',
    desc: 'Kirim foto langsung otomatis jadi HD tajam (AI Super-Resolution 2x/4x)',
    aliases: ['hd', 'upscale', 'jernih', 'foto hd', 'auto hd'],
  },
  {
    key: 'remove-bg',
    name: '🤖︱remove-bg — Studio Auto Hapus Background Foto',
    channelName: '🤖︱remove-bg',
    categoryLabel: 'ENTERTAINMENT & AI',
    group: 'ai_desain',
    desc: 'Kirim foto langsung otomatis hapus background jadi PNG transparan',
    aliases: ['removebg', 'hapus bg', 'background', 'transparan'],
  },
  {
    key: 'pinterest',
    name: '🤖︱pinterest — Galeri Pencarian Gambar Pinterest',
    channelName: '🤖︱pinterest',
    categoryLabel: 'ENTERTAINMENT & AI',
    group: 'ai_desain',
    desc: 'Ketik kata kunci langsung otomatis cari foto & wallpaper estetik Pinterest',
    aliases: ['pin', 'wallpaper', 'gambar', 'aesthetic'],
  },
  {
    key: 'ai-generating',
    name: '🤖︱ai-generating — Ruang Obrolan & Tanya Jawab AI',
    channelName: '🤖︱ai-generating',
    categoryLabel: 'ENTERTAINMENT & AI',
    group: 'ai_desain',
    desc: 'Ketik pertanyaan/tugas/koding langsung dijawab otomatis oleh FlyBot AI',
    aliases: ['ai chat', 'chatgpt', 'tanya ai', 'aigenerating'],
  },
  {
    key: 'ai-prompt',
    name: '🤖︱ai-prompt — Studio Racik Prompt AI',
    channelName: '🤖︱ai-prompt',
    categoryLabel: 'ENTERTAINMENT & AI',
    group: 'ai_desain',
    desc: 'Racik prompt visual profesional untuk Midjourney, Stable Diffusion & AI Art',
    aliases: ['prompt', 'midjourney', 'aiprompt'],
  },
  {
    key: 'ai-fanart',
    name: '🤖︱ai-fanart — Studio Konsep & Review Fanart AI',
    channelName: '🤖︱ai-fanart',
    categoryLabel: 'ENTERTAINMENT & AI',
    group: 'ai_desain',
    desc: 'Kirim karya gambar untuk direview AI Vision atau minta konsep fanart',
    aliases: ['fanart', 'review gambar', 'aifanart'],
  },
  {
    key: 'stalk',
    name: '🤖︱stalk — Arena Stalk Profil Sosmed & Game',
    channelName: '🤖︱stalk',
    categoryLabel: 'ENTERTAINMENT & AI',
    group: 'ai_desain',
    desc: 'Channel khusus perintah /stalk (MLBB, Roblox, TikTok, Discord, GitHub, X)',
    aliases: ['stalker', 'cek akun', 'mlbb', 'roblox'],
  },

  // === GROUP 2: SOSMED VIDEO CONVERTER ===
  {
    key: 'tiktok-convert',
    name: '📥︱tiktok-convert — Auto Download Video TikTok (No WM)',
    channelName: '📥︱tiktok-convert',
    categoryLabel: 'SOSMED CONVERTER',
    group: 'sosmed',
    desc: 'Tempel link TikTok langsung otomatis terkirim videonya tanpa watermark',
    aliases: ['tiktok', 'tt', 'download tiktok'],
  },
  {
    key: 'instagram-convert',
    name: '📥︱instagram-convert — Auto Download Reels & Video IG',
    channelName: '📥︱instagram-convert',
    categoryLabel: 'SOSMED CONVERTER',
    group: 'sosmed',
    desc: 'Tempel link Instagram Reels/Video langsung otomatis terunduh ke chat',
    aliases: ['instagram', 'ig', 'reels', 'download ig'],
  },
  {
    key: 'facebook-convert',
    name: '📥︱facebook-convert — Auto Download Video & Reels FB',
    channelName: '📥︱facebook-convert',
    categoryLabel: 'SOSMED CONVERTER',
    group: 'sosmed',
    desc: 'Tempel link video/reels Facebook langsung otomatis dikonversi jadi MP4',
    aliases: ['facebook', 'fb', 'download fb'],
  },
  {
    key: 'youtube-convert',
    name: '📥︱youtube-convert — Auto Download YouTube Shorts & Video',
    channelName: '📥︱youtube-convert',
    categoryLabel: 'SOSMED CONVERTER',
    group: 'sosmed',
    desc: 'Tempel link YouTube Shorts/Video langsung otomatis terunduh jadi MP4',
    aliases: ['youtube', 'yt', 'shorts', 'ytmp4'],
  },
  {
    key: 'all-sosmed-convert',
    name: '📦 Paket Semua Sosmed Converter (TikTok, IG, FB, YouTube)',
    channelName: '4 Channel Sosmed Converter',
    categoryLabel: 'SOSMED CONVERTER',
    group: 'sosmed',
    desc: 'Buat sekaligus 4 channel auto-converter (TikTok, Instagram, Facebook, YouTube)',
    aliases: ['semua sosmed', 'all converter', 'sosmed'],
  },

  // === GROUP 3: MUSIK & VOICE ROOM ===
  {
    key: 'play-music',
    name: '🎵︱play-music — Channel Pemutar Musik HD (/play)',
    channelName: '🎵︱play-music',
    categoryLabel: 'MUSIC STUDIO',
    group: 'music_voice',
    desc: 'Channel khusus untuk memutar lagu & playlist berkualitas tinggi di Voice',
    aliases: ['music', 'musik', 'lagu', 'play'],
  },
  {
    key: 'sharelink-music',
    name: '🎵︱sharelink-music — Forum Berbagi Playlist & Lagu',
    channelName: '🎵︱sharelink-music',
    categoryLabel: 'MUSIC STUDIO',
    group: 'music_voice',
    desc: 'Forum/ruang berbagi rekomendasi link playlist Spotify, YouTube & SoundCloud',
    aliases: ['sharelink', 'playlist', 'forum musik'],
  },
  {
    key: 'buat-room-voice',
    name: '➕︱Buat Room Voice — Join-to-Create Temp Voice + Panel',
    channelName: '➕︱Buat Room Voice',
    categoryLabel: 'VOICE LOUNGES',
    group: 'music_voice',
    desc: 'Member join otomatis dibuatkan room voice pribadi + panel lock/rename/limit/kick',
    aliases: ['voice', 'temp voice', 'voice hub', 'room voice', 'jtc'],
  },

  // === GROUP 4: MINI GAMES & KUIS (XP + LEVEL + KOIN) ===
  {
    key: 'tebak-koin',
    name: '🎮︱tebak-koin — Mini Game Lempar & Tebak Koin',
    channelName: '🎮︱tebak-koin',
    categoryLabel: 'MINI GAMES',
    group: 'minigames',
    desc: 'Game interaktif tebak Gambar/Angka koin berhadiah Koin & XP',
    aliases: ['koin', 'coinflip', 'heads tails'],
  },
  {
    key: 'tebak-angka',
    name: '🎮︱tebak-angka — Mini Game Tebak Angka (1-100)',
    channelName: '🎮︱tebak-angka',
    categoryLabel: 'MINI GAMES',
    group: 'minigames',
    desc: 'Game multiplayer tebak angka rahasia 1-100 berhadiah Koin & XP',
    aliases: ['angka', 'number guess'],
  },
  {
    key: 'suit-jepang',
    name: '🎮︱suit-jepang — Mini Game Gunting Batu Kertas',
    channelName: '🎮︱suit-jepang',
    categoryLabel: 'MINI GAMES',
    group: 'minigames',
    desc: 'Duel klasik Suit Jepang (Batu/Gunting/Kertas) lawan bot berhadiah Koin & XP',
    aliases: ['suit', 'rps', 'batu gunting kertas'],
  },
  {
    key: 'gacha-slot',
    name: '🎮︱gacha-slot — Mini Game Mesin Slot Buah 777',
    channelName: '🎮︱gacha-slot',
    categoryLabel: 'MINI GAMES',
    group: 'minigames',
    desc: 'Arena mesin slot buah 777 jackpot hingga 15x lipat koin & bonus XP',
    aliases: ['slot', 'gacha', '777'],
  },
  {
    key: 'sambung-kata',
    name: '🎮︱sambung-kata — Mini Game Duel Sambung Kata KBBI',
    channelName: '🎮︱sambung-kata',
    categoryLabel: 'MINI GAMES',
    group: 'minigames',
    desc: 'Duel sambung suku kata Bahasa Indonesia resmi KBBI berhadiah Koin & XP',
    aliases: ['sambungkata', 'kata', 'kbbi'],
  },
  {
    key: 'lengkapi-kalimat',
    name: '🎮︱lengkapi-kalimat — Kuis Lengkapi Kalimat & Peribahasa',
    channelName: '🎮︱lengkapi-kalimat',
    categoryLabel: 'MINI GAMES',
    group: 'minigames',
    desc: 'Kuis melengkapi kalimat rumpang berhadiah +80 Koin & +55 XP',
    aliases: ['kalimat', 'peribahasa', 'lengkapikalimat'],
  },
  {
    key: 'tebak-karakter-ff',
    name: '🎮︱tebak-karakter-ff — Kuis Tebak Karakter Free Fire',
    channelName: '🎮︱tebak-karakter-ff',
    categoryLabel: 'MINI GAMES',
    group: 'minigames',
    desc: 'Tebak nama karakter Free Fire dari gambar berhadiah +90 Koin & +60 XP',
    aliases: ['ff', 'free fire', 'karakter ff'],
  },
  {
    key: 'kuis-matematika',
    name: '🎮︱kuis-matematika — Kuis Hitung Cepat Matematika',
    channelName: '🎮︱kuis-matematika',
    categoryLabel: 'MINI GAMES',
    group: 'minigames',
    desc: 'Adu cepat berhitung matematika berhadiah +100 Koin & +65 XP',
    aliases: ['mtk', 'matematika', 'hitung'],
  },
  {
    key: 'siapakah-aku',
    name: '🎮︱siapakah-aku — Kuis Teka-Teki Siapakah Aku',
    channelName: '🎮︱siapakah-aku',
    categoryLabel: 'MINI GAMES',
    group: 'minigames',
    desc: 'Tebak benda/tokoh dari petunjuk teka-teki berhadiah +80 Koin & +55 XP',
    aliases: ['siapakahaku', 'teka teki'],
  },
  {
    key: 'susun-kata',
    name: '🎮︱susun-kata — Kuis Susun Huruf Acak Jadi Kata',
    channelName: '🎮︱susun-kata',
    categoryLabel: 'MINI GAMES',
    group: 'minigames',
    desc: 'Susun huruf acak menjadi kata yang tepat berhadiah +85 Koin & +60 XP',
    aliases: ['susunkata', 'acak kata', 'scramble'],
  },
  {
    key: 'tebak-gambar',
    name: '🎮︱tebak-gambar — Kuis Tebak Frasa dari Gambar',
    channelName: '🎮︱tebak-gambar',
    categoryLabel: 'MINI GAMES',
    group: 'minigames',
    desc: 'Tebak kata/kalimat tersembunyi dari gambar ilustrasi (+110 Koin & +75 XP)',
    aliases: ['tebakgambar', 'gambar'],
  },
  {
    key: 'tebak-game',
    name: '🎮︱tebak-game — Kuis Tebak Judul Game dari Screenshot',
    channelName: '🎮︱tebak-game',
    categoryLabel: 'MINI GAMES',
    group: 'minigames',
    desc: 'Tebak judul game populer dari cuplikan gambar (+95 Koin & +65 XP)',
    aliases: ['tebakgame'],
  },
  {
    key: 'tebak-logo',
    name: '🎮︱tebak-logo — Kuis Tebak Logo Brand & Aplikasi',
    channelName: '🎮︱tebak-logo',
    categoryLabel: 'MINI GAMES',
    group: 'minigames',
    desc: 'Tebak nama brand/perusahaan dari gambar logo (+90 Koin & +60 XP)',
    aliases: ['tebaklogo', 'logo', 'brand'],
  },
  {
    key: 'all-minigames',
    name: '📦 Paket Semua Mini Games (13 Channel Game Lengkap)',
    channelName: '13 Channel Mini Games',
    categoryLabel: 'MINI GAMES',
    group: 'minigames',
    desc: 'Buat sekaligus seluruh 13 arena Mini Games & Kuis berhadiah Koin + XP',
    aliases: ['semua game', 'all games', 'minigames'],
  },

  // === GROUP 5: NOTIFIKASI, WELCOME, LEVEL & STREAMER ===
  {
    key: 'welcome',
    name: '👋︱welcome — Notifikasi & Banner Member Baru Masuk',
    channelName: '👋︱welcome',
    categoryLabel: 'NOTIFIKASI',
    group: 'notify_system',
    desc: 'Channel sambutan member baru lengkap dengan kartu banner visual otomatis',
    aliases: ['selamat datang', 'sambutan', 'member join'],
  },
  {
    key: 'leave',
    name: '🚪︱leave — Log Notifikasi Member Keluar Server',
    channelName: '🚪︱leave',
    categoryLabel: 'NOTIFIKASI',
    group: 'notify_system',
    desc: 'Channel pengumuman otomatis saat ada anggota yang keluar dari server',
    aliases: ['goodbye', 'keluar', 'member leave'],
  },
  {
    key: 'levels',
    name: '🏆︱levels — Papan Notifikasi Naik Level (Level Up)',
    channelName: '🏆︱levels',
    categoryLabel: 'NOTIFIKASI',
    group: 'notify_system',
    desc: 'Channel khusus pengumuman otomatis saat member naik level XP',
    aliases: ['level', 'level up', 'xp', 'rank'],
  },
  {
    key: 'achievements',
    name: '🏆︱achievements — Papan Notifikasi Prestasi Member',
    channelName: '🏆︱achievements',
    categoryLabel: 'NOTIFIKASI',
    group: 'notify_system',
    desc: 'Channel pengumuman otomatis saat member membuka badge achievement baru',
    aliases: ['achievement', 'prestasi', 'badge'],
  },
  {
    key: 'notif-stream',
    name: '🔴︱notif-stream — Notifikasi Live YouTube & TikTok',
    channelName: '🔴︱notif-stream',
    categoryLabel: 'NOTIFIKASI',
    group: 'notify_system',
    desc: 'Channel pantauan otomatis saat streamer YouTube / TikTok mulai Live',
    aliases: ['streamer', 'live', 'notif youtube', 'notif tiktok'],
  },

  // === GROUP 6: SISTEM SERVER, VERIFIKASI, TIKET, MODERASI & STATS ===
  {
    key: 'rules',
    name: '📜︱rules — Peraturan Resmi Server + Tombol Setuju',
    channelName: '📜︱rules',
    categoryLabel: 'INFORMASI SERVER',
    group: 'notify_system',
    desc: 'Channel tata tertib server Bahasa Indonesia siap pakai + tombol persetujuan',
    aliases: ['peraturan', 'tata tertib'],
  },
  {
    key: 'start-here',
    name: '🧭︱start-here — Panel Verifikasi Member 1-Klik',
    channelName: '🧭︱start-here',
    categoryLabel: 'INFORMASI SERVER',
    group: 'notify_system',
    desc: 'Channel panel tombol Verifikasi otomatis pemberi role Terverifikasi/Member',
    aliases: ['verif', 'verifikasi', 'verify', 'starthere'],
  },
  {
    key: 'select-roles',
    name: '🏷️︱select-roles — Panel Pilih Role Gender (Pria/Wanita)',
    channelName: '🏷️︱select-roles',
    categoryLabel: 'INFORMASI SERVER',
    group: 'notify_system',
    desc: 'Channel panel tombol interaktif pemilihan role Laki-laki & Perempuan',
    aliases: ['gender', 'role gender', 'selectroles'],
  },
  {
    key: 'announcement',
    name: '📣︱announcement — Papan Pengumuman Resmi Server',
    channelName: '📣︱announcement',
    categoryLabel: 'INFORMASI SERVER',
    group: 'notify_system',
    desc: 'Channel pengumuman resmi (hanya Admin/Bot bisa ketik, member baca & react)',
    aliases: ['pengumuman', 'info'],
  },
  {
    key: 'help-center',
    name: '🎫︱help-center — Panel Buka Tiket Bantuan (Support Ticket)',
    channelName: '🎫︱help-center',
    categoryLabel: 'INFORMASI SERVER',
    group: 'notify_system',
    desc: 'Channel tombol Buat Tiket untuk membuka room pengaduan privat dengan Staff',
    aliases: ['ticket', 'tiket', 'support', 'bantuan', 'cs'],
  },
  {
    key: 'ngobrol',
    name: '💬︱ngobrol — Ruang Obrolan Umum Komunitas',
    channelName: '💬︱ngobrol',
    categoryLabel: 'COMMUNITY',
    group: 'notify_system',
    desc: 'Channel obrolan utama tempat berkumpul seluruh member server',
    aliases: ['general', 'chat umum', 'lobby'],
  },
  {
    key: 'audit-log',
    name: '📋︱audit-log — Channel Rahasia Log Keamanan Admin',
    channelName: '📋︱audit-log',
    categoryLabel: 'MODERATION',
    group: 'notify_system',
    desc: 'Channel khusus Admin pencatat pesan dihapus, diedit, perubahan role & keluar',
    aliases: ['log', 'security log', 'modlog'],
  },
  {
    key: 'server-stats',
    name: '📊 Server Stats Counter — Channel Angka Member & Online Realtime',
    channelName: '3 Channel Statistik Server',
    categoryLabel: 'STATISTIK SERVER',
    group: 'notify_system',
    desc: '3 channel counter terkunci di posisi atas (Total Member, Admin, Online)',
    aliases: ['stats', 'statistik', 'counter member'],
  },
];

function getAddFeatureDef(key) {
  return ADD_FEATURE_CATALOG.find((f) => f.key === String(key || '').toLowerCase()) || null;
}

/**
 * Cari atau buat kategori wadah yang cocok tanpa mengaktifkan paksa All-in-One template
 */
async function resolveTargetCategory(guild, def, customCategory = null) {
  if (customCategory && customCategory.type === ChannelType.GuildCategory) {
    return customCategory;
  }

  const allChannels = await guild.channels.fetch().catch(() => guild.channels.cache);
  const searchTerms = [
    def.categoryLabel.toLowerCase(),
    def.categoryLabel.split(' ')[0].toLowerCase(),
  ];
  if (def.categoryLabel === 'NOTIFIKASI') searchTerms.push('notify');
  if (def.categoryLabel === 'INFORMASI SERVER') searchTerms.push('get started', 'official');

  const existing = allChannels.find(
    (c) =>
      c &&
      c.type === ChannelType.GuildCategory &&
      searchTerms.some((term) => term.length >= 4 && c.name.toLowerCase().includes(term))
  );

  if (existing) return existing;

  return await guild.channels.create({
    name: def.categoryLabel,
    type: ChannelType.GuildCategory,
    permissionOverwrites: [
      {
        id: guild.roles.everyone.id,
        allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
      },
    ],
    reason: `Auto-create kategori untuk /add ${def.key}`,
  });
}

/**
 * Permission standar yang ramah untuk SEMUA jenis server:
 * - Jika server sudah memakai All-in-One (/setup), ikuti role Member.
 * - Jika server biasa (tanpa /setup All-in-One), buka akses untuk @everyone agar semua member langsung bisa pakai!
 */
function buildChannelOverwrites(guild, { readOnlyForMembers = false } = {}) {
  const cfg = getTemplateConfig(guild.id);
  const isAllInOne = Boolean(cfg?.allInOneConfigured && cfg?.roles?.memberId && guild.roles.cache.has(cfg.roles.memberId));

  const botAllow = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.EmbedLinks,
    PermissionFlagsBits.AttachFiles,
    PermissionFlagsBits.ManageMessages,
    PermissionFlagsBits.ReadMessageHistory,
    PermissionFlagsBits.AddReactions,
  ];

  if (isAllInOne) {
    const memberRoleId = cfg.roles.memberId;
    return [
      {
        id: guild.roles.everyone.id,
        deny: [PermissionFlagsBits.ViewChannel],
      },
      {
        id: memberRoleId,
        allow: readOnlyForMembers
          ? [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AddReactions]
          : [
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.ReadMessageHistory,
              PermissionFlagsBits.AttachFiles,
              PermissionFlagsBits.EmbedLinks,
              PermissionFlagsBits.AddReactions,
            ],
        deny: readOnlyForMembers ? [PermissionFlagsBits.SendMessages] : [],
      },
      {
        id: guild.client.user.id,
        allow: botAllow,
      },
    ];
  }

  // Server non-All-in-One: izinkan @everyone langsung melihat & menggunakan channel
  return [
    {
      id: guild.roles.everyone.id,
      allow: readOnlyForMembers
        ? [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AddReactions]
        : [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.AttachFiles,
            PermissionFlagsBits.EmbedLinks,
            PermissionFlagsBits.AddReactions,
          ],
      deny: readOnlyForMembers ? [PermissionFlagsBits.SendMessages] : [],
    },
    {
      id: guild.client.user.id,
      allow: botAllow,
    },
  ];
}

/**
 * Kirim embed panduan/panel jika channel masih kosong (atau belum punya panel tombol bot)
 */
async function sendGuideIfEmpty(channel, embed, components = [], pin = false) {
  try {
    const msgs = await channel.messages.fetch({ limit: 8 }).catch(() => null);
    const hasBotEmbed = msgs
      ? msgs.some((m) => m.author?.id === channel.client.user?.id && m.embeds?.length > 0)
      : false;
    if (!hasBotEmbed) {
      const payload = { embeds: [embed] };
      if (components.length > 0) payload.components = components;
      const sent = await channel.send(payload).catch(() => null);
      if (sent && pin) await sent.pin().catch(() => {});
      return sent;
    }
  } catch (_) {}
  return null;
}

/**
 * Eksekutor utama `/add <fitur>` — membuat channel, mengirim panel/panduan, dan menyambungkan database fitur!
 */
async function executeAddFeature(guild, featureKey, customCategory = null) {
  const def = getAddFeatureDef(featureKey);
  if (!def) {
    throw new Error(`Fitur "${featureKey}" tidak ditemukan.`);
  }

  const currentCfg = getTemplateConfig(guild.id);
  const channelsCfg = { ...(currentCfg.channels || {}) };
  const baseMeta = currentCfg.allInOneConfigured ? {} : { modularOnly: true };

  // === KHUSUS 1: AUDIT LOG ===
  if (def.key === 'audit-log') {
    const { setupAuditLog } = require('./logHelper');
    const res = await setupAuditLog(guild);
    return { def, channels: [res.channel], category: res.category };
  }

  // === KHUSUS 2: SERVER STATS COUNTER ===
  if (def.key === 'server-stats') {
    const { enableServerStats } = require('./serverStatsHelper');
    const res = await enableServerStats(guild);
    return {
      def,
      channels: [res.memberChannel, res.adminChannel, res.activeChannel].filter(Boolean),
      category: res.category,
    };
  }

  // === KHUSUS 3: NOTIF STREAM ===
  if (def.key === 'notif-stream') {
    setFeatureDisabled(guild.id, 'streamer', false);
    const { ensureStreamerChannel } = require('./streamerHelper');
    const ch = await ensureStreamerChannel(guild);
    if (!ch) throw new Error('Gagal membuat channel notif-stream. Pastikan bot memiliki izin Manage Channels.');
    if (customCategory) await ch.setParent(customCategory.id, { lockPermissions: false }).catch(() => {});
    channelsCfg.streamerId = ch.id;
    setTemplateConfig(guild.id, { ...baseMeta, channels: channelsCfg });
    return { def, channels: [ch], category: ch.parent };
  }

  // === KHUSUS 4: PAKET SEMUA SOSMED CONVERTER ===
  if (def.key === 'all-sosmed-convert') {
    setFeatureDisabled(guild.id, 'sosmed', false);
    const created = [];
    let cat = customCategory;
    for (const k of ['tiktok-convert', 'instagram-convert', 'facebook-convert', 'youtube-convert']) {
      const subRes = await executeAddFeature(guild, k, cat);
      if (!cat && subRes.category) cat = subRes.category;
      created.push(...subRes.channels);
    }
    return { def, channels: created, category: cat };
  }

  // === KHUSUS 5: PAKET SEMUA 13 MINI GAMES ===
  if (def.key === 'all-minigames') {
    setFeatureDisabled(guild.id, 'games', false);
    const allGameKeys = [
      'tebak-koin', 'tebak-angka', 'suit-jepang', 'gacha-slot', 'sambung-kata',
      'lengkapi-kalimat', 'tebak-karakter-ff', 'kuis-matematika', 'siapakah-aku',
      'susun-kata', 'tebak-gambar', 'tebak-game', 'tebak-logo',
    ];
    const created = [];
    let cat = customCategory;
    for (const k of allGameKeys) {
      const subRes = await executeAddFeature(guild, k, cat);
      if (!cat && subRes.category) cat = subRes.category;
      created.push(...subRes.channels);
    }
    return { def, channels: created, category: cat };
  }

  // Tentukan kategori tujuan
  const category = await resolveTargetCategory(guild, def, customCategory);

  // === KHUSUS 6: VOICE HUB (BUAT ROOM VOICE) ===
  if (def.key === 'buat-room-voice') {
    setFeatureDisabled(guild.id, 'voicehub', false);
    const voiceOverwrites = [
      {
        id: guild.roles.everyone.id,
        allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak],
      },
      {
        id: guild.client.user.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.Connect,
          PermissionFlagsBits.Speak,
          PermissionFlagsBits.MoveMembers,
          PermissionFlagsBits.ManageChannels,
        ],
      },
    ];

    const hubChannel = await getOrCreateChannel(guild, {
      name: '➕︱Buat Room Voice',
      type: ChannelType.GuildVoice,
      parentId: category.id,
      permissionOverwrites: voiceOverwrites,
    });

    const { setTempVoiceConfig } = require('./tempVoiceHelper');
    setTempVoiceConfig(guild.id, hubChannel.id, category.id);
    channelsCfg.hubVoiceId = hubChannel.id;
    setTemplateConfig(guild.id, { ...baseMeta, channels: channelsCfg });
    return { def, channels: [hubChannel], category };
  }

  // === KHUSUS 7: FORUM SHARELINK MUSIC ===
  if (def.key === 'sharelink-music') {
    const overwrites = buildChannelOverwrites(guild, { readOnlyForMembers: false });
    const sharelinkMusic = await getOrCreateChannel(guild, {
      name: '🎵︱sharelink-music',
      type: ChannelType.GuildForum,
      parentId: category.id,
      permissionOverwrites: overwrites,
    });

    if (sharelinkMusic.type === ChannelType.GuildForum) {
      const activeThreads = await sharelinkMusic.threads.fetchActive().catch(() => null);
      if (!activeThreads || activeThreads.threads.size === 0) {
        await sharelinkMusic.threads.create({
          name: 'Rekomendasi & Diskusi Playlist Musik',
          message: {
            embeds: [
              new EmbedBuilder()
                .setColor(0x5865F2)
                .setTitle('Forum Berbagi Link Musik & Playlist Komunitas')
                .setDescription(
                  `Selamat datang di Forum Musik **${guild.name}**!\n\n` +
                  `• Bagikan link playlist Spotify, YouTube Music, SoundCloud, atau Apple Music favoritmu.\n` +
                  `• Klik **Postingan Baru (New Post)** untuk membuat thread rekomendasi lagu!`
                )
                .setFooter({ text: 'FlyBot Music Community' })
                .setTimestamp(),
            ],
          },
        }).catch(() => {});
      }
    } else {
      await sendGuideIfEmpty(
        sharelinkMusic,
        new EmbedBuilder()
          .setColor(0x1DB954)
          .setTitle('Berbagi Link Musik & Rekomendasi Lagu')
          .setDescription('Bagikan link lagu, album, dan playlist Spotify / YouTube / SoundCloud favoritmu di sini!')
          .setFooter({ text: 'FlyBot Music Community' })
      );
    }

    channelsCfg.sharelinkMusicId = sharelinkMusic.id;
    setTemplateConfig(guild.id, { ...baseMeta, channels: channelsCfg });
    return { def, channels: [sharelinkMusic], category };
  }

  // Channel Read-Only untuk member biasa (Rules, Announcement, Help-Center, Start-Here, Select-Roles, Welcome, Leave, Levels, Achievements)
  const READ_ONLY_KEYS = new Set([
    'rules', 'start-here', 'select-roles', 'announcement', 'help-center',
    'welcome', 'leave', 'levels', 'achievements',
  ]);
  const overwrites = buildChannelOverwrites(guild, {
    readOnlyForMembers: READ_ONLY_KEYS.has(def.key),
  });

  const channel = await getOrCreateChannel(guild, {
    name: def.channelName,
    type: ChannelType.GuildText,
    parentId: category.id,
    permissionOverwrites: overwrites,
  });

  // === SAMBUNGKAN KONFIGURASI SPESIFIK & PANEL INTERAKTIF ===
  const { setGameConfig, getCoinGameRow, getNumberGameRow, getRpsGameRow, getSlotChannelRow, startNumberGuessing } = require('./gameHelper');
  const { QUIZ_GAMES, getQuizPanelEmbed, getQuizPanelRow } = require('./quizGamesHelper');

  switch (def.key) {
    case 'hd-foto': {
      setFeatureDisabled(guild.id, 'hd', false);
      const { setHdConfig } = require('./imageHdHelper');
      setHdConfig(guild.id, { categoryId: category.id, channelId: channel.id, enabled: true });
      channelsCfg.hdFotoId = channel.id;
      await sendGuideIfEmpty(
        channel,
        new EmbedBuilder()
          .setColor(0x5865F2)
          .setTitle('Studio Auto-HD Foto')
          .setDescription(
            '• Kirim atau upload **foto apa saja** ke channel ini, bot akan otomatis meningkatkan resolusi dan ketajamannya dengan AI Super-Resolution tanpa perlu ketik perintah!\n' +
            '• Tambahkan teks `2x` atau `4x` pada caption jika ingin memilih skala pembesaran.\n' +
            '• Chat dibersihkan otomatis setiap jam **00:00 WIB**.'
          )
          .setFooter({ text: 'FlyBot AI Super-Resolution Enhancer' }),
        [],
        true
      );
      break;
    }

    case 'remove-bg': {
      setFeatureDisabled(guild.id, 'removebg', false);
      channelsCfg.removeBgId = channel.id;
      await sendGuideIfEmpty(
        channel,
        new EmbedBuilder()
          .setColor(0x5865F2)
          .setTitle('Studio Auto Remove-BG')
          .setDescription(
            '• Kirim atau upload **foto apa saja** langsung di channel ini untuk menghapus latar belakang secara instan menjadi transparan (**PNG**)!\n' +
            '• Kamu juga bisa memakai perintah `/removebg` kapan saja.'
          )
          .setFooter({ text: 'FlyBot AI Background Remover' }),
        [],
        true
      );
      break;
    }

    case 'pinterest': {
      setFeatureDisabled(guild.id, 'pinterest', false);
      channelsCfg.pinterestId = channel.id;
      await sendGuideIfEmpty(
        channel,
        new EmbedBuilder()
          .setColor(0xE60023)
          .setTitle('Galeri Pencarian Gambar Pinterest')
          .setDescription(
            '• Ketik **kata kunci pencarian apa saja** langsung di channel ini (contoh: `anime aesthetic`, `cyberpunk wallpaper`), bot akan langsung menampilkan galeri gambar dengan tombol navigasi!\n' +
            '• Atau gunakan perintah `/pinterest [query]`.'
          )
          .setFooter({ text: 'FlyBot Pinterest Search Explorer' }),
        [],
        true
      );
      break;
    }

    case 'ai-generating': {
      setFeatureDisabled(guild.id, 'aigenerating', false);
      channelsCfg.aiGeneratingId = channel.id;
      await sendGuideIfEmpty(
        channel,
        new EmbedBuilder()
          .setColor(0x5865F2)
          .setTitle('Studio AI Generating Serba Bisa')
          .setDescription(
            '• Ketik pertanyaan, materi tugas, error koding, atau ide kreatif langsung di channel ini tanpa perlu mention bot.\n' +
            '• FlyBot AI akan langsung menyiapkan jawaban privat khusus untuk kamu!'
          )
          .setFooter({ text: 'FlyBot Neural Intelligence' }),
        [],
        true
      );
      break;
    }

    case 'ai-prompt': {
      setFeatureDisabled(guild.id, 'aiprompt', false);
      channelsCfg.aiPromptId = channel.id;
      await sendGuideIfEmpty(
        channel,
        new EmbedBuilder()
          .setColor(0x57F287)
          .setTitle('Studio Prompt Engineering AI')
          .setDescription(
            '• Ketik ide gambar atau konsep visual kamu di sini.\n' +
            '• FlyBot AI akan meracik **Prompt Bahasa Inggris**, **Negative Prompt**, dan parameter kamera siap salin untuk Midjourney / Stable Diffusion!'
          )
          .setFooter({ text: 'FlyBot Master Prompt Studio' }),
        [],
        true
      );
      break;
    }

    case 'ai-fanart': {
      setFeatureDisabled(guild.id, 'fanart', false);
      channelsCfg.aiFanartId = channel.id;
      await sendGuideIfEmpty(
        channel,
        new EmbedBuilder()
          .setColor(0xEB459E)
          .setTitle('Studio AI Fanart & Review Seni Visual')
          .setDescription(
            '• Kirim karya gambar/ilustrasi kamu untuk dibedah komposisi & warnanya oleh AI Vision.\n' +
            '• Atau ketik nama karakter/tema untuk dibuatkan konsep fanart kreatif!'
          )
          .setFooter({ text: 'FlyBot Visual Art Reviewer' }),
        [],
        true
      );
      break;
    }

    case 'stalk': {
      setFeatureDisabled(guild.id, 'stalk', false);
      channelsCfg.stalkId = channel.id;
      await sendGuideIfEmpty(
        channel,
        new EmbedBuilder()
          .setColor(0x5865F2)
          .setTitle('Arena Khusus Stalk Profil Akun')
          .setDescription(
            'Gunakan perintah `/stalk` di channel ini untuk mengecek profil publik secara privat:\n' +
            '• Mobile Legends (`mlbb`), Roblox, TikTok, Discord, GitHub, Twitter/X, dan Minecraft.'
          )
          .setFooter({ text: 'Ketik /stalk untuk mulai mencari profil' }),
        [],
        true
      );
      break;
    }

    case 'tiktok-convert':
    case 'instagram-convert':
    case 'facebook-convert':
    case 'youtube-convert': {
      setFeatureDisabled(guild.id, 'sosmed', false);
      const mapInfo = {
        'tiktok-convert': { cfgKey: 'tiktokConvertId', title: 'TikTok Video Downloader (No Watermark)', color: 0xFE2C55, label: 'TikTok' },
        'instagram-convert': { cfgKey: 'instagramConvertId', title: 'Instagram Reels & Video Downloader', color: 0xE1306C, label: 'Instagram' },
        'facebook-convert': { cfgKey: 'facebookConvertId', title: 'Facebook Video & Reels Downloader', color: 0x1877F2, label: 'Facebook' },
        'youtube-convert': { cfgKey: 'youtubeConvertId', title: 'YouTube Shorts & Video Downloader', color: 0xFF0000, label: 'YouTube' },
      }[def.key];
      channelsCfg[mapInfo.cfgKey] = channel.id;
      await sendGuideIfEmpty(
        channel,
        new EmbedBuilder()
          .setColor(mapInfo.color)
          .setTitle(mapInfo.title)
          .setDescription(
            `• Cukup **tempel dan kirim link video ${mapInfo.label}** ke channel ini.\n` +
            `• FlyBot akan otomatis mengunduh dan mengirimkan videonya langsung ke chat!\n` +
            `• Chat dibersihkan otomatis setiap jam **00:00 WIB**.`
          )
          .setFooter({ text: `FlyBot ${mapInfo.label} Converter` }),
        [],
        true
      );
      break;
    }

    case 'play-music': {
      setFeatureDisabled(guild.id, 'music', false);
      channelsCfg.playMusicId = channel.id;
      await sendGuideIfEmpty(
        channel,
        new EmbedBuilder()
          .setColor(0x1DB954)
          .setTitle('Arena Pemutar Musik HD')
          .setDescription(
            '• Gabung ke Voice Channel lalu ketik `/play <judul lagu / link>` di sini untuk memutar musik jernih!\n' +
            '• Mendukung pencarian lagu, Spotify, YouTube, Deezer, dan SoundCloud.\n' +
            '• Kontrol lengkap: `/pause`, `/resume`, `/skip`, `/queue`, `/shuffle`, `/repeat`, `/volume`, `/stop`.'
          )
          .setFooter({ text: 'FlyBot HD Audio Engine' }),
        [],
        true
      );
      break;
    }

    case 'tebak-koin': {
      setFeatureDisabled(guild.id, 'games', false);
      channelsCfg.coinId = channel.id;
      setGameConfig(guild.id, { coinChannelId: channel.id, enabled: true });
      await sendGuideIfEmpty(
        channel,
        new EmbedBuilder()
          .setColor(0x5865F2)
          .setTitle('🪙 Arena Tebak Koin')
          .setDescription('Pilih sisi **Gambar** atau **Angka** lewat tombol di bawah (atau ketik `gambar` / `angka` di chat) dan raih **+50 Koin & +30 XP**!')
          .setFooter({ text: 'Klik tombol di bawah untuk bermain!' }),
        [getCoinGameRow()],
        true
      );
      break;
    }

    case 'tebak-angka': {
      setFeatureDisabled(guild.id, 'games', false);
      channelsCfg.numberId = channel.id;
      setGameConfig(guild.id, { numberChannelId: channel.id, enabled: true });
      startNumberGuessing(guild.id, guild.client.user.id);
      await sendGuideIfEmpty(
        channel,
        new EmbedBuilder()
          .setColor(0x5865F2)
          .setTitle('🔢 Arena Tebak Angka (1 - 100)')
          .setDescription('Ketik angka tebakanmu (**1 sampai 100**) langsung di chat channel ini untuk menebak angka rahasia dan menangkan hingga **+200 Koin & +100 XP**!')
          .setFooter({ text: 'Ketik angka 1-100 langsung di chat!' }),
        [getNumberGameRow()],
        true
      );
      break;
    }

    case 'suit-jepang': {
      setFeatureDisabled(guild.id, 'games', false);
      channelsCfg.rpsId = channel.id;
      setGameConfig(guild.id, { rpsChannelId: channel.id, enabled: true });
      await sendGuideIfEmpty(
        channel,
        new EmbedBuilder()
          .setColor(0x5865F2)
          .setTitle('✌️ Arena Suit Jepang (Gunting Batu Kertas)')
          .setDescription('Klik tombol **Batu**, **Kertas**, atau **Gunting** di bawah (atau ketik di chat) untuk berduel melawan FlyBot berhadiah Koin & XP!')
          .setFooter({ text: 'Pilih gerakanmu di bawah!' }),
        [getRpsGameRow()],
        true
      );
      break;
    }

    case 'gacha-slot': {
      setFeatureDisabled(guild.id, 'slot', false);
      channelsCfg.slotId = channel.id;
      setGameConfig(guild.id, { slotChannelId: channel.id, enabled: true });
      await sendGuideIfEmpty(
        channel,
        new EmbedBuilder()
          .setColor(0x5865F2)
          .setTitle('🎰 Arena Mesin Slot Buah 777')
          .setDescription('Klik tombol nominal taruhan di bawah atau ketik `/slot` untuk memutar mesin slot dan raih **JACKPOT 777 (15x Lipat)** + Bonus XP!')
          .setFooter({ text: 'FlyBot Gacha Slot 777' }),
        [getSlotChannelRow()],
        true
      );
      break;
    }

    case 'sambung-kata': {
      setFeatureDisabled(guild.id, 'sambungkata', false);
      channelsCfg.sambungKataId = channel.id;
      setGameConfig(guild.id, { sambungKataChannelId: channel.id, enabled: true });
      const { getSambungKataPanelEmbed, getSambungKataActionRow } = require('./sambungKataHelper');
      await sendGuideIfEmpty(channel, getSambungKataPanelEmbed(guild), [getSambungKataActionRow()], true);
      break;
    }

    case 'lengkapi-kalimat':
    case 'tebak-karakter-ff':
    case 'kuis-matematika':
    case 'siapakah-aku':
    case 'susun-kata':
    case 'tebak-gambar':
    case 'tebak-game':
    case 'tebak-logo': {
      setFeatureDisabled(guild.id, 'games', false);
      const qKeyMap = {
        'lengkapi-kalimat': 'lengkapikalimat',
        'tebak-karakter-ff': 'karakterff',
        'kuis-matematika': 'mtk',
        'siapakah-aku': 'siapakahaku',
        'susun-kata': 'susunkata',
        'tebak-gambar': 'tebakgambar',
        'tebak-game': 'tebakgame',
        'tebak-logo': 'tebaklogo',
      };
      const qGame = QUIZ_GAMES[qKeyMap[def.key]];
      if (qGame) {
        channelsCfg[qGame.configKey] = channel.id;
        setGameConfig(guild.id, { [qGame.configKey]: channel.id, enabled: true });
        await sendGuideIfEmpty(channel, getQuizPanelEmbed(guild, qGame), [getQuizPanelRow(qGame.key)], true);
      }
      break;
    }

    case 'welcome': {
      setFeatureDisabled(guild.id, 'welcome', false);
      channelsCfg.welcomeId = channel.id;
      const { setGuildConfig } = require('./welcomeHelper');
      setGuildConfig(guild.id, { welcomeChannel: channel.id });
      break;
    }

    case 'leave': {
      setFeatureDisabled(guild.id, 'leave', false);
      channelsCfg.leaveId = channel.id;
      const { setGuildConfig } = require('./welcomeHelper');
      setGuildConfig(guild.id, { leaveChannel: channel.id });
      break;
    }

    case 'levels': {
      setFeatureDisabled(guild.id, 'level', false);
      channelsCfg.levelsId = channel.id;
      channelsCfg.levelUpId = channel.id;
      const { setLevelConfig } = require('./levelingHelper');
      setLevelConfig(guild.id, { levelUpChannel: channel.id });
      await sendGuideIfEmpty(
        channel,
        new EmbedBuilder()
          .setColor(0x57F287)
          .setTitle('🔝 Papan Notifikasi Naik Level (Level Up)')
          .setDescription(
            'Setiap pesan dan aktivitas kamu di server menghasilkan XP!\n' +
            'Notifikasi kenaikan level member akan disiarkan otomatis di channel ini.\n\n' +
            '• Cek profil level: `/profile`  •  Peringkat server: `/leaderboard`'
          )
          .setFooter({ text: 'Notifikasi Otomatis Leveling Server' })
      );
      break;
    }

    case 'achievements': {
      setFeatureDisabled(guild.id, 'achievement', false);
      channelsCfg.achievementsId = channel.id;
      const { setLevelConfig } = require('./levelingHelper');
      setLevelConfig(guild.id, { achievementChannel: channel.id });
      await sendGuideIfEmpty(
        channel,
        new EmbedBuilder()
          .setColor(0xFEE75C)
          .setTitle('🏆 Papan Notifikasi Pencapaian (Achievements)')
          .setDescription(
            'Raih berbagai badge prestasi dengan aktif mengobrol dan bermain mini games!\n' +
            'Setiap pencapaian baru member akan diumumkan otomatis di channel ini.'
          )
          .setFooter({ text: 'Notifikasi Otomatis Achievements Server' })
      );
      break;
    }

    case 'rules': {
      channelsCfg.rulesId = channel.id;
      const agreeBtn = new ButtonBuilder()
        .setCustomId('rule_agree_btn')
        .setLabel('Saya Menyetujui Peraturan')
        .setStyle(ButtonStyle.Success);
      await sendGuideIfEmpty(
        channel,
        new EmbedBuilder()
          .setColor(0x5865F2)
          .setTitle(`📜 TATA TERTIB & PERATURAN • ${guild.name}`)
          .setDescription(
            `Selamat datang di **${guild.name}**! Demi kenyamanan bersama, mohon patuhi aturan berikut:\n\n` +
            `**1. Saling Menghargai & Sopan Santun** — Dilarang SARA, hate speech, maupun perundungan.\n` +
            `**2. Dilarang Spam & Flooding** — Jangan spam pesan, tag massal, atau ear-rape di voice.\n` +
            `**3. Konten Aman (SFW Only)** — Dilarang konten NSFW, gore, atau melanggar hukum.\n` +
            `**4. Dilarang Promosi Tanpa Izin & Phishing** — Jangan sebar link penipuan/promosi liar.\n` +
            `**5. Gunakan Channel Sesuai Fungsi** — Patuhi arahan Moderator & Staff server.`
          )
          .setFooter({ text: `${guild.name} • Safe & Friendly Community` }),
        [new ActionRowBuilder().addComponents(agreeBtn)]
      );
      break;
    }

    case 'start-here': {
      setFeatureDisabled(guild.id, 'verif', false);
      channelsCfg.startHereId = channel.id;
      channelsCfg.verifId = channel.id;
      const verifiedRole = await getOrCreateRole(guild, { name: 'Terverifikasi', color: 0x57F287, hoist: false });
      const { setVerifConfig } = require('./verifHelper');
      setVerifConfig(guild.id, {
        verifiedRoleId: verifiedRole.id,
        roleId: verifiedRole.id,
        verifChannelId: channel.id,
        channelId: channel.id,
        enabled: true,
      });
      const verifyBtn = new ButtonBuilder()
        .setCustomId('btn_do_verify')
        .setLabel('Verifikasi Sekarang')
        .setStyle(ButtonStyle.Success);
      await sendGuideIfEmpty(
        channel,
        new EmbedBuilder()
          .setColor(0x57F287)
          .setTitle(`Verifikasi Akses Server • ${guild.name}`)
          .setDescription('Klik tombol hijau **Verifikasi Sekarang** di bawah ini untuk memverifikasi akun kamu di server.')
          .setFooter({ text: `${guild.name} • Verifikasi Otomatis FlyBot` }),
        [new ActionRowBuilder().addComponents(verifyBtn)]
      );
      break;
    }

    case 'select-roles': {
      channelsCfg.selectRolesId = channel.id;
      const maleRole = await getOrCreateRole(guild, { name: 'Laki-laki', color: 0x3498DB, hoist: true });
      const femaleRole = await getOrCreateRole(guild, { name: 'Perempuan', color: 0xE91E63, hoist: true });
      const genderRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('role_gender_male').setLabel('👦 Laki-laki').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('role_gender_female').setLabel('👧 Perempuan').setStyle(ButtonStyle.Secondary)
      );
      await sendGuideIfEmpty(
        channel,
        new EmbedBuilder()
          .setColor(0x5865F2)
          .setTitle('Pilih Role Gender Kamu')
          .setDescription(
            `Klik salah satu tombol di bawah untuk mengambil role identitas kamu:\n\n` +
            `• 👦 **Laki-laki** — <@&${maleRole.id}>\n` +
            `• 👧 **Perempuan** — <@&${femaleRole.id}>`
          )
          .setFooter({ text: 'Klik tombol di bawah untuk memilih' }),
        [genderRow]
      );
      break;
    }

    case 'announcement': {
      channelsCfg.announcementId = channel.id;
      await sendGuideIfEmpty(
        channel,
        new EmbedBuilder()
          .setColor(0x5865F2)
          .setTitle(`📣 Papan Pengumuman Resmi • ${guild.name}`)
          .setDescription('Seluruh informasi penting, update, dan pengumuman resmi server akan disiarkan di channel ini.')
          .setTimestamp()
      );
      break;
    }

    case 'help-center': {
      setFeatureDisabled(guild.id, 'ticket', false);
      channelsCfg.ticketId = channel.id;
      const ticketBtn = new ButtonBuilder()
        .setCustomId('btn_create_ticket')
        .setLabel('Buat Tiket')
        .setStyle(ButtonStyle.Primary);
      const sent = await sendGuideIfEmpty(
        channel,
        new EmbedBuilder()
          .setColor(0x5865F2)
          .setTitle('🎫 Pusat Bantuan & Tiket Support')
          .setDescription('Butuh bantuan Admin/Staff? Klik tombol **Buat Tiket** di bawah untuk membuka ruang obrolan privat.')
          .setFooter({ text: `${guild.name} • Sistem Tiket Bantuan` }),
        [new ActionRowBuilder().addComponents(ticketBtn)]
      );
      const { setGuildTicketConfig } = require('./ticketHelper');
      setGuildTicketConfig(guild.id, {
        panelChannelId: channel.id,
        categoryId: category.id,
        ...(sent ? { messageId: sent.id } : {}),
        enabled: true,
      });
      break;
    }

    case 'ngobrol':
    default:
      break;
  }

  setTemplateConfig(guild.id, {
    ...baseMeta,
    channels: channelsCfg,
  });

  return { def, channels: [channel], category };
}

module.exports = {
  ADD_FEATURE_CATALOG,
  getAddFeatureDef,
  executeAddFeature,
};
