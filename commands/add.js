const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  ChannelType,
  MessageFlags,
  EmbedBuilder,
  ActionRowBuilder,
  StringSelectMenuBuilder,
} = require('discord.js');
const {
  ADD_FEATURE_CATALOG,
  getAddFeatureDef,
  executeAddFeature,
} = require('../individualAddHelper');

function buildSuccessEmbed(guild, result) {
  const { def, channels, category } = result;
  const channelList = channels.map((c) => `• <#${c.id}>`).join('\n');

  return new EmbedBuilder()
    .setColor(0x57F287)
    .setAuthor({
      name: `${guild.name} • Tambah Fitur Mandiri`,
      iconURL: guild.iconURL() || undefined,
    })
    .setTitle(`✅ Channel Fitur Berhasil Dibuat!`)
    .setDescription(
      `**Fitur:** ${def.name}\n` +
      `**Fungsi:** ${def.desc}\n` +
      (category ? `**Kategori:** \`${category.name}\`\n` : '') +
      `\n**Channel Aktif (${channels.length}):**\n${channelList}\n\n` +
      `*Panel interaktif, panduan, dan database fitur telah tersambung otomatis — siap langsung dipakai!*`
    )
    .setFooter({ text: 'Gunakan /add kembali untuk menambah channel fitur lainnya satu per satu' })
    .setTimestamp();
}

