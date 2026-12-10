export async function prepareHostPhoto(file) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    throw Error("Choose a JPG, PNG, or WebP photo.");
  }
  if (file.size > 2 * 1024 * 1024)
    throw Error("Your photo must be 2 MB or smaller.");
  let image;
  try {
    image = await createImageBitmap(file);
  } catch {
    throw Error("This photo could not be opened. Please choose another image.");
  }
  try {
    if (Math.min(image.width, image.height) < 160)
      throw Error("Choose a photo at least 160 pixels wide and tall.");
    // Re-encode pixels to discard original metadata and create a predictable portrait format.
    const canvas = document.createElement("canvas");
    const outputSize = 640;
    canvas.width = canvas.height = outputSize;
    const size = Math.min(image.width, image.height);
    const context = canvas.getContext("2d");
    context.fillStyle = "#101217";
    context.fillRect(0, 0, outputSize, outputSize);
    context.drawImage(
      image,
      (image.width - size) / 2,
      (image.height - size) / 2,
      size,
      size,
      0,
      0,
      outputSize,
      outputSize,
    );
    const blob = await new Promise((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.85),
    );
    if (!blob)
      throw Error(
        "This photo could not be processed. Please try another image.",
      );
    return blob;
  } finally {
    image.close();
  }
}
