const { LavalinkManager, LavalinkNode } = require('lavalink-client');
const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
} = require('discord.js');
const { isPatroliActive } = require('./patroliHelper');

// Patch bug internal lavalink-client v2.11.0 agar tidak menyebabkan spam Unhandled Rejection / Uncaught Exception:
// 1. LavalinkNode.open: race condition saat this.socket sudah null ketika event 'open' berjalan -> TypeError: Cannot read properties of null (reading 'on')
// 2. LavalinkNode.error: memanggil this.socket.close(500, ...) padahal 500 bukan kode WebSocket valid -> TypeError: First argument must be a valid error code number
if (LavalinkNode?.prototype && !LavalinkNode.prototype.__flybotPatched) {
  const origOpen = LavalinkNode.prototype.open;
  LavalinkNode.prototype.open = async function patchedOpen(...args) {
    if (!this.socket) return;
    try {
      return await origOpen.apply(this, args);
    } catch (err) {
      const msg = err?.message || String(err);
      if (
        msg.includes("Cannot read properties of null") ||
        msg.includes("does not provide any /v4/info") ||
        msg.includes("does not provide any /v3/info")
      ) {
        console.warn(`[LAVALINK v4] Node '${this.id}' open dilewati (${msg}), menunggu reconnect...`);
        return;
      }
      throw err;
    }
  };

  LavalinkNode.prototype.error = function patchedError(error) {
    if (!error) return;
    this.NodeManager.emit('error', this, error);
    this.reconnectionState = 'IDLE';
    if (this.options?.closeOnError) {
      if (this.heartBeatInterval) clearInterval(this.heartBeatInterval);
      if (this.pingTimeout) clearTimeout(this.pingTimeout);
      try {
        if (this.socket && this.socket.readyState <= 1) {
          this.socket.close(4000, 'Node-Error - Force Reconnect');
        } else {
          this.socket?.terminate?.();
        }
      } catch (_) {
        try {
          this.socket?.terminate?.();
        } catch (__) {}
      }
      return;
    }
    this.reconnect();
  };

  LavalinkNode.prototype.__flybotPatched = true;
}

/**
 * Format durasi milidetik ke bentuk string mm:ss atau hh:mm:ss
 * @param {number} ms
 * @returns {string}
 */
function formatDuration(ms) {
  if (!ms || isNaN(ms) || ms < 0) return '00:00';
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
  }
  return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
}

/**
 * Cek apakah URL adalah link YouTube / YouTube Music
 */
