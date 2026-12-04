const maxBytes = 5 * 1024 * 1024;
const types = ['image/png', 'image/jpeg', 'image/webp'];

export async function prepareCommentImage(file) {
  if (!types.includes(file.type)) throw new Error('Use uma imagem JPEG, PNG ou WebP. No iPhone, exporte fotos HEIC como JPEG.');
  let bitmap;
  try { bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { throw new Error('Não foi possível ler esta foto. Exporte como JPEG e tente novamente.'); }
  try {
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const encode = (type, quality) => new Promise(resolve => canvas.toBlob(resolve, type, quality));
    let image = await encode(file.type, .88);
    if (!image || image.size > maxBytes) image = await encode('image/webp', .8);
    if (!image || image.size > maxBytes) throw new Error('A foto ainda excede 5 MB. Salve uma versão menor em JPEG e tente novamente.');
    return image;
  } finally {
    bitmap.close();
  }
}
