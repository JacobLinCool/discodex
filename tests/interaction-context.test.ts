import type { ChatInputCommandInteraction } from "discord.js";
import assert from "node:assert/strict";
import test from "node:test";
import { resolveGuildCommandContext } from "../src/core/discord/interaction-context.js";

function createInteraction(overrides?: {
    inGuild?: boolean;
    guildId?: string | null;
    installationGuildId?: string | null;
    memberFetchReject?: boolean;
}) {
    const replies: Array<Record<string, unknown>> = [];
    const member = { id: "user-1" };
    const guild = {
        id: "guild-1",
        members: {
            fetch: async () => {
                if (overrides?.memberFetchReject) {
                    throw new Error("member fetch failed");
                }
                return member;
            },
        },
    };

    const interaction = {
        inGuild: () => overrides?.inGuild ?? true,
        guildId: overrides?.guildId ?? "guild-1",
        guild: overrides?.inGuild === false ? null : guild,
        user: { id: "user-1" },
        reply: async (payload: Record<string, unknown>) => {
            replies.push(payload);
        },
    } as unknown as ChatInputCommandInteraction;

    const stateStore = {
        getGuildInstallation: async (guildId: string) => {
            if (overrides?.installationGuildId === null) {
                return undefined;
            }
            return {
                guildId,
                categoryId: "cat-1",
                managerChannelId: "mgr-1",
                managerCodexThreadId: null,
                managerDebugEnabled: false,
                adminRoleId: "role-admin",
                userRoleId: "role-user",
                createdAt: 0,
                updatedAt: 0,
            };
        },
    };

    return {
        interaction,
        stateStore,
        replies,
        member,
        guild,
    };
}

test("resolveGuildCommandContext replies when not in guild", async () => {
    const { interaction, stateStore, replies } = createInteraction({
        inGuild: false,
    });

    const result = await resolveGuildCommandContext({
        interaction,
        stateStore,
    });

    assert.equal(result, null);
    assert.equal(replies.length, 1);
    const reply = replies[0];
    assert.deepEqual(reply.flags, ["Ephemeral"]);
    assert.ok(Array.isArray(reply.embeds), "reply should contain embeds");
    const embed = (reply.embeds as Array<{ data: { title?: string; description?: string } }>)[0];
    assert.ok(embed.data.description?.includes("guild"), "embed should mention guild");
});

test("resolveGuildCommandContext replies when guild is not initialized", async () => {
    const { interaction, stateStore, replies } = createInteraction({
        installationGuildId: null,
    });

    const result = await resolveGuildCommandContext({
        interaction,
        stateStore,
    });

    assert.equal(result, null);
    assert.equal(replies.length, 1);
    const reply = replies[0];
    assert.deepEqual(reply.flags, ["Ephemeral"]);
    assert.ok(Array.isArray(reply.embeds), "reply should contain embeds");
    const embed = (reply.embeds as Array<{ data: { title?: string; description?: string } }>)[0];
    assert.ok(embed.data.description?.includes("/init"), "embed should mention /init");
});

test("resolveGuildCommandContext returns context when member fetch fails", async () => {
    const { interaction, stateStore, guild } = createInteraction({
        memberFetchReject: true,
    });

    const result = await resolveGuildCommandContext({
        interaction,
        stateStore,
    });

    assert.ok(result);
    assert.equal(result?.guild, guild);
    assert.equal(result?.member, null);
});

test("resolveGuildCommandContext returns full context on happy path", async () => {
    const { interaction, stateStore, guild, member } = createInteraction();

    const result = await resolveGuildCommandContext({
        interaction,
        stateStore,
    });

    assert.ok(result);
    assert.equal(result?.guild, guild);
    assert.equal(result?.guildId, "guild-1");
    assert.equal(result?.member, member);
    assert.equal(result?.installation.guildId, "guild-1");
});