function isYouTubeUrl(url) {
  if (!url) return false;
  return /^(https?:\/\/)?(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//i.test(url.trim());
}

/**
 * Bersihkan judul video YouTube dari kata tambahan agar pencarian audio akurat
 */
function cleanTrackSearchTitle(rawTitle, rawAuthor = '') {
  const title = String(rawTitle || '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\([^)]*(official|video|audio|lyrics?|hd|4k|hq|mv|visualizer|explicit|anthem|friendzone)[^)]*\)/gi, '')
    .replace(/\b(official\s+friendzone\s+anthem|official\s+music\s+video|official\s+video|official\s+audio|lyric\s+video|lyrics?)\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  let finalTitle = title;
  const authorClean = String(rawAuthor || '')
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/VEVO$/i, '')
    .trim();

  if (authorClean && finalTitle && !finalTitle.toLowerCase().includes(authorClean.toLowerCase())) {
    finalTitle = `${authorClean} - ${finalTitle}`;
  }
  return finalTitle || String(rawTitle || '').trim();
}

/**
 * Parse teks durasi "4:03" atau "1:02:15" menjadi milidetik
 */
function parseDurationTextToMs(text) {
  if (!text) return 0;
  const parts = String(text).trim().split(':').map((n) => parseInt(n, 10));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 3) return (parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000;
  if (parts.length === 2) return (parts[0] * 60 + parts[1]) * 1000;
  return 0;
}

/**
 * Fallback lokal ekstraksi daftar lagu Playlist YouTube langsung via youtubei.js
 * (Mendukung format baru YouTube LockupView & format lama PlaylistVideo — 100% jalan walau IP Lavalink diblokir YouTube!)
 */
async function fetchYouTubePlaylistLocal(listId, manager, requester) {
  try {
    const { Innertube } = require('youtubei.js');
    const yt = await Innertube.create({ retrieve_player: false });
    const pl = await yt.getPlaylist(listId);
    if (!pl || !Array.isArray(pl.videos) || pl.videos.length === 0) return null;

    const playlistName = pl.info?.title || 'YouTube Playlist';
    const items = [];

    for (const v of pl.videos.slice(0, 50)) {
      let id = v.id || v.content_id || null;
      let title = '';
      let author = '';
      let durationMs = 0;
      let artworkUrl = null;

      if (v.type === 'LockupView' || v.metadata?.title) {
        title = v.metadata?.title?.text || v.metadata?.title?.toString?.() || '';
        author =
          v.metadata?.metadata?.metadata_rows?.[0]?.metadata_parts?.[0]?.text?.text || '';
        artworkUrl = v.content_image?.image?.[0]?.url || null;
        const badgeText = v.content_image?.overlays?.[0]?.badges?.[0]?.text || '';
        durationMs = parseDurationTextToMs(badgeText);
      } else {
        title = v.title?.text || v.title?.toString?.() || '';
        author = v.author?.name || '';
        durationMs = (v.duration?.seconds || 0) * 1000;
        artworkUrl = v.thumbnails?.[0]?.url || null;
      }

      if (!title || title === '[Private video]' || title === '[Deleted video]') continue;
      const vidId = id || `${Date.now()}_${items.length}`;
      const uri = id ? `https://www.youtube.com/watch?v=${id}` : `https://www.youtube.com/playlist?list=${listId}`;

      const unresolved = manager.utils.buildUnresolvedTrack(
        {
          title,
          author,
          duration: durationMs,
          uri,
          artworkUrl: artworkUrl || (id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : null),
          sourceName: 'youtube',
          identifier: vidId,
        },
        requester
      );
      items.push(unresolved);
    }

    if (items.length === 0) return null;
    return {
      loadType: 'playlist',
      playlist: { name: playlistName, title: playlistName },
      tracks: items,
    };
  } catch (err) {
    console.warn('[LOCAL YT PLAYLIST FALLBACK WARN]:', err.message);
    return null;
  }
}

/**
 * Pastikan seluruh node yang connected sudah punya node.info (auto-heal jika ON-OPEN-FETCH timeout atau sehabis /update hot-reload)
 */
async function ensureNodesHealthy(manager) {
  if (!manager?.nodeManager?.nodes) return;

  // Jika bot di-update pakai /update (tanpa restart), otomatis suntikkan node jirayu-v4 jika belum terdaftar!
  if (!manager.nodeManager.nodes.has('jirayu-v4')) {
    try {
      const newNode = manager.nodeManager.createNode({
        id: 'jirayu-v4',
        host: 'lavalink.jirayu.net',
        port: 13592,
        authorization: 'youshallnotpass',
        secure: false,
        requestTimeout: 20000,
        retryDelay: 8000,
        retryAmount: 50,
      });
      newNode.connect();
    } catch (_) {}
  }

  await Promise.all(
    [...manager.nodeManager.nodes.values()].map(async (n) => {
      if (n.connected && !n.info) {
        try {
          const info = await n.fetchInfo();
          if (info) n.info = info;
        } catch (_) {}
      }
    })
  );
}

/**
 * Ambil metadata judul & channel dari YouTube oEmbed (bebas blokir login/bot YouTube)
 */
async function fetchYouTubeOembedMeta(url) {
  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`;
    const res = await fetch(oembedUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) FlyBot/2.0' },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data?.title) {
      return {
        title: data.title,
        author: data.author_name || '',
        thumbnail: data.thumbnail_url || null,
      };
    }
  } catch (_) {}
  return null;
}

/**
 * Pilih track terbaik yang dijamin bersuara penuh (hindari preview 30 detik, Go+ stub, & track yang baru gagal)
 */
function pickBestPlayableTrack(tracks, source, excludeIds = new Set()) {
  if (!Array.isArray(tracks) || tracks.length === 0) return null;

  const candidates = tracks.filter(
    (t) =>
      t &&
      !excludeIds.has(t.info?.identifier) &&
      !excludeIds.has(t.info?.uri)
  );
  if (candidates.length === 0) return null;

  if (source === 'scsearch') {
    const fullCommunityTrack = candidates.find(
      (t) =>
        !t.pluginInfo?.isPreview &&
        !t.pluginInfo?.albumName &&
        (t.info?.duration || 0) >= 45000
    );
    if (fullCommunityTrack) return fullCommunityTrack;

    const nonPreviewTrack = candidates.find(
      (t) => !t.pluginInfo?.isPreview && (t.info?.duration || 0) >= 45000
    );
    if (nonPreviewTrack) return nonPreviewTrack;
  }

  const validDurationTrack = candidates.find(
    (t) => !t.pluginInfo?.isPreview && (t.info?.duration || 0) >= 35000
  );
  return validDurationTrack || candidates[0];
}

/**
 * Cek apakah node Lavalink benar-benar siap (connected DAN node.info sudah terisi sehingga tidak error 'No Lavalink Node was provided')
 */
function isNodeReady(node, requiredSource = null) {
  if (!node || !node.connected || !node.info) return false;
  if (requiredSource && Array.isArray(node.info.sourceManagers)) {
    const srcMap = {
      dzsearch: 'deezer',
      scsearch: 'soundcloud',
      spsearch: 'spotify',
      ytsearch: 'youtube',
    };
    const needed = srcMap[requiredSource];
    if (needed && !node.info.sourceManagers.includes(needed)) return false;
  }
  return true;
}

/**
 * Konversi 1 track YouTube mentah di antrean menjadi track siap putar (Utamakan Deezer Studio -> SoundCloud Full)
 */
async function resolveRawYouTubeTrack(player, ytTrack, excludeIds = new Set()) {
  if (!ytTrack) return ytTrack;
  const cleanQ = cleanTrackSearchTitle(ytTrack.info?.title, ytTrack.info?.author);
  const srcOrder = ['dzsearch', 'scsearch', 'spsearch'];

  const allNodes = [];
  if (isNodeReady(player.node)) allNodes.push(player.node);
  if (player.LavalinkManager?.nodeManager?.nodes) {
    for (const [, n] of player.LavalinkManager.nodeManager.nodes) {
      if (isNodeReady(n) && n.id !== player.node?.id) allNodes.push(n);
    }
  }

  for (const src of srcOrder) {
    for (const node of allNodes) {
      if (!isNodeReady(node, src)) continue;
      try {
        const res = await node.search({ query: cleanQ, source: src }, ytTrack.requester);
        if (res?.tracks?.length) {
          const picked = pickBestPlayableTrack(res.tracks, src, excludeIds);
          if (picked) return picked;
        }
      } catch (_) {}
    }
  }
  return ytTrack;
}

/**
 * Skip lagu dengan aman: jika lagu berikutnya berasal dari playlist YouTube mentah, konversi dulu sebelum diputar!
 */
async function skipTrackSafely(player) {
  const nextRaw = player.queue.tracks[0];
  if (!nextRaw) {
    if (player.repeatMode === 'queue' && player.queue.previous?.length > 0) {
      await player.skip();
      return null;
    }
    await player.stopPlaying(true, false).catch(async () => {
      await player.skip().catch(() => {});
    });
    return null;
  }

  if (nextRaw.info?.sourceName === 'youtube') {
    const resolved = await resolveRawYouTubeTrack(player, nextRaw);
    player.queue.tracks.shift();
    await player.play({ clientTrack: resolved });
    return resolved;
  }

  await player.skip();
  return nextRaw;
}

/**
 * Bangun Embed NOW PLAYING standar
 */
function buildNowPlayingEmbed(player, track) {
  const requesterStr = track.requester?.id
    ? `<@${track.requester.id}>`
    : (track.requester?.tag || track.requester?.username || 'User');

  const titleClean = track.info.title.length > 250
    ? track.info.title.substring(0, 247) + '...'
    : track.info.title;

  const repeatLabel =
    player.repeatMode === 'track'
      ? 'Lagu'
      : player.repeatMode === 'queue'
        ? 'Antrean'
        : 'Off';

  const embed = new EmbedBuilder()
    .setColor(player.paused ? 0xFEE75C : 0x1DB954)
    .setAuthor({ name: player.paused ? 'PAUSED' : 'NOW PLAYING' })
    .setTitle(titleClean)
    .setURL(track.info.uri || null)
    .setDescription(`> Voice Channel: <#${player.voiceChannelId}>`)
    .addFields(
      { name: 'Artis', value: `\`${track.info.author || 'Tidak Diketahui'}\``, inline: true },
      { name: 'Durasi', value: `\`${formatDuration(track.info.duration)}\``, inline: true },
      { name: 'Pemohon', value: requesterStr, inline: true },
      { name: 'Volume', value: `\`${player.volume}%\``, inline: true },
      { name: 'Sumber', value: `\`${(track.info.sourceName || 'Audio').toUpperCase()}\``, inline: true },
      { name: 'Antrean / Loop', value: `\`${player.queue.tracks.length} lagu • ${repeatLabel}\``, inline: true }
    )
    .setFooter({ text: 'FlyBot HD Music • Gunakan tombol di bawah untuk kontrol musik' })
    .setTimestamp();

  if (track.info.artworkUrl) {
    embed.setThumbnail(track.info.artworkUrl);
  }
  return embed;
}

/**
 * Bangun 2 Baris Tombol Kontrol Musik Lengkap (10 Tombol Interaktif)
 */
function buildMusicControlRows(player, disabled = false) {
  const isPaused = Boolean(player?.paused);
  const repeatMode = player?.repeatMode || 'off';
  const loopLabel =
    repeatMode === 'track'
      ? 'Loop: Lagu'
      : repeatMode === 'queue'
        ? 'Loop: Antrean'
        : 'Loop: Off';
  const loopStyle = repeatMode === 'off' ? ButtonStyle.Secondary : ButtonStyle.Success;

  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('btn_music_prev')
      .setLabel('Prev')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('btn_music_pause_toggle')
      .setLabel(isPaused ? 'Resume' : 'Pause')
      .setStyle(isPaused ? ButtonStyle.Success : ButtonStyle.Primary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('btn_music_skip')
      .setLabel('Skip')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('btn_music_shuffle')
      .setLabel('Acak')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('btn_music_queue')
      .setLabel(`Queue (${player?.queue?.tracks?.length || 0})`)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled)
  );

  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('btn_music_loop')
      .setLabel(loopLabel)
      .setStyle(loopStyle)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('btn_music_voldown')
      .setLabel('Vol -')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('btn_music_volup')
      .setLabel('Vol +')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('btn_music_replay')
      .setLabel('Ulang')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('btn_music_stop')
      .setLabel('Stop')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled)
  );

  return [row1, row2];
}

