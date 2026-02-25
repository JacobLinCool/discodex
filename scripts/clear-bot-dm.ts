import { Client, GatewayIntentBits, Message, Partials } from "discord.js";
import { config as loadEnv } from "dotenv";

loadEnv();

const TOKEN = process.env.DISCORD_TOKEN;
const OWNER_ID = process.env.DISCORD_OWNER_ID || process.env.OWNER_ID;

if (!TOKEN) throw new Error("missing DISCORD_TOKEN");
if (!OWNER_ID) throw new Error("missing DISCORD_OWNER_ID");
const OWNER = OWNER_ID;

type ClearArgs = { dryRun: boolean; all: boolean; limit: number };

function parseArgs(argv: string[]): ClearArgs {
    const has = (name: string, short?: string) =>
        argv.includes(name) || (short ? argv.includes(short) : false);
    const getValue = (name: string, short?: string) => {
        const idx = argv.findIndex((x) => x === name || (short && x === short));
        if (idx < 0) return undefined;
        return argv[idx + 1];
    };

    const limit = Number(getValue("--limit", "-l") || 0);
    return {
        dryRun: has("--dry-run", "-d"),
        all: has("--all", "-a"),
        limit: Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0,
    };
}

function shouldDelete(msg: Message, ownerId: string, all: boolean) {
    if (!all) return msg.author.id === msg.client.user?.id;
    return msg.author.id === msg.client.user?.id || msg.author.id === ownerId;
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const client = new Client({
        intents: [GatewayIntentBits.DirectMessages],
        partials: [Partials.Channel],
    });

    await new Promise<void>((resolve, reject) => {
        client.once("clientReady", () => resolve());
        client.once("error", reject);
        client
            .login(TOKEN)
            .then(() => undefined)
            .catch(reject);
    });

    const owner = await client.users.fetch(OWNER);
    const dm = await owner.createDM();
    console.log(
        `start clear DM: owner=${OWNER} mode=${args.all ? "bot+owner" : "bot-only"} dryRun=${args.dryRun} limit=${args.limit || "∞"}`,
    );

    let before: string | undefined;
    let scanned = 0;
    let deleted = 0;
    let failed = 0;

    while (true) {
        const page = await dm.messages.fetch({
            limit: args.limit
                ? Math.max(1, Math.min(100, args.limit - scanned + 1))
                : 100,
            before,
        });
        const messages = [...page.values()];
        if (messages.length === 0) break;

        for (const msg of messages) {
            scanned += 1;
            if (args.limit && scanned > args.limit) break;

            if (!shouldDelete(msg, owner.id, args.all)) continue;
            if (!msg.deletable) {
                console.log(`skip(not_deletable): ${msg.id}`);
                continue;
            }

            if (args.dryRun) {
                console.log(`dry-run: ${msg.id}`);
                continue;
            }
            try {
                await msg.delete();
                deleted += 1;
            } catch (err) {
                failed += 1;
                console.error(`delete failed: ${msg.id}`);
            }
        }

        before = messages[messages.length - 1].id;
        if (args.limit && scanned >= args.limit) break;
        if (messages.length < 100) break;
    }

    await client.destroy();
    console.log(
        JSON.stringify({
            scanned,
            deleted,
            failed,
            mode: args.all ? "all-with-user" : "bot-only",
            dryRun: args.dryRun,
        }),
    );
}

main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
});
