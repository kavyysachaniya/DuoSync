import { api } from '../services/apiClient';
import { cropImageTo3by4 } from './imageCropper';

export type MediaKind = 'profile' | 'wardrobe' | 'outfit' | 'skincare';

/** Crops to 3:4 and uploads to private object storage. Returns the stored object id and a short-lived view URL. */
export async function processAndUploadPhoto(file: File, kind: MediaKind): Promise<{ mediaId: string; url: string }> {
  const { dataUrl } = await cropImageTo3by4(file, 750, 0.86);
  const media = await api.media.upload(kind, dataUrl);
  return { mediaId: media.id, url: media.url };
}