/**
 * Bangun tampilan halaman daftar antrean (Queue Pagination)
 */
function buildQueuePagePayload(player, page = 0) {
  const currentSong = player.queue.current;
  const tracks = player.queue.tracks || [];
  const perPage = 10;
  const totalPages = Math.max(1, Math.ceil(tracks.length / perPage));
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const slice = tracks.slice(safePage * perPage, (safePage + 1) * perPage);

  const totalTracks = (currentSong ? 1 : 0) + tracks.length;
  const totalDurationMs =
    (currentSong?.info?.duration || 0) +
    tracks.reduce((acc, t) => acc + (t.info?.duration || 0), 0);

  const repeatLabel =
    player.repeatMode === 'track' ? 'Lagu' : player.repeatMode === 'queue' ? 'Antrean' : 'Off';

  const listStr =
    slice.length > 0
      ? slice
          .map((song, idx) => {
            const num = safePage * perPage + idx + 1;
            const tTitle = song.info.title.length > 55 ? song.info.title.slice(0, 52) + '...' : song.info.title;
            return `\`${num}.\` **${tTitle}** • \`${formatDuration(song.info.duration)}\``;
          })
          .join('\n')
      : '*(Tidak ada lagu berikutnya di antrean)*';

  const embed = new EmbedBuilder()
    .setColor(0x5865F2)
    .setAuthor({ name: 'SERVER MUSIC QUEUE' })
    .setTitle(`Daftar Antrean Musik (Halaman ${safePage + 1}/${totalPages})`)
    .setDescription(
      (currentSong
        ? `**Sedang Diputar:**\n[**${currentSong.info.title}**](${currentSong.info.uri || 'https://discord.com'})\n` +
          `Artis: \`${currentSong.info.author || 'Tidak Diketahui'}\` • Durasi: \`${formatDuration(currentSong.info.duration)}\`\n\n`
        : '') +
      `**Antrean Selanjutnya (${tracks.length} lagu):**\n${listStr}`
    )
    .setFooter({
      text: `Total: ${totalTracks} lagu (${formatDuration(totalDurationMs)}) • Loop: ${repeatLabel} • Volume: ${player.volume}%`,
    })
    .setTimestamp();

  if (currentSong?.info?.artworkUrl) {
    embed.setThumbnail(currentSong.info.artworkUrl);
  }

  const navRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`btn_music_qpage_${safePage - 1}`)
      .setLabel('Sebelumnya')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(safePage <= 0),
    new ButtonBuilder()
      .setCustomId(`btn_music_qpage_${safePage + 1}`)
      .setLabel('Berikutnya')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(safePage >= totalPages - 1),
    new ButtonBuilder()
      .setCustomId('btn_music_shuffle')
      .setLabel('Acak Antrean')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(tracks.length <= 1),
    new ButtonBuilder()
      .setCustomId('btn_music_skip')
      .setLabel('Skip Lagu')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!currentSong)
  );

  return { embeds: [embed], components: [navRow] };
}

/**
 * Handler terpusat seluruh tombol `btn_music_*`
 */
