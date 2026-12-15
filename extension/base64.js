// File bytes as a data URL. Chrome's FileReader converts a file of any size in
// native code; feeding thousands of bytes into one String.fromCharCode call
// inside a loop overflows the stack once the file is large (a full-page shot or
// a video). Node, which runs the unit tests, has no FileReader and takes the
// Buffer route instead.

export async function blobToDataUrl(blob) {
  if (typeof FileReader === "function") {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error ?? new Error("read_failed"));
      reader.readAsDataURL(blob);
    });
  }
  return bytesToDataUrl(blob?.type ?? "", new Uint8Array(await blob.arrayBuffer()));
}

export async function bytesToDataUrl(type, bytes) {
  const data = new Uint8Array(bytes);
  if (typeof FileReader === "function") return blobToDataUrl(new Blob([data], { type: type || "application/octet-stream" }));
  if (typeof Buffer === "function") return `data:${type || "application/octet-stream"};base64,${Buffer.from(data).toString("base64")}`;
  let binary = "";
  for (const byte of data) binary += String.fromCharCode(byte);
  return `data:${type || "application/octet-stream"};base64,${btoa(binary)}`;
}
