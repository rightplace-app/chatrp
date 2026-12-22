/** A square picture of 48 pixels as a data: address, for a sidebar row. */
export async function tinyPicture(src: string): Promise<string | null> {
  const image = new Image();
  image.src = src;
  try {
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 48;
    canvas.getContext("2d")?.drawImage(image, 0, 0, 48, 48);
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}