async function handleMusicControlButton(interaction) {
  const customId = interaction.customId;
  const lavalink = interaction.client.lavalink;
  const player = lavalink?.getPlayer(interaction.guildId);

  // Tombol Queue & Navigasi Halaman Queue boleh dilihat siapa saja di channel
  if (customId === 'btn_music_queue' || customId.startsWith('btn_music_qpage_')) {
    if (!player || (!player.queue.current && player.queue.tracks.length === 0)) {
      return interaction.reply({
        content: 'Tidak ada antrean musik yang sedang aktif saat ini.',
        flags: MessageFlags.Ephemeral,
      });
    }
    const targetPage = customId.startsWith('btn_music_qpage_')
      ? parseInt(customId.replace('btn_music_qpage_', ''), 10) || 0
      : 0;
    const payload = buildQueuePagePayload(player, targetPage);

    if (customId.startsWith('btn_music_qpage_')) {
      return interaction.update(payload).catch(() => {});
    }
    return interaction.reply({ ...payload, flags: MessageFlags.Ephemeral }).catch(() => {});
  }

  // Untuk tombol aksi kontrol audio, pastikan user berada di Voice Channel
  const member = interaction.member?.voice
    ? interaction.member
    : await interaction.guild?.members.fetch(interaction.user.id).catch(() => null);
  const userVoiceId = member?.voice?.channelId;

  if (!userVoiceId) {
    return interaction.reply({
      content: 'Kamu harus masuk ke Voice Channel terlebih dahulu untuk menggunakan tombol kontrol musik!',
      flags: MessageFlags.Ephemeral,
    });
  }

  if (!player || (!player.queue.current && customId !== 'btn_music_stop')) {
    return interaction.reply({
      content: 'Tidak ada musik yang sedang diputar saat ini.',
      flags: MessageFlags.Ephemeral,
    });
  }

  if (player.voiceChannelId && userVoiceId !== player.voiceChannelId) {
    return interaction.reply({
      content: `Kamu harus berada di voice channel yang sama dengan bot (<#${player.voiceChannelId}>)!`,
      flags: MessageFlags.Ephemeral,
    });
  }

  // Helper sinkronkan tampilan kartu NOW PLAYING terbaru jika tombol ditekan dari kartu tersebut
  async function refreshPanelMessage(msgToEdit = null) {
    try {
      const npMsg = msgToEdit || player.getData('nowPlayingMessage');
      if (npMsg && player.queue.current) {
        await npMsg.edit({
          embeds: [buildNowPlayingEmbed(player, player.queue.current)],
          components: buildMusicControlRows(player),
        }).catch(() => {});
      }
    } catch (_) {}
  }

  try {
    // 1. PAUSE / RESUME TOGGLE
    if (customId === 'btn_music_pause_toggle') {
      if (player.paused) {
        await player.resume();
      } else {
        await player.pause();
      }
      const isNowPlayingCard = interaction.message?.embeds?.[0]?.author?.name?.includes('PLAYING') ||
        interaction.message?.embeds?.[0]?.author?.name?.includes('PAUSED');
      if (isNowPlayingCard && player.queue.current) {
        return await interaction.update({
          embeds: [buildNowPlayingEmbed(player, player.queue.current)],
          components: buildMusicControlRows(player),
        });
      }
      await refreshPanelMessage();
      return await interaction.reply({
        content: player.paused ? 'Musik dijeda.' : 'Musik dilanjutkan kembali.',
        flags: MessageFlags.Ephemeral,
      });
    }

    // 2. SKIP LAGU
    if (customId === 'btn_music_skip') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const oldTitle = player.queue.current?.info?.title || 'Lagu';
      const nextPlayed = await skipTrackSafely(player);
      return await interaction.editReply({
        content: nextPlayed
          ? `Melewati **${oldTitle}** -> Memutar **${nextPlayed.info?.title || 'Lagu berikutnya'}**.`
          : `Melewati **${oldTitle}**. Antrean lagu telah habis.`,
      });
    }

    // 3. PREV (LAGU SEBELUMNYA)
    if (customId === 'btn_music_prev') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const prevTrack = await player.queue.shiftPrevious().catch(() => null);
      if (!prevTrack) {
        await player.seek(0).catch(() => {});
        return await interaction.editReply({
          content: 'Belum ada riwayat lagu sebelumnya — memutar ulang lagu saat ini dari awal (`00:00`).',
        });
      }
      if (player.queue.current) {
        player.queue.tracks.unshift(player.queue.current);
      }
      const resolvedPrev = prevTrack.info?.sourceName === 'youtube'
        ? await resolveRawYouTubeTrack(player, prevTrack)
        : prevTrack;
      await player.play({ clientTrack: resolvedPrev });
      return await interaction.editReply({
        content: `Kembali memutar lagu sebelumnya: **${resolvedPrev.info?.title || 'Lagu'}**.`,
      });
    }

    // 4. ACAK ANTREAN (SHUFFLE)
    if (customId === 'btn_music_shuffle') {
      if (player.queue.tracks.length <= 1) {
        return await interaction.reply({
          content: 'Minimal harus ada **2 lagu** di antrean berikutnya untuk diacak.',
          flags: MessageFlags.Ephemeral,
        });
      }
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      await player.queue.shuffle();

      // Pre-resolve lagu urutan ke-1 hasil acakan jika masih berupa track YouTube mentah
      if (player.queue.tracks[0]?.info?.sourceName === 'youtube') {
        resolveRawYouTubeTrack(player, player.queue.tracks[0])
          .then((conv) => {
            if (conv && player.queue.tracks[0]) player.queue.tracks[0] = conv;
          })
          .catch(() => {});
      }

      await refreshPanelMessage();
      const preview = player.queue.tracks
        .slice(0, 5)
        .map((t, idx) => `\`${idx + 1}.\` ${t.info.title.slice(0, 50)}`)
        .join('\n');

      return await interaction.editReply({
        content: `Berhasil mengacak **${player.queue.tracks.length} lagu** di antrean.\n\n**5 Lagu Berikutnya:**\n${preview}`,
      });
    }

    // 5. LOOP MODE (OFF -> TRACK -> QUEUE -> OFF)
    if (customId === 'btn_music_loop') {
      const nextMode =
        player.repeatMode === 'off'
          ? 'track'
          : player.repeatMode === 'track'
            ? 'queue'
            : 'off';
      await player.setRepeatMode(nextMode);

      const isNowPlayingCard = interaction.message?.embeds?.[0]?.author?.name?.includes('PLAYING') ||
        interaction.message?.embeds?.[0]?.author?.name?.includes('PAUSED');
      if (isNowPlayingCard && player.queue.current) {
        return await interaction.update({
          embeds: [buildNowPlayingEmbed(player, player.queue.current)],
          components: buildMusicControlRows(player),
        });
      }
      await refreshPanelMessage();
      const modeText =
        nextMode === 'track'
          ? 'Mode Loop: **Ulang 1 Lagu**'
          : nextMode === 'queue'
            ? 'Mode Loop: **Ulang Seluruh Antrean**'
            : 'Mode Loop: **Nonaktif (Off)**';
      return await interaction.reply({ content: modeText, flags: MessageFlags.Ephemeral });
    }

    // 6. VOLUME DOWN / UP
    if (customId === 'btn_music_voldown' || customId === 'btn_music_volup') {
      const delta = customId === 'btn_music_volup' ? 20 : -20;
      const newVol = Math.max(10, Math.min(150, (player.volume || 100) + delta));
      await player.setVolume(newVol);

      const isNowPlayingCard = interaction.message?.embeds?.[0]?.author?.name?.includes('PLAYING') ||
        interaction.message?.embeds?.[0]?.author?.name?.includes('PAUSED');
      if (isNowPlayingCard && player.queue.current) {
        return await interaction.update({
          embeds: [buildNowPlayingEmbed(player, player.queue.current)],
          components: buildMusicControlRows(player),
        });
      }
      await refreshPanelMessage();
      return await interaction.reply({
        content: `Volume diatur ke **${newVol}%**.`,
        flags: MessageFlags.Ephemeral,
      });
    }

    // 7. REPLAY (ULANG DARI 00:00)
    if (customId === 'btn_music_replay') {
      await player.seek(0);
      return await interaction.reply({
        content: `Memutar ulang **${player.queue.current?.info?.title || 'lagu'}** dari awal (\`00:00\`).`,
        flags: MessageFlags.Ephemeral,
      });
    }

    // 8. STOP MUSIK
    if (customId === 'btn_music_stop') {
      const oldNpMsg = player?.getData('nowPlayingMessage');
      if (oldNpMsg) {
        oldNpMsg.edit({ components: buildMusicControlRows(player, true) }).catch(() => {});
      }
      if (player) {
        await player.destroy('ButtonStop').catch(() => {});
      }
      // Jika Patroli 24/7 aktif di server ini, lanjutkan kembali radio Patroli setelah musik di-stop
      if (isPatroliActive(interaction.guildId)) {
        const { getPatroliConfig, joinPatroliChannel } = require('./patroliHelper');
        const cfg = getPatroliConfig(interaction.guildId);
        const vCh = cfg?.voiceChannelId ? interaction.guild?.channels?.cache?.get(cfg.voiceChannelId) : null;
        if (vCh) setTimeout(() => joinPatroliChannel(vCh), 1000);
      }
      return await interaction.reply({
        content: `Pemutaran musik dihentikan oleh <@${interaction.user.id}> dan seluruh antrean dibersihkan.`,
      });
    }
  } catch (err) {
    console.error(`[MUSIC BUTTON ERROR - ${customId}]:`, err);
    if (!interaction.replied && !interaction.deferred) {
      await interaction.reply({
        content: `Gagal menjalankan kontrol musik: ${err.message}`,
        flags: MessageFlags.Ephemeral,
      }).catch(() => {});
    }
  }
}

