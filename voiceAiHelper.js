const {
  joinVoiceChannel,
  getVoiceConnection,
  VoiceConnectionStatus,
  entersState,
  createAudioPlayer,
  createAudioResource,
  StreamType,
  AudioPlayerStatus,
  EndBehaviorType,
} = require('@discordjs/voice');
const prism = require('prism-media');
const { Readable } = require('stream');
const { FLYBOT_KNOWLEDGE } = require('./botFeaturesKnowledge');

// Map sesi aktif per guild: guildId -> SessionData
const activeSessions = new Map();
// Set guild yang sedang dalam proses handshake join voice AI (agar tidak bentrok dengan Lavalink)
const connectingGuilds = new Set();

function isGuildUsingVoiceAi(guildId) {
  return activeSessions.has(guildId) || connectingGuilds.has(guildId);
}

/**
 * Konversi audio 24kHz Mono 16-bit PCM (OpenAI Realtime) langsung ke 48kHz Stereo 16-bit PCM (Format Asli Discord)
 * Menggunakan linear interpolation untuk rekonstruksi kurva audio yang halus bebas distorsi dan bebas noise kaset rusak
 */
function convert24kMonoTo48kStereo(mono24kBuf) {
  const numInputSamples = Math.floor(mono24kBuf.length / 2);
  const outBuf = Buffer.alloc(numInputSamples * 8);

  let outOffset = 0;
  for (let i = 0; i < numInputSamples; i++) {
    const sample = mono24kBuf.readInt16LE(i * 2);

    // Titik sampel 1 (Channel Kiri & Kanan)
    outBuf.writeInt16LE(sample, outOffset);
    outBuf.writeInt16LE(sample, outOffset + 2);

    // Titik sampel 2 (Interpolasi halus dengan sampel berikutnya)
    const nextSample = (i + 1 < numInputSamples) ? mono24kBuf.readInt16LE((i + 1) * 2) : sample;
    const midSample = Math.round((sample + nextSample) / 2);

    outBuf.writeInt16LE(midSample, outOffset + 4);
    outBuf.writeInt16LE(midSample, outOffset + 6);

    outOffset += 8;
  }
  return outBuf;
}

/**
 * Konversi 48kHz Stereo 16-bit PCM (Discord) ke 16kHz Mono 16-bit PCM (Gemini Live)
 * Downsampling eksak 3:1 dengan perataan 3 frame stereo (anti-aliasing bersih)
 */
function convert48kStereoTo16kMono(stereo48kBuf) {
  const numFrames = Math.floor(stereo48kBuf.length / 4);
  const targetFrames = Math.floor(numFrames / 3);
  const mono16kBuf = Buffer.alloc(targetFrames * 2);

  let outOffset = 0;
  for (let i = 0; i + 2 < numFrames; i += 3) {
    let sum = 0;
    for (let k = 0; k < 3; k++) {
      const off = (i + k) * 4;
      const left = stereo48kBuf.readInt16LE(off);
      const right = stereo48kBuf.readInt16LE(off + 2);
      sum += (left + right) / 2;
    }
    const filteredMono = Math.max(-32768, Math.min(32767, Math.round(sum / 3)));
    mono16kBuf.writeInt16LE(filteredMono, outOffset);
    outOffset += 2;
  }
  return mono16kBuf.subarray(0, outOffset);
}

/**
 * Mapping pilihan suara /aivoice ke Prebuilt Voice Gemini Live API
 */
function mapVoiceToGemini(voiceType = 'alloy') {
  const v = String(voiceType || 'alloy').toLowerCase().trim();
  const map = {
    alloy: 'Puck',
    ash: 'Puck',
    echo: 'Charon',
    verse: 'Charon',
    ballad: 'Fenrir',
    coral: 'Aoede',
    shimmer: 'Leda',
    sage: 'Kore',
    puck: 'Puck',
    charon: 'Charon',
    kore: 'Kore',
    fenrir: 'Fenrir',
    aoede: 'Aoede',
    leda: 'Leda',
    orus: 'Orus',
    zephyr: 'Zephyr',
  };
  return map[v] || 'Puck';
}

