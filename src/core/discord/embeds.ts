import { EmbedBuilder } from "discord.js";

// Discord brand colors for consistent embed styling.
export const EmbedColors = {
    Success: 0x57f287,
    Error: 0xed4245,
    Warning: 0xfee75c,
    Info: 0x5865f2,
    Neutral: 0x2b2d31,
    Progress: 0xeb459e,
} as const;

const FOOTER_TEXT = "Discodex";

function baseEmbed(color: number) {
    return new EmbedBuilder().setColor(color).setFooter({ text: FOOTER_TEXT }).setTimestamp();
}

export function successEmbed(title: string, description?: string) {
    const embed = baseEmbed(EmbedColors.Success).setTitle(title);
    if (description) embed.setDescription(description);
    return embed;
}

export function errorEmbed(title: string, description?: string) {
    const embed = baseEmbed(EmbedColors.Error).setTitle(title);
    if (description) embed.setDescription(description);
    return embed;
}

export function infoEmbed(title: string, description?: string) {
    const embed = baseEmbed(EmbedColors.Info).setTitle(title);
    if (description) embed.setDescription(description);
    return embed;
}

export function warningEmbed(title: string, description?: string) {
    const embed = baseEmbed(EmbedColors.Warning).setTitle(title);
    if (description) embed.setDescription(description);
    return embed;
}

export function progressEmbed(title: string, description?: string) {
    const embed = baseEmbed(EmbedColors.Progress).setTitle(title);
    if (description) embed.setDescription(description);
    return embed;
}