/**
 * Cari lagu atau playlist dengan fallback cerdas anti-blokir YouTube & anti-silent SoundCloud Go+
 * @param {import('lavalink-client').Player} player
 * @param {string} query
 * @param {any} requester
 * @returns {Promise<any>}
 */
async function searchTrackWithFallback(player, query, requester) {
  const isUrl = /^https?:\/\//i.test(query);
  const manager = player.LavalinkManager;

  // Auto-heal node.info jika ada node connected yang belum punya info (atau baru di-hot-reload lewat /update)
  await ensureNodesHealthy(manager);

  // Helper untuk mencoba search hanya pada node yang benar-benar READY (connected + node.info tersedia + mendukung source)
  async function executeSearch(searchOptions) {
    const reqSource = searchOptions?.source || null;
    const isLinkSearch = reqSource === 'link' || (!reqSource && /^https?:\/\//i.test(searchOptions?.query || ''));
    const checkSrc = isLinkSearch ? null : reqSource;

    const primaryNode = isNodeReady(player.node, checkSrc)
      ? player.node
      : [...(manager?.nodeManager?.nodes?.values() || [])].find((n) => isNodeReady(n, checkSrc));

    const payloadToSearch = isLinkSearch ? searchOptions.query : searchOptions;

    if (primaryNode) {
      try {
        const res = await primaryNode.search(payloadToSearch, requester);
        if (res && res.tracks && res.tracks.length > 0 && res.loadType !== 'empty' && res.loadType !== 'error') {
          return res;
        }
      } catch (err) {
        console.warn(`[SEARCH] Node '${primaryNode.id}' gagal (${err.message}), mencoba node cadangan...`);
      }
    }

    if (manager?.nodeManager?.nodes) {
      for (const [, node] of manager.nodeManager.nodes) {
        if (isNodeReady(node, checkSrc) && node.id !== primaryNode?.id) {
          try {
            const res = await node.search(payloadToSearch, requester);
            if (res && res.tracks && res.tracks.length > 0 && res.loadType !== 'empty' && res.loadType !== 'error') {
              return res;
            }
          } catch (nodeErr) {
            console.warn(`[SEARCH] Node '${node.id}' gagal:`, nodeErr.message);
          }
        }
      }
    }
    return null;
  }

  // Helper resolusi 1 judul lagu ke stream audio studio jernih (Utamakan Deezer dulu -> Spotify -> SoundCloud Full)
  async function resolvePlayableByTitle(searchQuery) {
    for (const src of ['dzsearch', 'spsearch', 'scsearch']) {
      const res = await executeSearch({ query: searchQuery, source: src });
      if (res?.tracks?.length) {
        const picked = pickBestPlayableTrack(res.tracks, src);
        if (picked) return { ...res, loadType: 'search', tracks: [picked] };
      }
    }

    return null;
  }

  // === KASUS 1: LINK YOUTUBE / YOUTUBE MUSIC ===
  if (isUrl && isYouTubeUrl(query)) {
    const listMatch = query.match(/[?&]list=([a-zA-Z0-9_-]+)/i);

    // Jika Playlist YouTube:
    // 1. Coba muat lewat Lavalink dengan URL bersih (tanpa &si=...)
    // 2. Jika semua node Lavalink gagal/diblokir YouTube, ekstrak langsung dari YouTube lokal via youtubei.js!
    // 3. Konversi Lagu #1 langsung ke Deezer/Spotify/SoundCloud, dan bungkus sisa lagu sebagai UnresolvedTrack aman!
    if (listMatch && listMatch[1]) {
      const listId = listMatch[1];
      const cleanPlaylistUrl = `https://www.youtube.com/playlist?list=${listId}`;

      let rawPlaylist = await executeSearch({ query: cleanPlaylistUrl, source: 'link' });
      if (!rawPlaylist || rawPlaylist.loadType !== 'playlist' || !rawPlaylist.tracks?.length) {
        rawPlaylist = await fetchYouTubePlaylistLocal(listId, manager, requester);
      }

      if (rawPlaylist && rawPlaylist.tracks?.length > 0) {
        const rawTracks = rawPlaylist.tracks.slice(0, 50);
        const firstCleanQ = cleanTrackSearchTitle(rawTracks[0].info?.title, rawTracks[0].info?.author);
        const firstResolved = await resolvePlayableByTitle(firstCleanQ);
        const firstTrack = firstResolved?.tracks?.[0] || rawTracks[0];

        // Bungkus sisa lagu sebagai UnresolvedTrack agar Lavalink tidak pernah memutar stream YouTube mentah yang diblokir login
        const safeRemaining = rawTracks.slice(1).map((t) => {
          if (!t.encoded && typeof t.resolve === 'function') return t;
          return manager.utils.buildUnresolvedTrack(
            {
              title: t.info?.title || 'Track',
              author: t.info?.author || '',
              duration: t.info?.duration || 0,
              uri: t.info?.uri || cleanPlaylistUrl,
              artworkUrl: t.info?.artworkUrl || null,
              sourceName: 'youtube',
              identifier: t.info?.identifier || `${Date.now()}`,
            },
            requester
          );
        });

        return {
          loadType: 'playlist',
          playlist: rawPlaylist.playlist || { name: 'YouTube Playlist' },
          tracks: [firstTrack, ...safeRemaining],
        };
      }
    }

    // Lagu tunggal YouTube / YouTube Music: ambil judul via oEmbed (atau metadata Lavalink) lalu cari stream jernih
    const oembed = await fetchYouTubeOembedMeta(query);
    if (oembed?.title) {
      const cleanQ = cleanTrackSearchTitle(oembed.title, oembed.author);
      const resolved = await resolvePlayableByTitle(cleanQ);
      if (resolved) return resolved;
    }

    const ytMetaRes = await executeSearch({ query });
    if (ytMetaRes?.tracks?.length) {
      const firstYt = ytMetaRes.tracks[0];
      const cleanQ = cleanTrackSearchTitle(firstYt.info?.title, firstYt.info?.author);
      const resolved = await resolvePlayableByTitle(cleanQ);
      if (resolved) return resolved;
    }

    return { loadType: 'empty', tracks: [] };
  }

  // === KASUS 2: URL NON-YOUTUBE (Spotify, SoundCloud, Deezer, Apple Music) ===
  if (isUrl) {
    return (await executeSearch({ query, source: 'link' })) || { loadType: 'empty', tracks: [] };
  }

  // === KASUS 3: PENCARIAN TEKS JUDUL LAGU ===
  const cleanTextQuery = cleanTrackSearchTitle(query);
  const resolved = await resolvePlayableByTitle(cleanTextQuery);
  if (resolved) return resolved;

  return { loadType: 'empty', tracks: [] };
}

/**
 * Inisialisasi LavalinkManager v4
 * @param {import('discord.js').Client} client
 * @returns {LavalinkManager}
 */
function initLavalink(client) {
  // Node publik Lavalink v4 stabil dengan multi-node auto-failover:
  // 1. jirayu-v4 (mendukung penuh Deezer, Spotify, SoundCloud, cepat & bebas rate-limit)
  // 2. millo-v4 (stabil untuk Spotify & SoundCloud)
  // 3. serenetia-v4 (cadangan penuh Deezer & Spotify)
  const defaultNodes = [
    {
      id: 'jirayu-v4',
      host: 'lavalink.jirayu.net',
      port: 13592,
      authorization: 'youshallnotpass',
      secure: false,
      requestTimeout: 20000,
      retryDelay: 8000,
      retryAmount: 50,
    },
    {
      id: 'millo-v4',
      host: 'lava-v4.millohost.my.id',
      port: 443,
      authorization: 'https://discord.gg/mjS5J2K3ep',
      secure: true,
      requestTimeout: 20000,
      retryDelay: 8000,
      retryAmount: 50,
    },
    {
      id: 'serenetia-v4',
      host: 'lavalinkv4.serenetia.com',
      port: 443,
      authorization: 'https://dsc.gg/ajidevserver',
      secure: true,
      requestTimeout: 20000,
      retryDelay: 10000,
      retryAmount: 50,
    },
  ];

  const configuredNodes = [];

  if (process.env.LAVALINK_HOST) {
    configuredNodes.push({
      id: 'custom-node',
      host: process.env.LAVALINK_HOST,
      port: parseInt(process.env.LAVALINK_PORT || '443', 10),
      authorization: process.env.LAVALINK_PASSWORD || 'youshallnotpass',
      secure: process.env.LAVALINK_SECURE !== 'false',
      requestTimeout: 10000,
      retryDelay: 10000,
      retryAmount: 10,
    });
  }

  configuredNodes.push(...defaultNodes);

  const manager = new LavalinkManager({
    nodes: configuredNodes,
    sendToShard: (guildId, payload) => {
      const guild = client.guilds.cache.get(guildId);
      if (guild?.shard) {
        guild.shard.send(payload);
      }
    },
    client: {
      id: client.user?.id || process.env.CLIENT_ID || '1559514149795401799',
      username: client.user?.username || 'Bot',
    },
    autoSkip: true,
    playerOptions: {
      clientBasedPositionUpdateInterval: 150,
      defaultSearchPlatform: 'dzsearch',
      volumeDecrementer: 1,
      maxErrorsPerTime: {
        threshold: 35000,
        maxAmount: 20,
      },
    },
    queueOptions: {
      maxPreviousTracks: 25,
    },
  });

  const failureCounts = new Map();

  // Listener Node Lavalink (lengkap dengan Session Resuming & Auto-Failover Player jika node tiba-tiba putus!)
  manager.nodeManager
    .on('connect', async (node) => {
      failureCounts.set(node.id, 0);
      console.log(`[LAVALINK v4] Node '${node.id}' (${node.options.host}:${node.options.port}) BERHASIL TERHUBUNG!`);
      // Pastikan node.info terisi jika ON-OPEN-FETCH sempat timeout agar tidak muncul error 'No Lavalink Node was provided'
      if (!node.info) {
        try {
          const fetchedInfo = await node.fetchInfo();
          if (fetchedInfo) node.info = fetchedInfo;
        } catch (_) {}
      }
      // Aktifkan Lavalink v4 Session Resuming (60 detik) agar jika koneksi WebSocket kedip, musik TIDAK mati!
      try {
        await node.updateSession(true, 60);
      } catch (_) {}
    })
    .on('disconnect', async (node, reason) => {
      const code = reason?.code;
      const reasonStr = typeof reason === 'object' ? (reason?.reason || JSON.stringify(reason)) : String(reason);
      const fails = (failureCounts.get(node.id) || 0) + 1;
      failureCounts.set(node.id, fails);

      // Jika ada player yang sedang memutar lagu di node yang baru saja terputus, pindahkan otomatis ke node sehat lainnya agar lagu tidak mati!
      try {
        const backupNode = [...manager.nodeManager.nodes.values()].find((n) => n.connected && n.id !== node.id);
        if (backupNode) {
          for (const [, p] of manager.players) {
            if (p.node?.id === node.id && (p.playing || p.queue.current)) {
              const currentTrack = p.queue.current;
              const savedPosition = p.position || 0;
              console.log(`[LAVALINK FAILOVER] Memindahkan player guild ${p.guildId} dari '${node.id}' ke '${backupNode.id}' (posisi ${Math.floor(savedPosition / 1000)}s)...`);
              p.setData('fallback_in_progress', true);
              await p.changeNode(backupNode).catch(() => {});
              if (currentTrack) {
                await p.play({ clientTrack: currentTrack, position: savedPosition }).catch(() => {});
              }
              p.deleteData('fallback_in_progress');
            }
          }
        }
      } catch (failoverErr) {
        console.warn('[LAVALINK FAILOVER WARN]:', failoverErr.message);
      }

      if (code === 4000 || (reasonStr && reasonStr.includes('Too many websocket connections') && fails >= 10)) {
        console.warn(`[LAVALINK v4] Node '${node.id}' ditolak oleh server penyedia (${reasonStr}). Menghentikan reconnect sementara.`);
        try {
          node.options.retryAmount = 0;
          node.disconnect();
        } catch (_) {}
      } else {
        console.warn(`[LAVALINK v4] Node '${node.id}' terputus (${reasonStr}). Otomatis menghubungkan ulang...`);
      }
    })
    .on('error', (node, error) => {
      console.warn(`[LAVALINK v4] Peringatan pada node '${node.id}':`, error.message);
    })
    .on('reconnecting', (node) => {
      console.log(`[LAVALINK v4] Menghubungkan ulang ke node '${node.id}'...`);
    });

  // Listener Pemutaran Musik (Player / Track events)
  manager
    .on('trackStart', async (player, track) => {
      player.deleteData('fallback_attempted');
      player.deleteData('fallback_count');
      player.deleteData('failed_track_ids');
      player.deleteData('fallback_in_progress');
      if (!player.textChannelId) return;
      const channel = client.channels.cache.get(player.textChannelId);
      if (!channel || typeof channel.send !== 'function') return;

      // Nonaktifkan tombol di pesan NOW PLAYING sebelumnya agar tidak menumpuk
      const prevMsg = player.getData('nowPlayingMessage');
      if (prevMsg) {
        prevMsg.edit({ components: [] }).catch(() => {});
        player.deleteData('nowPlayingMessage');
      }

      const embed = buildNowPlayingEmbed(player, track);
      const controlRows = buildMusicControlRows(player);

      const sentMsg = await channel.send({ embeds: [embed], components: controlRows }).catch((err) => {
        console.error(err);
        return null;
      });
      if (sentMsg) {
        player.setData('nowPlayingMessage', sentMsg);
      }

      // Pre-resolve HANYA 1 lagu antrean berikutnya (jika lagu berikutnya berasal dari playlist YouTube mentah)
      // Hanya 1 request santai per lagu (~3 menit sekali), sehingga 100% bebas rate-limit dan transisi antar lagu mulus tanpa jeda!
      const nextTrack = player.queue.tracks[0];
      if (nextTrack && nextTrack.info?.sourceName === 'youtube' && nextTrack.info?.title) {
        setTimeout(async () => {
          try {
            const curP = manager.getPlayer(player.guildId);
            if (!curP || curP.queue.tracks[0]?.info?.identifier !== nextTrack.info.identifier) return;
            const picked = await resolveRawYouTubeTrack(curP, nextTrack);
            if (picked && curP.queue.tracks[0]?.info?.identifier === nextTrack.info.identifier) {
              curP.queue.tracks[0] = picked;
            }
          } catch (_) {}
        }, 4000);
      }
    })

    .on('queueEnd', async (player) => {
      // Abaikan queueEnd semu saat proses auto-fallback sedang berjalan
      if (player.getData('fallback_in_progress')) return;

      // Matikan tombol di kartu NOW PLAYING terakhir saat antrean selesai
      const prevMsg = player.getData('nowPlayingMessage');
      if (prevMsg) {
        prevMsg.edit({ components: [] }).catch(() => {});
        player.deleteData('nowPlayingMessage');
      }

      const channel = client.channels.cache.get(player.textChannelId);
      if (channel && typeof channel.send === 'function') {
        const embed = new EmbedBuilder()
          .setColor(0x2B2D31)
          .setAuthor({ name: 'QUEUE COMPLETED' })
          .setDescription('Seluruh daftar antrean lagu telah selesai diputar.')
          .setFooter({
            text: isPatroliActive(player.guildId)
              ? 'Mode Patroli 24/7 aktif — radio patroli akan dilanjutkan kembali.'
              : 'Bot akan meninggalkan voice channel jika tidak ada aktivitas lagu baru.',
          })
          .setTimestamp();

        channel.send({ embeds: [embed] }).catch(() => {});
      }

      // Jika Patroli 24/7 aktif di server ini, kembalikan sesi voice dari Lavalink ke Patroli setelah 5 detik idle
      if (isPatroliActive(player.guildId)) {
        setTimeout(async () => {
          const p = manager.getPlayer(player.guildId);
          if (p && !p.getData('fallback_in_progress') && !p.playing && !p.queue.current && p.queue.tracks.length === 0) {
            const guildId = player.guildId;
            await p.destroy('HandbackToPatroli').catch(() => {});
            try {
              const { getPatroliConfig, joinPatroliChannel } = require('./patroliHelper');
              const cfg = getPatroliConfig(guildId);
              const guildObj = client.guilds.cache.get(guildId);
              const vCh = cfg?.voiceChannelId ? guildObj?.channels?.cache?.get(cfg.voiceChannelId) : null;
              if (vCh) {
                setTimeout(() => joinPatroliChannel(vCh), 1000);
              }
            } catch (_) {}
          }
        }, 5000);
        return;
      }

      setTimeout(async () => {
        const p = manager.getPlayer(player.guildId);
        if (
          p &&
          !p.getData('fallback_in_progress') &&
          !p.playing &&
          !p.queue.current &&
          p.queue.tracks.length === 0 &&
          !isPatroliActive(player.guildId)
        ) {
          await p.destroy('QueueFinishedIdle');
        }
      }, 30000);
    })

    .on('trackError', async (player, track, payload) => {
      console.error(`[LAVALINK TRACK ERROR] Guild: ${player.guildId} | Lagu: ${track?.info?.title}:`, payload?.exception?.message || payload);
      const channel = client.channels.cache.get(player.textChannelId);

      const errMsg = String(payload?.exception?.message || '');
      const isStreamUnavailable =
        errMsg.includes('not available') ||
        errMsg.includes('requires login') ||
        errMsg.includes('not a bot') ||
        errMsg.includes('All clients failed') ||
        errMsg.includes('No supported audio streams') ||
        errMsg.includes('Did not detect any supported formats') ||
        errMsg.includes('no playable stream') ||
        errMsg.includes('unavailable') ||
        errMsg.includes('400') ||
        errMsg.includes('403');

      const fbCount = player.getData('fallback_count') || 0;

      if (isStreamUnavailable && track?.info?.title && fbCount < 2) {
        player.setData('fallback_count', fbCount + 1);
        player.setData('fallback_in_progress', true);

        const failedIds = player.getData('failed_track_ids') || new Set();
        if (track.info?.identifier) failedIds.add(track.info.identifier);
        if (track.info?.uri) failedIds.add(track.info.uri);
        player.setData('failed_track_ids', failedIds);

        try {
          // Tunggu event TrackEnd(loadFailed) dari Lavalink selesai dulu agar tidak tabrakan (race condition)
          await new Promise((r) => setTimeout(r, 350));

          const fallbackTrack = await resolveRawYouTubeTrack(player, track, failedIds);
          if (
            fallbackTrack &&
            fallbackTrack.info?.identifier !== track.info?.identifier &&
            fallbackTrack.info?.uri !== track.info?.uri
          ) {
            // Jika track pengganti berasal dari source (misal deezer) yang butuh node pendukung deezer, pindahkan node dulu
            if (fallbackTrack.info?.sourceName === 'deezer' && !isNodeReady(player.node, 'dzsearch')) {
              const dzNode = [...manager.nodeManager.nodes.values()].find((n) => isNodeReady(n, 'dzsearch'));
              if (dzNode) await player.changeNode(dzNode).catch(() => {});
            }
            await player.play({ clientTrack: fallbackTrack });
            player.deleteData('fallback_in_progress');
            return;
          }
        } catch (fbErr) {
          console.error('[FALLBACK ERROR]:', fbErr.message);
        } finally {
          player.deleteData('fallback_in_progress');
        }
      }

      player.deleteData('fallback_count');
      player.deleteData('failed_track_ids');

      // Jika masih ada lagu berikutnya di antrean playlist, otomatis lompat ke lagu berikutnya agar musik tidak berhenti!
      if (player.queue.tracks.length > 0) {
        skipTrackSafely(player).catch(() => {});
        return;
      }

      if (channel && typeof channel.send === 'function') {
        channel.send(`Gagal memutar lagu **${track?.info?.title || 'tidak diketahui'}**: ${payload?.exception?.message || 'Sumber audio tidak dapat diakses.'}`).catch(() => {});
      }
    });

  // Watchdog: Jika semua node terputus, coba picu connect ulang setiap 60 detik
  setInterval(() => {
    if (manager?.nodeManager?.nodes) {
      const hasConnected = [...manager.nodeManager.nodes.values()].some((n) => n.connected);
      if (!hasConnected) {
        for (const [, n] of manager.nodeManager.nodes) {
          if (!n.connected) {
            n.options.retryAmount = 50;
            try {
              n.connect();
            } catch (_) {}
          }
        }
      }
    }
  }, 60000);

  return manager;
}

module.exports = {
  initLavalink,
  formatDuration,
  searchTrackWithFallback,
  buildMusicControlRows,
  buildNowPlayingEmbed,
  handleMusicControlButton,
  skipTrackSafely,
};
