const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  MessageFlags,
  EmbedBuilder,
} = require('discord.js');
const { enableFeature, disableFeature, isFeatureDisabled } = require('../featureToggleHelper');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('achievement')
    .setDescription('Nyalakan atau matikan fitur & channel Achievement secara otomatis')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .setDMPermission(false)
    .addSubcommand((sub) =>
      sub
        .setName('on')
        .setDescription('Aktifkan fitur Achievement & buat kembali channel #achievements otomatis')
    )
    .addSubcommand((sub) =>
      sub
        .setName('off')
        .setDescription('Matikan fitur Achievement & hapus channel #achievements secara otomatis')
    )
    .addSubcommand((sub) =>
      sub
        .setName('status')
        .setDescription('Cek apakah fitur Achievement sedang aktif atau nonaktif')
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    try {
      if (sub === 'off') {
        const res = await disableFeature(interaction.guild, 'achievement');
        const embed = new EmbedBuilder()
          .setColor(0xED4245)
          .setTitle('🔴 Fitur Achievement Dimatikan (OFF)')
          .setDescription(
            `Fitur **Achievement** telah dinonaktifkan di server ini.\n\n` +
            (res.deletedNames.length > 0
              ? `• Channel dihapus otomatis: ${res.deletedNames.map((n) => `\`#${n}\``).join(', ')}\n`
              : `• Tidak ada channel achievement yang perlu dihapus.\n`) +
            `• Notifikasi achievement tidak akan dikirim sementara fitur ini OFF.\n` +
            `• Ketik \`/achievement on\` kapan saja untuk membuat ulang channel & mengaktifkannya kembali.`
          )
          .setTimestamp();
        return interaction.editReply({ embeds: [embed] }).catch(() => {
          interaction.user.send({ embeds: [embed] }).catch(() => {});
        });
      }

      if (sub === 'on') {
        const res = await enableFeature(interaction.guild, 'achievement');
        const embed = new EmbedBuilder()
          .setColor(0x57F287)
          .setTitle('🟢 Fitur Achievement Diaktifkan (ON)')
          .setDescription(
            `Fitur **Achievement** berhasil diaktifkan kembali!\n\n` +
            (res.channel ? `• Channel Achievements: <#${res.channel.id}>\n` : '') +
            `• Notifikasi pencapaian prestasi otomatis akan kembali dikirim ke channel tersebut.\n` +
            `• Ketik \`/achievement off\` jika ingin mematikannya lagi.`
          )
          .setTimestamp();
        return interaction.editReply({ embeds: [embed] }).catch(() => {
          interaction.user.send({ embeds: [embed] }).catch(() => {});
        });
      }

      const disabled = isFeatureDisabled(interaction.guild.id, 'achievement');
      return interaction.editReply({
        content: disabled
          ? '🔴 Status fitur **Achievement**: **NONAKTIF (OFF)**. Ketik `/achievement on` untuk mengaktifkan & membuat channel.'
          : '🟢 Status fitur **Achievement**: **AKTIF (ON)**. Ketik `/achievement off` untuk mematikan & menghapus channel.',
      });
    } catch (err) {
      return interaction.editReply({
        content: `Gagal mengubah status Achievement: ${err.message}`,
      });
    }
  },
};