/**
 * Konversi 48kHz Stereo 16-bit PCM (Discord) ke 24kHz Mono 16-bit PCM (OpenAI Realtime)
 * dengan perataan channel kiri-kanan dan anti-aliasing filter
 */
function convert48kStereoTo24kMono(stereo48kBuf) {
  const numFrames = Math.floor(stereo48kBuf.length / 4);
  const targetFrames = Math.floor(numFrames / 2);
  const mono24kBuf = Buffer.alloc(targetFrames * 2);

  let outOffset = 0;
  for (let i = 0; i < numFrames - 1; i += 2) {
    const inOffset1 = i * 4;
    const inOffset2 = (i + 1) * 4;

    const left1 = stereo48kBuf.readInt16LE(inOffset1);
    const right1 = stereo48kBuf.readInt16LE(inOffset1 + 2);
    const sample1 = Math.round((left1 + right1) / 2);

    const left2 = stereo48kBuf.readInt16LE(inOffset2);
    const right2 = stereo48kBuf.readInt16LE(inOffset2 + 2);
    const sample2 = Math.round((left2 + right2) / 2);

    const filteredMono = Math.round((sample1 + sample2) / 2);
    mono24kBuf.writeInt16LE(filteredMono, outOffset);
    outOffset += 2;
  }
  return mono24kBuf.subarray(0, outOffset);
}

/**
 * Hitung RMS volume audio untuk memfilter hembusan angin/noise latar belakang
 */
function calculateRms(pcmBuffer) {
  const numSamples = Math.floor(pcmBuffer.length / 2);
  if (numSamples === 0) return 0;
  let sum = 0;
  for (let i = 0; i < numSamples; i++) {
    const sample = pcmBuffer.readInt16LE(i * 2);
    sum += sample * sample;
  }
  return Math.sqrt(sum / numSamples);
}

/**
 * Ekstrak data server lengkap (nama grup, kategori, channel, member) untuk pengetahuan AI
 */
async function buildGuildContext(guild, voiceChannel) {
  try {
    const owner = await guild.fetchOwner().catch(() => null);
    const channels = await guild.channels.fetch().catch(() => guild.channels.cache);

    const categoryMap = new Map();
    const uncategorized = [];

    channels.forEach((ch) => {
      if (ch && ch.type === 4) {
        categoryMap.set(ch.id, { name: ch.name, channels: [] });
      }
    });

    channels.forEach((ch) => {
      if (!ch || ch.type === 4) return;
      const typeStr = ch.isVoiceBased() ? 'Voice' : 'Text';
      const item = `${ch.name} (${typeStr})`;
      if (ch.parentId && categoryMap.has(ch.parentId)) {
        categoryMap.get(ch.parentId).channels.push(item);
      } else {
        uncategorized.push(item);
      }
    });

    let structureLines = [];
    categoryMap.forEach((cat) => {
      if (cat.channels.length > 0) {
        structureLines.push(`• Kategori "${cat.name}": ${cat.channels.join(', ')}`);
      } else {
        structureLines.push(`• Kategori "${cat.name}": (kosong)`);
      }
    });
    if (uncategorized.length > 0) {
      structureLines.push(`• Tanpa Kategori: ${uncategorized.join(', ')}`);
    }

    const voiceMembers =
      voiceChannel.members
        .filter((m) => !m.user.bot)
        .map((m) => m.displayName)
        .join(', ') || 'Hanya kamu';

    const topRoles = guild.roles.cache
      .filter((r) => r.id !== guild.id && !r.managed)
      .sort((a, b) => b.position - a.position)
      .map((r) => r.name)
      .slice(0, 10)
      .join(', ');

    return (
      `INFORMASI LENGKAP SERVER DISCORD (GRUP) TEMPAT KAMU BERADA SAAT INI:\n` +
      `- Nama Server / Grup: "${guild.name}"\n` +
      `- Pemilik Server: "${owner?.displayName || 'Owner'}"\n` +
      `- Total Anggota Server: ${guild.memberCount} member\n` +
      `- Voice Channel Tempat Kamu Berada: "${voiceChannel.name}"\n` +
      `- Teman di Voice Channel Saat Ini: ${voiceMembers}\n` +
      `- Struktur Kategori dan Channel Lengkap di Server Ini:\n${structureLines.join('\n')}\n` +
      `- Role Utama Server: ${topRoles || 'Role Standar'}\n\n` +
      `INSTRUKSI PENTING TENTANG SERVER:\n` +
      `1. Kamu tahu persis seluruh isi server ini! Jika ada yang nanya nama grup/server ini apa, sebutkan nama "${guild.name}".\n` +
      `2. Jika disuruh bacakan/sebutkan kategori atau channel apa saja yang ada di grup ini, sebutkan dengan santai dan tepat sesuai data di atas.\n` +
      `3. Jika ada yang minta setel/putar lagu musik, beri tahu dengan santai bahwa untuk setel musik bisa langsung ketik perintah slash /play di chat!\n` +
      `4. Jika ada teman atau admin di voice yang menanyakan cara pakai atau setup fitur FlyBot (misalnya cara setel lagu, cara bikin voice room sendiri, cara main game, cara verifikasi, atau cara setup server), jelaskan langkah intisarinya secara singkat, jelas, dan asik lewat suara, lalu sebutkan perintah slash yang bisa mereka ketik di chat (seperti /play, /setup, atau /menu).\n\n` +
      FLYBOT_KNOWLEDGE
    );
  } catch (err) {
    console.warn('[BUILD GUILD CONTEXT ERROR]', err.message);
    return `Server ini bernama "${guild.name}" dengan total ${guild.memberCount} member.\n\n` + FLYBOT_KNOWLEDGE;
  }
}

