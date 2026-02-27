import type {
    ChatInputCommandInteraction,
    Guild,
    GuildMember,
} from "discord.js";
import type { BotStateStore, GuildInstallation } from "../storage/state.js";
import { warningEmbed } from "./embeds.js";

export type GuildCommandContext = {
    guild: Guild;
    guildId: string;
    installation: GuildInstallation;
    member: GuildMember | null;
};

export async function resolveGuildCommandContext(args: {
    interaction: ChatInputCommandInteraction;
    stateStore: Pick<BotStateStore, "getGuildInstallation">;
    notInGuildMessage?: string;
    notInitializedMessage?: string;
    fetchMember?: boolean;
}): Promise<GuildCommandContext | null> {
    const notInGuildMessage =
        args.notInGuildMessage ?? "This command can only be used in a guild.";
    const notInitializedMessage =
        args.notInitializedMessage ??
        "Guild is not initialized. Run `/init` first.";

    if (
        !args.interaction.inGuild() ||
        !args.interaction.guildId ||
        !args.interaction.guild
    ) {
        const embed = warningEmbed("Guild Required", notInGuildMessage);
        await args.interaction.reply({
            embeds: [embed],
            flags: ["Ephemeral"],
        });
        return null;
    }

    const installation = await args.stateStore.getGuildInstallation(
        args.interaction.guildId,
    );
    if (!installation) {
        const embed = warningEmbed("Not Initialized", notInitializedMessage);
        await args.interaction.reply({
            embeds: [embed],
            flags: ["Ephemeral"],
        });
        return null;
    }

    const shouldFetchMember = args.fetchMember ?? true;
    const member = shouldFetchMember
        ? await args.interaction.guild.members
              .fetch(args.interaction.user.id)
              .catch(() => null)
        : null;

    return {
        guild: args.interaction.guild,
        guildId: args.interaction.guildId,
        installation,
        member,
    };
}
