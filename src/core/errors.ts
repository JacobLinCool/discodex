export function formatError(error: unknown) {
    return error instanceof Error ? error.message : String(error);
}

export function isNotFoundError(
    error: unknown,
): error is NodeJS.ErrnoException {
    return (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        (error as NodeJS.ErrnoException).code === "ENOENT"
    );
}
