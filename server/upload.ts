import { Router } from 'express';
import { z } from 'zod';
import { AuthenticatedRequest, auth, requireAuth } from './authn.js';
import { HttpError, handler, parse, rateLimit } from './security.js';

export const uploadRouter = Router();
uploadRouter.use(requireAuth);

const MAX_IMAGE_BYTES = 2_500_000;

const supabaseUrl = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

// POST /api/upload — stores an image in object storage when configured, otherwise returns the (validated) data URL.
uploadRouter.post(
  '/',
  handler(async (req, res) => {
    const { userId } = auth(req as AuthenticatedRequest);
    await rateLimit(`upload:${userId}`, 60, 3600);
    const { imageBase64, filename } = parse(
      z.object({ imageBase64: z.string().max(4_000_000), filename: z.string().max(120).default('image.jpg') }),
      req.body
    );

    const match = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=]+)$/.exec(imageBase64);
    if (!match) throw new HttpError(400, 'Only PNG, JPEG or WebP images are supported.', 'bad_image');
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length > MAX_IMAGE_BYTES) throw new HttpError(413, 'Image is too large. Please choose one under 2.5 MB.', 'too_large');
    const contentType = `image/${match[1] === 'jpg' ? 'jpeg' : match[1]}`;
    // Objects are namespaced by the authenticated account, never by a client-supplied id.
    const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    const objectPath = `${userId}/${Date.now()}_${safeName}`;

    if (supabaseUrl.startsWith('https://') && supabaseKey) {
      const r = await fetch(`${supabaseUrl}/storage/v1/object/wardrobe-images/${objectPath}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${supabaseKey}`, 'Content-Type': contentType, 'x-upsert': 'false' },
        body: buffer,
      });
      if (r.ok) {
        const url = `${supabaseUrl}/storage/v1/object/public/wardrobe-images/${objectPath}`;
        res.json({ imageUrl: url, thumbnailUrl: url, provider: 'supabase' });
        return;
      }
      console.warn('[upload] Supabase storage rejected upload:', r.status);
    }

    const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
    const preset = process.env.CLOUDINARY_UPLOAD_PRESET;
    if (cloudName && preset) {
      const form = new URLSearchParams({ file: imageBase64, upload_preset: preset, folder: `duosync/${userId}` });
      const r = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, { method: 'POST', body: form });
      if (r.ok) {
        const data = (await r.json()) as { secure_url: string };
        res.json({
          imageUrl: data.secure_url,
          thumbnailUrl: data.secure_url.replace('/upload/', '/upload/c_fill,w_300,h_400,q_auto,f_auto/'),
          provider: 'cloudinary',
        });
        return;
      }
    }

    res.json({ imageUrl: imageBase64, thumbnailUrl: imageBase64, provider: 'embedded' });
  })
);
