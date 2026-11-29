import { api } from '../services/apiClient';
import { cropImageTo3by4 } from './imageCropper';

/** Crops to 3:4, uploads to object storage when the server has it, and otherwise keeps the cropped data URL. */
export async function processAndUploadPhoto(file: File): Promise<{ imageUrl: string; thumbnailUrl: string }> {
  const { dataUrl, filename } = await cropImageTo3by4(file, 750, 0.86);
  try {
    const res = await api.upload.uploadImage(dataUrl, filename);
    if (res?.imageUrl) return { imageUrl: res.imageUrl, thumbnailUrl: res.thumbnailUrl || res.imageUrl };
  } catch (err) {
    console.warn('Photo upload fell back to an embedded image:', err);
  }
  return { imageUrl: dataUrl, thumbnailUrl: dataUrl };
}