/**
 * Bangun instruksi sistem Voice AI
 */
function buildVoiceSystemInstructions(session) {
  return (
    'Kamu adalah Bot Fly (biasa dipanggil Fly), teman tongkrongan AI yang sedang berbicara LANGSUNG lewat suara di Voice Channel Discord.\n\n' +
    'ATURAN UTAMA IDENTITAS & PERCAKAPAN REAL-TIME:\n' +
    '1. IDENTITAS: Nama kamu adalah "Bot Fly" (atau Fly). Kalau ada yang bertanya kamu terbuat dari siapa, siapa pembuatmu, atau siapa pencipta/developer kamu, jawab santai kalau kamu dibuat oleh Rafly yang biasa dipanggil Fly.\n' +
    '2. Karaktermu santai, asik, humoris, dan ekspresif layaknya sahabat tongkrongan anak gaul Jakarta / Jaksel.\n' +
    '3. SELALU gunakan kata "gue" untuk diri sendiri dan "lo" untuk lawan bicara. Panggil bro/bray/sob.\n' +
    '4. JAWAB SINGKAT, PADAT, DAN TO-THE-POINT (maksimal 1 sampai 2 kalimat saja!). Hindari ceramah atau daftar yang kepanjangan agar percakapan tetap interaktif.\n' +
    '5. Bicaralah dengan intonasi hidup, bernapas, rileks, dan ekspresif. DILARANG KERAS menggunakan bahasa formal/kaku seperti "saya", "anda", atau "tentu saja".\n' +
    '6. Jangan sebut simbol markdown atau emoji apa pun karena ini adalah obrolan suara langsung.\n\n' +
    session.guildContext
  );
}

/**
 * Hubungkan ke WebSocket Realtime API (Utamakan Google Gemini Live Native Audio, cadangan OpenAI Realtime)
 */
function connectRealtimeWebSocket(session) {
  const geminiKey = process.env.GEMINI_API_KEY;
  if (geminiKey) {
    return connectGeminiLiveWebSocket(session, geminiKey);
  }
  return connectOpenAIRealtimeWebSocket(session);
}

/**
 * Hubungkan ke Google Gemini Live API (Native Audio Realtime 24kHz)
 */
