const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  MessageFlags,
  EmbedBuilder,
} = require('discord.js');
const { enableFeature, disableFeature, isFeatureDisabled } = require('../featureToggleHelper');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('level')
    .setDescription('Nyalakan atau matikan fitur & channel Level secara otomatis')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .setDMPermission(false)
    .addSubcommand((sub) =>
      sub
        .setName('on')
        .setDescription('Aktifkan fitur Level & buat kembali channel #levels otomatis')
    )
    .addSubcommand((sub) =>
      sub
        .setName('off')
        .setDescription('Matikan fitur Level & hapus channel #levels secara otomatis')
    )
    .addSubcommand((sub) =>
      sub
        .setName('status')
        .setDescription('Cek apakah fitur Level sedang aktif atau nonaktif')
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    try {
      if (sub === 'off') {
        const res = await disableFeature(interaction.guild, 'level');
        const embed = new EmbedBuilder()
          .setColor(0xED4245)
          .setTitle('🔴 Fitur Level Dimatikan (OFF)')
          .setDescription(
            `Fitur **Level** telah dinonaktifkan di server ini.\n\n` +
            (res.deletedNames.length > 0
              ? `• Channel dihapus otomatis: ${res.deletedNames.map((n) => `\`#${n}\``).join(', ')}\n`
              : `• Tidak ada channel level yang perlu dihapus.\n`) +
            `• Notifikasi naik level tidak akan dikirim sementara fitur ini OFF.\n` +
            `• Ketik \`/level on\` kapan saja untuk membuat ulang channel & mengaktifkannya kembali.`
          )
          .setTimestamp();
        return interaction.editReply({ embeds: [embed] }).catch(() => {
          interaction.user.send({ embeds: [embed] }).catch(() => {});
        });
      }

      if (sub === 'on') {
        const res = await enableFeature(interaction.guild, 'level');
        const embed = new EmbedBuilder()
          .setColor(0x57F287)
          .setTitle('🟢 Fitur Level Diaktifkan (ON)')
          .setDescription(
            `Fitur **Level** berhasil diaktifkan kembali!\n\n` +
            (res.channel ? `• Channel Levels: <#${res.channel.id}>\n` : '') +
            `• Notifikasi naik level otomatis akan kembali dikirim ke channel tersebut.\n` +
            `• Ketik \`/level off\` jika ingin mematikannya lagi.`
          )
          .setTimestamp();
        return interaction.editReply({ embeds: [embed] }).catch(() => {
          interaction.user.send({ embeds: [embed] }).catch(() => {});
        });
      }

      const disabled = isFeatureDisabled(interaction.guild.id, 'level');
      return interaction.editReply({
        content: disabled
          ? '🔴 Status fitur **Level**: **NONAKTIF (OFF)**. Ketik `/level on` untuk mengaktifkan & membuat channel.'
          : '🟢 Status fitur **Level**: **AKTIF (ON)**. Ketik `/level off` untuk mematikan & menghapus channel.',
      });
    } catch (err) {
      return interaction.editReply({
        content: `Gagal mengubah status Level: ${err.message}`,
      });
    }
  },
};
