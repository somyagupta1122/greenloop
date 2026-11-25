const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const IMAGE_SIGNATURES = {
  "image/png": (buffer) => buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
  "image/jpeg": (buffer) => buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255,
  "image/webp": (buffer) => buffer.subarray(0, 4).toString() === "RIFF" && buffer.subarray(8, 12).toString() === "WEBP",
};

export function parseImageDataUri(value) {
  if (typeof value !== "string") return null;
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) return null;

  const buffer = Buffer.from(match[2], "base64");
  if (
    buffer.length === 0 ||
    buffer.length > MAX_IMAGE_BYTES ||
    buffer.toString("base64") !== match[2] ||
    !IMAGE_SIGNATURES[match[1]](buffer)
  ) {
    return null;
  }

  return { mimeType: match[1], data: match[2], buffer };
}
