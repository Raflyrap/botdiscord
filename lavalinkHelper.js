const { LavalinkManager } = require('lavalink-client');
const { EmbedBuilder } = require('discord.js');
const { isPatroliActive } = require('./patroliHelper');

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
  let title = String(rawTitle || '')
    .replace(/\[[^\]]*(official|video|audio|lyrics?|hd|4k|hq|mv|visualizer)[^\]]*\]/gi, '')
    .replace(/\([^)]*(official|video|audio|lyrics?|hd|4k|hq|mv|visualizer|explicit)[^)]*\)/gi, '')
    .replace(/\b(official\s+music\s+video|official\s+video|official\s+audio|lyric\s+video|lyrics?)\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  const authorClean = String(rawAuthor || '')
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/VEVO$/i, '')
    .trim();

  if (authorClean && title && !title.toLowerCase().includes(authorClean.toLowerCase())) {
    title = `${authorClean} - ${title}`;
  }
  return title || String(rawTitle || '').trim();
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
 * Pilih track terbaik yang dijamin bersuara penuh (hindari preview 30 detik / SoundCloud Go+ stub)
 */
function pickBestPlayableTrack(tracks, source) {
  if (!Array.isArray(tracks) || tracks.length === 0) return null;

  if (source === 'scsearch') {
    // Hindari track preview atau track berlisensi SoundCloud Go+ (biasanya memiliki pluginInfo.albumName & geo-locked)
    const fullCommunityTrack = tracks.find(
      (t) =>
        !t.pluginInfo?.isPreview &&
        !t.pluginInfo?.albumName &&
        (t.info?.duration || 0) >= 45000
    );
    if (fullCommunityTrack) return fullCommunityTrack;

    const nonPreviewTrack = tracks.find(
      (t) => !t.pluginInfo?.isPreview && (t.info?.duration || 0) >= 45000
    );
    if (nonPreviewTrack) return nonPreviewTrack;
  }

  const validDurationTrack = tracks.find(
    (t) => !t.pluginInfo?.isPreview && (t.info?.duration || 0) >= 35000
  );
  return validDurationTrack || tracks[0];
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

  // Helper untuk mencoba search di node player atau fallback ke node lain TANPA memutus sesi voice player (jangan panggil changeNode di tengah search!)
  async function executeSearch(searchOptions) {
    const primaryNode =
      player.node?.connected
        ? player.node
        : [...(player.LavalinkManager?.nodeManager?.nodes?.values() || [])].find((n) => n.connected);

    if (primaryNode) {
      try {
        const res = await primaryNode.search(searchOptions, requester);
        if (res && res.tracks && res.tracks.length > 0 && res.loadType !== 'empty' && res.loadType !== 'error') {
          return res;
        }
      } catch (err) {
        console.warn(`[SEARCH] Node '${primaryNode.id}' gagal (${err.message}), mencoba node cadangan...`);
      }
    }

    const manager = player.LavalinkManager;
    if (manager?.nodeManager?.nodes) {
      for (const [, node] of manager.nodeManager.nodes) {
        if (node.connected && node.id !== primaryNode?.id) {
          try {
            const res = await node.search(searchOptions, requester);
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

  // Helper resolusi 1 judul lagu ke stream audio jernih (Deezer -> SoundCloud Full -> Spotify)
  async function resolvePlayableByTitle(searchQuery) {
    // 1. Prioritas Utama: Deezer ('dzsearch') - Kualitas studio penuh, bebas blokir login YouTube & bebas Go+ preview
    const dzRes = await executeSearch({ query: searchQuery, source: 'dzsearch' });
    if (dzRes?.tracks?.length) {
      const picked = pickBestPlayableTrack(dzRes.tracks, 'dzsearch');
      if (picked) return { ...dzRes, loadType: 'search', tracks: [picked] };
    }

    // 2. Prioritas Kedua: SoundCloud ('scsearch') dengan filter anti SoundCloud Go+ stub
    const scRes = await executeSearch({ query: searchQuery, source: 'scsearch' });
    if (scRes?.tracks?.length) {
      const picked = pickBestPlayableTrack(scRes.tracks, 'scsearch');
      if (picked) return { ...scRes, loadType: 'search', tracks: [picked] };
    }

    // 3. Prioritas Ketiga: Spotify ('spsearch')
    const spRes = await executeSearch({ query: searchQuery, source: 'spsearch' });
    if (spRes?.tracks?.length) {
      const picked = pickBestPlayableTrack(spRes.tracks, 'spsearch');
      if (picked) return { ...spRes, loadType: 'search', tracks: [picked] };
    }

    return null;
  }

  // === KASUS 1: LINK YOUTUBE / YOUTUBE MUSIC ===
  if (isUrl && isYouTubeUrl(query)) {
    const isPlaylistUrl = /[?&]list=/i.test(query);

    // Jika Playlist YouTube:
    // PENTING: Hanya konversi LAGU PERTAMA di awal agar langsung ke-play instan dalam <0.5 detik & TIDAK kena rate-limit "Too many loadtracks"!
    // Lagu ke-2 s/d selesai dikonversi perlahan di background (1 lagu tiap 2.5 detik) setelah musik mulai berputar!
    if (isPlaylistUrl) {
      const rawPlaylist = await executeSearch({ query });
      if (rawPlaylist?.loadType === 'playlist' && rawPlaylist.tracks?.length > 0) {
        const rawTracks = rawPlaylist.tracks.slice(0, 50);
        const firstCleanQ = cleanTrackSearchTitle(rawTracks[0].info?.title, rawTracks[0].info?.author);
        const firstResolved = await resolvePlayableByTitle(firstCleanQ);
        const firstTrack = firstResolved?.tracks?.[0] || rawTracks[0];

        const remainingRaw = rawTracks.slice(1);
        const allPlaylistTracks = [firstTrack, ...remainingRaw];

        // Jalankan konversi bertahap di background untuk sisa lagu di antrean (anti rate-limit!)
        if (remainingRaw.length > 0) {
          (async () => {
            for (const ytItem of remainingRaw) {
              await new Promise((r) => setTimeout(r, 2500));
              const currentPlayer = player.LavalinkManager?.getPlayer(player.guildId);
              if (!currentPlayer) break;

              const idx = currentPlayer.queue.tracks.findIndex(
                (qt) => qt?.info?.identifier && qt.info.identifier === ytItem.info?.identifier && qt.info?.sourceName === 'youtube'
              );
              if (idx === -1) continue;

              try {
                const qStr = cleanTrackSearchTitle(ytItem.info?.title, ytItem.info?.author);
                const conv = await resolvePlayableByTitle(qStr);
                if (conv?.tracks?.[0]) {
                  const recheckIdx = currentPlayer.queue.tracks.findIndex(
                    (qt) => qt?.info?.identifier === ytItem.info?.identifier && qt.info?.sourceName === 'youtube'
                  );
                  if (recheckIdx !== -1) {
                    currentPlayer.queue.tracks[recheckIdx] = conv.tracks[0];
                  }
                }
              } catch (_) {}
            }
          })();
        }

        return {
          loadType: 'playlist',
          playlist: rawPlaylist.playlist,
          tracks: allPlaylistTracks,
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
    return (await executeSearch({ query })) || { loadType: 'empty', tracks: [] };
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
  // Node publik Lavalink v4 stabil — millo-v4 diutamakan karena bebas rate-limit "Too many loadtracks"
  const defaultNodes = [
    {
      id: 'millo-v4',
      host: 'lava-v4.millohost.my.id',
      port: 443,
      authorization: 'https://discord.gg/mjS5J2K3ep',
      secure: true,
      requestTimeout: 10000,
      retryDelay: 10000,
      retryAmount: 50,
    },
    {
      id: 'serenetia-v4',
      host: 'lavalinkv4.serenetia.com',
      port: 443,
      authorization: 'https://dsc.gg/ajidevserver',
      secure: true,
      requestTimeout: 10000,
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

  // Listener Node Lavalink
  manager.nodeManager
    .on('connect', (node) => {
      failureCounts.set(node.id, 0);
      console.log(`[LAVALINK v4] Node '${node.id}' (${node.options.host}:${node.options.port}) BERHASIL TERHUBUNG!`);
    })
    .on('disconnect', (node, reason) => {
      const code = reason?.code;
      const reasonStr = typeof reason === 'object' ? (reason?.reason || JSON.stringify(reason)) : String(reason);
      const fails = (failureCounts.get(node.id) || 0) + 1;
      failureCounts.set(node.id, fails);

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
      player.deleteData('fallback_in_progress');
      if (!player.textChannelId) return;
      const channel = client.channels.cache.get(player.textChannelId);
      if (!channel || typeof channel.send !== 'function') return;

      const requesterStr = track.requester?.id
        ? `<@${track.requester.id}>`
        : (track.requester?.tag || track.requester?.username || 'User');

      const titleClean = track.info.title.length > 250
        ? track.info.title.substring(0, 247) + '...'
        : track.info.title;

      const embed = new EmbedBuilder()
        .setColor(0x1DB954)
        .setAuthor({ name: 'NOW PLAYING' })
        .setTitle(titleClean)
        .setURL(track.info.uri || null)
        .setDescription(`> Voice Channel: <#${player.voiceChannelId}>`)
        .addFields(
          { name: 'Artis', value: `\`${track.info.author || 'Tidak Diketahui'}\``, inline: true },
          { name: 'Durasi', value: `\`${formatDuration(track.info.duration)}\``, inline: true },
          { name: 'Pemohon', value: requesterStr, inline: true },
          { name: 'Volume', value: `\`${player.volume}%\``, inline: true },
          { name: 'Sumber', value: `\`${(track.info.sourceName || 'Audio').toUpperCase()}\``, inline: true }
        )
        .setFooter({ text: 'FlyBot HD Music' })
        .setTimestamp();

      if (track.info.artworkUrl) {
        embed.setThumbnail(track.info.artworkUrl);
      }

      channel.send({ embeds: [embed] }).catch(console.error);
    })

    .on('queueEnd', async (player) => {
      // Abaikan queueEnd semu saat proses auto-fallback sedang berjalan
      if (player.getData('fallback_in_progress')) return;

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

      if (isStreamUnavailable && track?.info?.title && !player.getData('fallback_attempted')) {
        player.setData('fallback_attempted', true);
        player.setData('fallback_in_progress', true);

        try {
          // Tunggu event TrackEnd(loadFailed) dari Lavalink selesai dulu agar tidak tabrakan (race condition)
          await new Promise((r) => setTimeout(r, 350));

          const searchTitle = cleanTrackSearchTitle(track.info.title, track.info.author);

          // Coba Deezer dulu, lalu SoundCloud non-Go+
          let fallbackTrack = null;
          for (const src of ['dzsearch', 'scsearch']) {
            try {
              const fbRes = await player.search({ query: searchTitle, source: src }, track.requester);
              if (fbRes?.tracks?.length > 0) {
                fallbackTrack = pickBestPlayableTrack(fbRes.tracks, src);
                if (fallbackTrack) break;
              }
            } catch (_) {}
          }

          if (fallbackTrack) {
            await player.play({ clientTrack: fallbackTrack });
            player.deleteData('fallback_in_progress');
            return;
          }
        } catch (fbErr) {
          console.error('[FALLBACK ERROR]:', fbErr.message);
        } finally {
          player.deleteData('fallback_in_progress');
        }
      } else {
        player.deleteData('fallback_attempted');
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
};
