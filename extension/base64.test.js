import assert from "node:assert/strict";
import { test } from "node:test";
import { blobToDataUrl, bytesToDataUrl } from "./base64.js";

test("bytes become a data URL that keeps the declared type", async () => {
  assert.equal(await bytesToDataUrl("image/jpeg", new Uint8Array([1, 2, 3])), "data:image/jpeg;base64,AQID");
  assert.equal(await bytesToDataUrl("", new Uint8Array([])), "data:application/octet-stream;base64,");
});

test("a blob becomes a data URL with its own type", async () => {
  assert.equal(await blobToDataUrl(new Blob([new Uint8Array([255, 254, 128])], { type: "video/webm" })), "data:video/webm;base64,//6A");
});

test("every byte value survives the conversion", async () => {
  const bytes = new Uint8Array(256 * 1024).map((_, index) => index % 256);
  const dataUrl = await bytesToDataUrl("image/jpeg", bytes);
  assert.match(dataUrl, /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/);
  assert.deepEqual(Buffer.from(dataUrl.split(",", 2)[1], "base64"), Buffer.from(bytes));
});
