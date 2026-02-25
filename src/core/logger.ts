import { mkdirSync } from "node:fs";
import path from "node:path";
import { createLogger, format, transports } from "winston";

const { colorize, combine, errors, json, printf, timestamp } = format;

export type AppLoggerConfig = {
    level: string;
    logDir: string;
    serviceName: string;
};

export function createAppLogger(config: AppLoggerConfig) {
    mkdirSync(config.logDir, { recursive: true });

    return createLogger({
        level: config.level,
        defaultMeta: { service: config.serviceName },
        format: combine(timestamp(), errors({ stack: true }), json()),
        transports: [
            new transports.File({
                filename: path.join(config.logDir, "error.log"),
                level: "error",
            }),
            new transports.File({
                filename: path.join(config.logDir, "combined.log"),
            }),
            new transports.Console({
                format: combine(
                    colorize({ all: true }),
                    timestamp(),
                    errors({ stack: true }),
                    printf((info) => {
                        const {
                            timestamp: ts,
                            level,
                            message,
                            stack,
                            ...meta
                        } = info;
                        const details =
                            Object.keys(meta).length > 0
                                ? ` ${JSON.stringify(meta)}`
                                : "";
                        return `${ts} ${level}: ${stack ?? message}${details}`;
                    }),
                ),
            }),
        ],
    });
}
