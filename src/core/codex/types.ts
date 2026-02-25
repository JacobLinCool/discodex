export type CodexErr = {
    stderr?: string;
    message?: string;
    exitCode?: number;
};

export type CodexEvent = {
    type?: string;
    thread_id?: string;
    item?: { text?: string };
};
