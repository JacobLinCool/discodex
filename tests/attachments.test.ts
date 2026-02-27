import assert from "node:assert/strict";
import test from "node:test";
import {
    buildInputWithAttachments,
    type DownloadedAttachment,
} from "../src/core/discord/attachments.js";

function makeAttachment(
    partial: Partial<DownloadedAttachment>,
): DownloadedAttachment {
    return {
        id: partial.id ?? "att-1",
        originalName: partial.originalName ?? "file.bin",
        contentType: partial.contentType ?? "application/octet-stream",
        size: partial.size ?? 123,
        localPath: partial.localPath ?? "/tmp/file.bin",
    };
}

test("returns null when both message content and attachments are empty", () => {
    const input = buildInputWithAttachments("   ", []);
    assert.equal(input, null);
});

test("returns trimmed text input when only message content exists", () => {
    const input = buildInputWithAttachments("  hello world  ", []);
    assert.equal(input, "hello world");
});

test("returns local_image input when only an image attachment exists", () => {
    const input = buildInputWithAttachments("", [
        makeAttachment({
            id: "img-1",
            originalName: "photo.png",
            contentType: "image/png",
            localPath: "/tmp/photo.png",
        }),
    ]);

    assert.deepEqual(input, [
        {
            type: "local_image",
            path: "/tmp/photo.png",
        },
    ]);
});

test("returns mixed text+image input for message content and image attachments", () => {
    const input = buildInputWithAttachments("explain this image", [
        makeAttachment({
            id: "img-1",
            originalName: "screenshot.webp",
            contentType: "image/webp",
            localPath: "/tmp/screenshot.webp",
        }),
    ]);

    assert.deepEqual(input, [
        { type: "text", text: "explain this image" },
        { type: "local_image", path: "/tmp/screenshot.webp" },
    ]);
});

test("keeps non-image attachments in text summary", () => {
    const input = buildInputWithAttachments("", [
        makeAttachment({
            id: "doc-1",
            originalName: "notes.md",
            contentType: "text/markdown",
            size: 456,
            localPath: "/tmp/notes.md",
        }),
    ]);

    assert.equal(typeof input, "string");
    const text = input as string;
    assert.equal(
        text.includes("The user provided non-image attachments."),
        true,
    );
    assert.equal(text.includes("name=notes.md"), true);
    assert.equal(text.includes("path=/tmp/notes.md"), true);
});

test("detects image attachments by file extension when content type is missing", () => {
    const input = buildInputWithAttachments("", [
        makeAttachment({
            id: "img-2",
            originalName: "camera.jpg",
            contentType: null,
            localPath: "/tmp/camera.jpg",
        }),
    ]);

    assert.deepEqual(input, [
        {
            type: "local_image",
            path: "/tmp/camera.jpg",
        },
    ]);
});