function buildInteractiveAddPanel(guild) {
  const embed = new EmbedBuilder()
    .setColor(0x5865F2)
    .setAuthor({
      name: 'FlyBot • Tambah Fitur Satuan (/add)',
      iconURL: guild.client.user.displayAvatarURL(),
    })
    .setTitle('➕ Tambah Channel Fitur Individu (Tanpa Setup All-in-One)')
    .setDescription(
      `Pilih salah satu fitur pada menu dropdown di bawah ini, dan bot akan **langsung membuatkan channel + panel otomatisnya** di server kamu!\n\n` +
      `> 💡 **Tips Cepat:** Kamu juga bisa langsung mengetik \`/add fitur:\` (contoh: \`/add fitur:hd-foto\`, \`/add fitur:tiktok-convert\`, \`/add fitur:kuis-matematika\`) dari kolom chat!`
    )
    .setFooter({ text: `Tersedia total ${ADD_FEATURE_CATALOG.length} fitur mandiri siap pakai` })
    .setTimestamp();

  // Menu 1: AI, Desain, Sosmed Converter, Musik & Voice (15 item <= 25 batas Discord)
  const menu1Items = ADD_FEATURE_CATALOG.filter((f) =>
    ['ai_desain', 'sosmed', 'music_voice'].includes(f.group)
  ).slice(0, 25);

  // Menu 2: Mini Games & Kuis Berhadiah XP/Koin (14 item <= 25 batas Discord)
  const menu2Items = ADD_FEATURE_CATALOG.filter((f) => f.group === 'minigames').slice(0, 25);

  // Menu 3: Notifikasi, Welcome, Level, Verifikasi, Tiket, Log & Stats (13 item <= 25 batas Discord)
  const menu3Items = ADD_FEATURE_CATALOG.filter((f) => f.group === 'notify_system').slice(0, 25);

  const buildMenu = (customId, placeholder, items) =>
    new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(customId)
        .setPlaceholder(placeholder)
        .addOptions(
          items.map((f) => ({
            label: f.name.slice(0, 100),
            description: f.desc.slice(0, 100),
            value: f.key,
          }))
        )
    );

  return {
    embeds: [embed],
    components: [
      buildMenu('add_menu_media_ai', '🤖 Pilih Fitur AI, Desain, Converter, Musik & Voice...', menu1Items),
      buildMenu('add_menu_minigames', '🎮 Pilih Fitur Mini Games & Kuis (XP + Koin)...', menu2Items),
      buildMenu('add_menu_server', '⚙️ Pilih Fitur Welcome, Level, Tiket, Verif & Moderasi...', menu3Items),
    ],
  };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('add')
    .setDescription('Tambahkan channel fitur bot satu per satu secara otomatis (contoh: /add hd-foto)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .setDMPermission(false)
    .addStringOption((opt) =>
      opt
        .setName('fitur')
        .setDescription('Ketik/pilih nama fitur yang ingin dibuatkan channel-nya (kosongkan untuk buka menu klik)')
        .setRequired(false)
        .setAutocomplete(true)
    )
    .addChannelOption((opt) =>
      opt
        .setName('kategori')
        .setDescription('Opsional: Pilih kategori tempat channel akan diletakkan (kosongkan untuk kategori otomatis)')
        .addChannelTypes(ChannelType.GuildCategory)
        .setRequired(false)
    ),

  async autocomplete(interaction) {
    const focused = String(interaction.options.getFocused() || '').toLowerCase().trim();

    let matches = ADD_FEATURE_CATALOG;
    if (focused) {
      matches = ADD_FEATURE_CATALOG.filter((f) => {
        const hay = `${f.key} ${f.name} ${f.desc} ${(f.aliases || []).join(' ')}`.toLowerCase();
        return hay.includes(focused);
      });
    }

    const choices = matches.slice(0, 25).map((f) => ({
      name: f.name.slice(0, 100),
      value: f.key,
    }));

    await interaction.respond(choices).catch(() => {});
  },

  async execute(interaction) {
    const hasPerm =
      interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels) ||
      interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) ||
      interaction.memberPermissions?.has(PermissionFlagsBits.Administrator) ||
      interaction.guild?.ownerId === interaction.user.id;

    if (!hasPerm) {
      return interaction.reply({
        content: 'Perintah ini hanya bisa dijalankan oleh Admin atau pengurus server yang memiliki izin **Manage Channels**.',
        flags: MessageFlags.Ephemeral,
      });
    }

    const rawFeature = interaction.options.getString('fitur');
    const customCategory = interaction.options.getChannel('kategori') || null;

    // KASUS 1: Admin langsung memilih fitur dari autocomplete `/add fitur:hd-foto`
    if (rawFeature) {
      const cleanKey = rawFeature.trim().toLowerCase();
      const matched =
        getAddFeatureDef(cleanKey) ||
        ADD_FEATURE_CATALOG.find(
          (f) =>
            f.channelName.toLowerCase().includes(cleanKey) ||
            (f.aliases || []).some((a) => a.toLowerCase() === cleanKey)
        );

      if (!matched) {
        return interaction.reply({
          content: `❌ Fitur \`${rawFeature}\` tidak ditemukan. Ketik \`/add\` tanpa isi parameter atau pilih langsung dari daftar saran yang muncul ya!`,
          flags: MessageFlags.Ephemeral,
        });
      }

      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      try {
        const result = await executeAddFeature(interaction.guild, matched.key, customCategory);
        const embed = buildSuccessEmbed(interaction.guild, result);
        return await interaction.editReply({ embeds: [embed] });
      } catch (err) {
        console.error(`[ADD FEATURE ERROR - ${matched.key}]:`, err);
        return await interaction.editReply({
          content: `❌ Gagal membuat channel fitur **${matched.name}**: ${err.message}`,
        });
      }
    }

    // KASUS 2: Admin mengetik `/add` saja -> Tampilkan panel interaktif semua 42 fitur!
    const panel = buildInteractiveAddPanel(interaction.guild);
    const response = await interaction.reply({
      ...panel,
      flags: MessageFlags.Ephemeral,
      withResponse: true,
    });

    const replyMsg = response.resource?.message || (await interaction.fetchReply().catch(() => null));
    if (!replyMsg) return;

    const collector = replyMsg.createMessageComponentCollector({
      filter: (i) => i.user.id === interaction.user.id,
      time: 300000, // 5 menit
    });

    collector.on('collect', async (i) => {
      if (!i.isStringSelectMenu()) return;
      const selectedKey = i.values[0];
      const def = getAddFeatureDef(selectedKey);
      if (!def) return;

      await i.deferUpdate().catch(() => {});
      await interaction.editReply({
        content: `⏳ Sedang membuat channel **${def.channelName}** beserta panel otomatisnya...`,
        embeds: [],
        components: [],
      }).catch(() => {});

      try {
        const result = await executeAddFeature(interaction.guild, selectedKey, customCategory);
        const embed = buildSuccessEmbed(interaction.guild, result);
        await interaction.editReply({
          content: null,
          embeds: [embed],
          components: panel.components, // Biarkan dropdown tetap muncul agar admin bisa klik tambah fitur lain lagi!
        }).catch(() => {});
      } catch (err) {
        console.error(`[ADD MENU ERROR - ${selectedKey}]:`, err);
        await interaction.editReply({
          content: `❌ Gagal membuat fitur **${def.name}**: ${err.message}`,
          components: panel.components,
        }).catch(() => {});
      }
    });
  },
};