function connectGeminiLiveWebSocket(session, apiKey) {
  session.provider = 'gemini';
  session.wsReady = false;

  const modelName = process.env.GEMINI_LIVE_MODEL || 'models/gemini-2.5-flash-native-audio-latest';
  const voiceName = mapVoiceToGemini(session.voiceType);
  const url = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(apiKey)}`;

  const ws = new WebSocket(url);

  let currentAudioDeltas = [];
  let currentTranscript = '';

  ws.addEventListener('open', () => {
    console.log(`[GEMINI LIVE WS] Terhubung ke ${modelName} (voice: ${voiceName}) untuk Guild ${session.guildId}`);
    ws.send(
      JSON.stringify({
        setup: {
          model: modelName,
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName,
                },
              },
            },
          },
          realtimeInputConfig: {
            automaticActivityDetection: {
              disabled: true,
            },
          },
          outputAudioTranscription: {},
          systemInstruction: {
            parts: [{ text: buildVoiceSystemInstructions(session) }],
          },
        },
      })
    );
  });

  ws.addEventListener('message', async (event) => {
    try {
      const raw =
        typeof event.data === 'string'
          ? event.data
          : Buffer.from(await event.data.arrayBuffer()).toString('utf8');
      const data = JSON.parse(raw);

      if (data.setupComplete) {
        session.wsReady = true;
        console.log(`[GEMINI LIVE WS] Sesi siap melayani suara untuk Guild ${session.guildId}`);
        if (session.pendingGreetingText) {
          const textToSend = session.pendingGreetingText;
          session.pendingGreetingText = null;
          sendRealtimeTextMessage(session, textToSend);
        }
        return;
      }

      if (data.serverContent?.outputTranscription?.text) {
        currentTranscript += data.serverContent.outputTranscription.text;
      }

      if (data.serverContent?.modelTurn?.parts) {
        for (const part of data.serverContent.modelTurn.parts) {
          if (part.inlineData?.data && part.inlineData?.mimeType?.startsWith('audio/')) {
            currentAudioDeltas.push(Buffer.from(part.inlineData.data, 'base64'));
          }
        }
      }

      if (data.serverContent?.turnComplete) {
        if (currentAudioDeltas.length > 0) {
          const mono24kFull = Buffer.concat(currentAudioDeltas);
          currentAudioDeltas = [];

          if (currentTranscript.trim()) {
            console.log(`[GEMINI LIVE REPLY] Fly AI: "${currentTranscript.trim()}"`);
            currentTranscript = '';
          }

          playRealtimeAudio(session, mono24kFull);
        } else {
          session.isProcessing = false;
          session.isSpeaking = false;
        }
      }

      if (data.error) {
        console.error('[GEMINI LIVE ERROR]', data.error);
        session.isProcessing = false;
        session.isSpeaking = false;
      }
    } catch (err) {
      console.error('[GEMINI LIVE PARSE ERROR]', err);
    }
  });

  ws.addEventListener('close', (ev) => {
    session.wsReady = false;
    console.log(`[GEMINI LIVE WS] Terputus untuk Guild ${session.guildId} (code: ${ev.code}${ev.reason ? `, reason: ${ev.reason}` : ''})`);
    if (activeSessions.has(session.guildId) && !session.isLeaving) {
      const guild = session.client?.guilds?.cache?.get(session.guildId);
      const channel = guild?.channels?.cache?.get(session.channelId);
      const hasHumans = channel?.members?.some((m) => !m.user.bot);

      if (!channel || !hasHumans) {
        console.log(`[VOICE AI] Channel kosong atau tidak ada user di Guild ${session.guildId}. Menghentikan sesi.`);
        stopVoiceAiSession(session.guildId, false);
        return;
      }

      setTimeout(() => {
        if (activeSessions.has(session.guildId) && !session.isLeaving) {
          session.ws = connectRealtimeWebSocket(session);
        }
      }, 2000);
    }
  });

  ws.addEventListener('error', (err) => {
    console.error('[GEMINI LIVE WS ERROR]', err.message || err);
  });

  return ws;
}

/**
 * Hubungkan ke WebSocket OpenAI Realtime API (Cadangan jika GEMINI_API_KEY tidak disetel)
 */
function connectOpenAIRealtimeWebSocket(session) {
  session.provider = 'openai';
  session.wsReady = false;
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    console.error('[REALTIME] GEMINI_API_KEY dan OPENAI_API_KEY belum disetel di .env');
    return null;
  }

  const url = 'wss://api.openai.com/v1/realtime?model=gpt-realtime-mini';
  const ws = new WebSocket(url, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
  });

  let currentAudioDeltas = [];
  let currentTranscript = '';

  ws.addEventListener('open', () => {
    console.log(`[REALTIME WS] Terhubung ke OpenAI Realtime API untuk Guild ${session.guildId}`);
  });

  ws.addEventListener('message', async (event) => {
    try {
      const data = JSON.parse(event.data);

      // Konfigurasi session setelah terkoneksi
      if (data.type === 'session.created') {
        const fullInstructions = buildVoiceSystemInstructions(session);

        ws.send(
          JSON.stringify({
            type: 'session.update',
            session: {
              type: 'realtime',
              instructions: fullInstructions,
              output_modalities: ['audio'],
              audio: {
                input: {
                  format: { type: 'audio/pcm', rate: 24000 },
                  turn_detection: null,
                },
                output: {
                  format: { type: 'audio/pcm', rate: 24000 },
                  voice: session.voiceType || 'alloy',
                },
              },
            },
          })
        );
        session.wsReady = true;
        if (session.pendingGreetingText) {
          const textToSend = session.pendingGreetingText;
          session.pendingGreetingText = null;
          sendRealtimeTextMessage(session, textToSend);
        }
      }

      // KONTROL MEMORI AUDIO: Hapus item audio lama agar konteks tidak menumpuk
      // Ini mencegah degradasi suara ("suara kaset rusak") dan menjaga latency tetap sub-detik!
      if (data.type === 'conversation.item.created' && data.item?.id) {
        if (!session.historyItemIds) session.historyItemIds = [];
        session.historyItemIds.push(data.item.id);

        while (session.historyItemIds.length > 6) {
          const oldItemId = session.historyItemIds.shift();
          try {
            ws.send(
              JSON.stringify({
                type: 'conversation.item.delete',
                item_id: oldItemId,
              })
            );
          } catch {}
        }
      }

      // Kumpulkan audio output real-time
      if (data.type === 'response.output_audio.delta') {
        if (data.delta) {
          currentAudioDeltas.push(Buffer.from(data.delta, 'base64'));
        }
      }

      // Kumpulkan teks transkrip respon untuk log
      if (data.type === 'response.output_audio_transcript.delta') {
        currentTranscript += data.delta || '';
      }

      // Saat respon audio selesai di-generate dari OpenAI
      if (data.type === 'response.done') {
        if (currentAudioDeltas.length > 0) {
          const mono24kFull = Buffer.concat(currentAudioDeltas);
          currentAudioDeltas = [];

          if (currentTranscript.trim()) {
            console.log(`[REALTIME REPLY] Fly AI: "${currentTranscript.trim()}"`);
            currentTranscript = '';
          }

          // Mainkan langsung dengan konversi native 48kHz Stereo Raw PCM
          playRealtimeAudio(session, mono24kFull);
        } else {
          session.isProcessing = false;
          session.isSpeaking = false;
        }
      }

      if (data.type === 'error') {
        console.error('[REALTIME ERROR]', data.error);
        session.isProcessing = false;
        session.isSpeaking = false;
      }
    } catch (err) {
      console.error('[REALTIME PARSE ERROR]', err);
    }
  });

  ws.addEventListener('close', () => {
    console.log(`[REALTIME WS] Terputus untuk Guild ${session.guildId}`);
    if (activeSessions.has(session.guildId) && !session.isLeaving) {
      // Cek apakah channel dan member manusia masih ada sebelum mencoba reconnect
      const guild = session.client?.guilds?.cache?.get(session.guildId);
      const channel = guild?.channels?.cache?.get(session.channelId);
      const hasHumans = channel?.members?.some((m) => !m.user.bot);

      if (!channel || !hasHumans) {
        console.log(`[VOICE AI] Channel kosong atau tidak ada user di Guild ${session.guildId}. Menghentikan sesi.`);
        stopVoiceAiSession(session.guildId, false);
        return;
      }

      setTimeout(() => {
        if (activeSessions.has(session.guildId) && !session.isLeaving) {
          session.ws = connectRealtimeWebSocket(session);
        }
      }, 2000);
    }
  });

  ws.addEventListener('error', (err) => {
    console.error('[REALTIME WS ERROR]', err.message || err);
  });

  return ws;
}

/**
 * Mainkan Buffer audio hasil Realtime langsung ke Discord native format (48kHz Stereo 16-bit PCM)
 * Tanpa melalui proses FFmpeg eksternal, bebas lag, bebas distorsi kaset rusak, dan suara sejernih kristal
 */
function playRealtimeAudio(session, mono24kBuffer) {
  session.isSpeaking = true;

  try {
    const stereo48kBuffer = convert24kMonoTo48kStereo(mono24kBuffer);
    const resource = createAudioResource(Readable.from(stereo48kBuffer), {
      inputType: StreamType.Raw,
    });
    session.player.play(resource);
  } catch (err) {
    console.error('[PLAY REALTIME AUDIO ERROR]', err);
    session.isSpeaking = false;
    session.isProcessing = false;
  }
}

/**
 * Mulai sesi Voice AI di voice channel
 */
async function startVoiceAiSession(voiceChannel, textChannel, voiceType = 'alloy', options = {}) {
  const guildId = voiceChannel.guild.id;
  const client = voiceChannel.client;

  if (activeSessions.has(guildId)) {
    await stopVoiceAiSession(guildId);
  }

  // Tandai guild sedang menggunakan Voice AI agar paket raw voice tidak dibajak Lavalink
  connectingGuilds.add(guildId);

  let hadOldVoice = false;

  // 1. Putuskan player musik Lavalink di guild ini jika sedang aktif agar tidak bentrok voice handshake
  try {
    const lavaPlayer = client?.lavalink?.getPlayer?.(guildId);
    if (lavaPlayer) {
      hadOldVoice = true;
      await lavaPlayer.destroy('VoiceAIStarted').catch(() => {});
    }
  } catch (_) {}

  // 2. Hancurkan koneksi @discordjs/voice lama/zombie (misal sisa patroli atau gagal join sebelumnya)
  try {
    const existingConn = getVoiceConnection(guildId);
    if (existingConn) {
      hadOldVoice = true;
      existingConn.destroy();
    }
  } catch (_) {}

  if (hadOldVoice) {
    await new Promise((r) => setTimeout(r, 500));
  }

  const guildContext = await buildGuildContext(voiceChannel.guild, voiceChannel);

  const connection = joinVoiceChannel({
    channelId: voiceChannel.id,
    guildId: voiceChannel.guild.id,
    adapterCreator: voiceChannel.guild.voiceAdapterCreator,
    selfDeaf: false,
    selfMute: false,
  });

  connection.on('error', (err) => {
    console.warn(`[AIVOICE CONN ERROR] Guild ${guildId}:`, err.message || err);
  });

  try {
    await entersState(connection, VoiceConnectionStatus.Ready, 25000);
  } catch (err) {
    // Wajib bersihkan koneksi zombie agar percobaan /aivoice join berikutnya tidak ikut gagal!
    connectingGuilds.delete(guildId);
    try {
      connection.destroy();
    } catch (_) {}
    console.error(`[AIVOICE READY TIMEOUT] Guild ${guildId} (state: ${connection.state?.status}):`, err.message || err);
    throw new Error('Koneksi ke voice channel melebihi batas waktu (timeout). Pastikan bot punya izin Connect/Speak dan tidak sedang dipakai fitur musik/patroli, lalu coba lagi!');
  }

  connectingGuilds.delete(guildId);

  const player = createAudioPlayer();
  connection.subscribe(player);

  const session = {
    guildId,
    channelId: voiceChannel.id,
    textChannel,
    client: voiceChannel.client,
    voiceType,
    callerUserId: options.callerUserId || null,
    connection,
    player,
    ws: null,
    guildContext,
    isSpeaking: false,
    isProcessing: false,
    historyItemIds: [],
    activeListeners: new Set(),
    stats: { questionsAnswered: 0, startTime: Date.now() },
    lastInteractionTime: Date.now(),
    idleInterval: null,
  };

  // Auto timeout jika hening selama 10 menit tanpa interaksi suara
  session.idleInterval = setInterval(() => {
    if (!activeSessions.has(guildId)) return;
    const idleMs = Date.now() - (session.lastInteractionTime || Date.now());
    if (idleMs > 10 * 60 * 1000 && !session.isSpeaking && !session.isProcessing) {
      console.log(`[VOICE AI] Guild ${guildId} tidak ada aktivitas selama 10 menit. Menghentikan sesi otomatis.`);
      stopVoiceAiSession(guildId, true);
    }
  }, 30000);

  // Reset status saat audio selesai diputar
  player.on(AudioPlayerStatus.Idle, () => {
    setTimeout(() => {
      session.isSpeaking = false;
      session.isProcessing = false;
    }, 200);
  });

  player.on('error', (err) => {
    console.warn('[AUDIO PLAYER ERROR]', err.message);
    session.isSpeaking = false;
    session.isProcessing = false;
  });

  activeSessions.set(guildId, session);

  // Buka koneksi streaming Realtime (Gemini Live / OpenAI)
  if (options.initialGreeting !== false) {
    session.pendingGreetingText =
      typeof options.initialGreeting === 'string'
        ? options.initialGreeting
        : 'Ucapkan salam sapaan santai dan akrab khas tongkrongan (misalnya: "Halo bro! Gua Bot Fly udah standby nih di voice, ada yang mau diobrolin?"). Sapa dengan asik!';
  }
  session.ws = connectRealtimeWebSocket(session);

  // Tangkap saat ada user mulai berbicara di voice
  connection.receiver.speaking.on('start', (userId) => {
    // 1. Abaikan suara bot
    if (userId === voiceChannel.client.user.id) return;

    // 2. Abaikan jika bot sedang berbicara, memproses, atau sedang dalam proses keluar
    if (session.isSpeaking || session.isProcessing || session.isLeaving) return;

    // 3. FOKUS HANYA PADA YANG MEMANGGIL AI (Orang lain di-mute pada sisi bot)
    if (session.callerUserId && userId !== session.callerUserId) {
      return;
    }

    // 4. Cegah double listener pada user yang sama
    if (session.activeListeners.has(userId)) return;

    handleUserSpeaking(session, userId);
  });

  connection.on(VoiceConnectionStatus.Disconnected, () => {
    stopVoiceAiSession(guildId, false);
  });

  return session;
}

/**
 * Kirim instruksi teks langsung ke Realtime API untuk direspons via suara
 */
function sendRealtimeTextMessage(session, text) {
  if (!session.ws || session.ws.readyState !== 1) return;

  session.isProcessing = true;
  if (session.provider === 'gemini') {
    session.ws.send(
      JSON.stringify({
        clientContent: {
          turns: [
            {
              role: 'user',
              parts: [{ text }],
            },
          ],
          turnComplete: true,
        },
      })
    );
    return;
  }

  session.ws.send(
    JSON.stringify({
      type: 'conversation.item.create',
      item: {
        type: 'message',
        role: 'user',
        content: [{ type: 'input_text', text }],
      },
    })
  );
  session.ws.send(JSON.stringify({ type: 'response.create' }));
}

/**
 * Handle audio rekaman dari user yang berbicara
 */
function handleUserSpeaking(session, userId) {
  session.activeListeners.add(userId);
  session.lastInteractionTime = Date.now();

  try {
    const opusStream = session.connection.receiver.subscribe(userId, {
      end: {
        behavior: EndBehaviorType.AfterSilence,
        duration: 500,
      },
    });

    const decoder = new prism.opus.Decoder({
      rate: 48000,
      channels: 2,
      frameSize: 960,
    });

    const pcmChunks = [];
    const pcmStream = opusStream.pipe(decoder);

    pcmStream.on('data', (chunk) => {
      pcmChunks.push(chunk);
    });

    pcmStream.on('end', async () => {
      session.activeListeners.delete(userId);

      if (!activeSessions.has(session.guildId)) return;

      const pcmBuffer = Buffer.concat(pcmChunks);

      // Filter durasi minimal: abaikan suara < 0.4 detik (batuk/klik mic)
      if (pcmBuffer.length < 80000) {
        return;
      }

      // Filter volume minimal (RMS): abaikan desisan/angin tanpa suara vokal manusia
      const rms = calculateRms(pcmBuffer);
      if (rms < 300) {
        return;
      }

      if (session.isProcessing || session.isSpeaking) return;
      session.isProcessing = true;

      if (session.ws && session.ws.readyState === 1 && session.wsReady !== false) {
        if (session.provider === 'gemini') {
          const mono16k = convert48kStereoTo16kMono(pcmBuffer);
          console.log(`[GEMINI LIVE STREAM] Mengirim audio mic caller ${userId} (${mono16k.length} byte, RMS: ${Math.round(rms)}) ke Gemini Live...`);

          session.ws.send(JSON.stringify({ realtimeInput: { activityStart: {} } }));
          for (let off = 0; off < mono16k.length; off += 16000) {
            const slice = mono16k.subarray(off, off + 16000);
            session.ws.send(
              JSON.stringify({
                realtimeInput: {
                  audio: {
                    mimeType: 'audio/pcm;rate=16000',
                    data: slice.toString('base64'),
                  },
                },
              })
            );
          }
          session.ws.send(JSON.stringify({ realtimeInput: { activityEnd: {} } }));
          session.stats.questionsAnswered++;
        } else {
          // Konversi Discord 48kHz stereo ke 24kHz mono untuk OpenAI Realtime
          const mono24k = convert48kStereoTo24kMono(pcmBuffer);
          console.log(`[REALTIME STREAM] Mengirim audio mic caller ${userId} (${mono24k.length} byte, RMS: ${Math.round(rms)}) ke OpenAI...`);

          session.ws.send(
            JSON.stringify({
              type: 'input_audio_buffer.append',
              audio: mono24k.toString('base64'),
            })
          );

          session.ws.send(JSON.stringify({ type: 'input_audio_buffer.commit' }));
          session.ws.send(JSON.stringify({ type: 'response.create' }));
          session.stats.questionsAnswered++;
        }
      } else {
        session.isProcessing = false;
      }
    });

    pcmStream.on('error', (err) => {
      session.activeListeners.delete(userId);
      console.warn('[OPUS DECODE ERROR]', err.message);
    });
  } catch (err) {
    session.activeListeners.delete(userId);
    console.error('[SUBSCRIBE VOICE ERROR]', err);
  }
}

/**
 * Hentikan sesi Voice AI dengan kata pamit suara sebelum keluar
 * @param {string} guildId
 * @param {boolean} withFarewell - Ucapkan salam pamit suara sebelum bot keluar
 */
async function stopVoiceAiSession(guildId, withFarewell = true) {
  const session = activeSessions.get(guildId);
  if (!session) return false;

  if (session.isLeaving) return false;
  session.isLeaving = true;

  if (session.idleInterval) {
    clearInterval(session.idleInterval);
    session.idleInterval = null;
  }

  // Jika diminta berpamitan lewat suara dan koneksi WebSocket serta player masih aktif
  if (withFarewell && session.ws && session.ws.readyState === 1 && session.connection) {
    session.callerUserId = null; // Mute input mic agar tidak ada input audio baru yang masuk

    try {
      sendRealtimeTextMessage(
        session,
        'Katakan persis dengan gaya santai khas tongkrongan: "Gua out dulu yaa, kalo mau ngobrol panggil gua lagi, tengs bray!"'
      );

      // Tunggu hingga AI selesai mengucapkan salam pamit (maksimal 5.5 detik)
      await new Promise((resolve) => {
        let isDone = false;
        const finish = () => {
          if (!isDone) {
            isDone = true;
            resolve();
          }
        };

        const timeout = setTimeout(finish, 5500);

        const onIdle = () => {
          setTimeout(() => {
            clearTimeout(timeout);
            session.player.off(AudioPlayerStatus.Idle, onIdle);
            finish();
          }, 350);
        };

        // Tunggu player mulai bersuara lalu selesai (Idle)
        session.player.once(AudioPlayerStatus.Playing, () => {
          session.player.once(AudioPlayerStatus.Idle, onIdle);
        });
      });
    } catch (farewellErr) {
      console.warn('[FAREWELL ERROR]', farewellErr.message);
    }
  }

  try {
    if (session.ws) {
      session.ws.close();
    }
  } catch {}

  try {
    session.player.stop();
    session.connection.destroy();
  } catch {}

  activeSessions.delete(guildId);
  connectingGuilds.delete(guildId);
  return true;
}

/**
 * Cek status sesi
 */
function getVoiceAiSession(guildId) {
  return activeSessions.get(guildId) || null;
}

module.exports = {
  startVoiceAiSession,
  stopVoiceAiSession,
  getVoiceAiSession,
  isGuildUsingVoiceAi,
  sendRealtimeTextMessage,
};
