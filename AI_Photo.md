# AI Photos for DuoSync

A plan for cleaning up photos in the app. **Nothing here is built yet.**
Prices were checked on **30 November 2026** and are in US dollars. Check them again before paying.

---

## 1. What we want

| Photo | What the AI should do |
|---|---|
| Clothes | Make a clean "Zara style" shop photo |
| Skincare, haircare, bodycare products | Remove the background |
| Any small or blurry photo | Make it bigger and sharper (upscale) |

Your two sample photos in `audit-screenshots/sample/`:

- **Original.jpg**: a striped top on a wrinkled bedsheet.
- **AI_ZaraStyle.jpg**: the same top on a clean off-white background, sleeves straight, soft shadow.

### ⚠️ Read this first

Look closely at the neck label in your samples:

| | Brand on label | Size on label |
|---|---|---|
| Original | NUON | M |
| AI version | **NUOMI** | **S** |

The AI **changed the brand and the size**. The photo looks lovely, but it is no longer exactly your top.
This happens because this kind of AI **redraws** the picture.

So there are two kinds of AI:

| Kind | What it does | Can it change your item? | Used for |
|---|---|---|---|
| **Cut-out AI** | Only removes the background | No, your pixels stay | Skincare, and a safe option for clothes |
| **Redraw AI** | Creates a new, tidier picture | **Yes**: text, buttons, stripes, colour | The full Zara look |

**Rule for the app:** always keep the original, show both, and let the person choose.

---

## 2. The short answer

**Use ready-made APIs. Do not train your own model.**

| Job | Use this | Cost per photo | Difficulty |
|---|---|---|---|
| Zara style clothes | Google **Gemini Nano Banana 2.1** | about $0.034 (1K) or $0.05 (2K) | Easy |
| Remove background | **fal.ai** (Ideogram or Bria) | $0.01 or $0.018 | Easy |
| Upscale | **fal.ai** (Topaz *Precision*) | $0.08 (up to 24 megapixels) | Easy |

Example for 200 clothes and 100 products, once:

| Work | Sum | Total |
|---|---|---|
| 200 Zara style photos (1K) | 200 × $0.034 | about $6.80 |
| 100 background removals | 100 × $0.01 | $1.00 |
| Upscale 30 blurry photos | 30 × $0.08 | $2.40 |
| **All together** | | **about $10** |

Add a little extra for retries. Redraw AI often needs 2 or 3 tries to get it right.

---

## 3. Ready-made options compared

### A. Google Gemini (best for the Zara look)

- **Good:** closest to your sample, pay only for what you use, follows written instructions.
- **Bad:** can change details. No free tier for images through the API. Adds an invisible "made by AI" mark.
- **Privacy:** on the paid tier, Google says your photos are not used to improve its products.

### B. OpenAI image editing (GPT Image)

- **Good:** also follows instructions, can give a see-through background.
- **Bad:** can change details too. Priced by "tokens", so the cost is harder to predict (roughly $0.02 to $0.04 per photo for the output, plus your input photo).
- Model names change often. OpenAI is retiring some older image models, so use a current one.

### C. Photoroom (one company for everything)

- Has ready tools: background removal, **flat lay**, **ghost mannequin** (invisible mannequin), ironing out creases, shadows.
- Background removal only: **$0.02** per photo (Basic plan, $20 a month).
- The clothing tools need the **Plus plan: $100 a month** ($0.10 per photo).
- Free to try: 10 real background removals, plus 1,000 test photos a month **with a watermark**.
- **Verdict:** very easy, but too expensive for two people. Worth it only if the app gets many users.

### D. fal.ai (cheap building blocks)

- One account, many models, no monthly fee.
- Great for background removal and upscaling.
- For upscaling, pick a **Precision** model. "Creative" upscalers invent detail and can change label text.

### Do not use

- **remove.bg API**: its self-service API stops on **1 December 2026**.

---

## 4. "My own AI model"

There are two meanings.

### Training a model from zero: not realistic

It needs millions of pictures, expensive computers and expert time.

### Running a free, open model yourself: possible

| Job | Free model | Licence | Can you use it in a real app? |
|---|---|---|---|
| Remove background | **BiRefNet** | MIT | ✅ Yes |
| Upscale | **Real-ESRGAN** | BSD-3 | ✅ Yes |
| Redraw clothes | **Qwen-Image-Edit** | Apache 2.0 | ✅ Yes |
| Redraw clothes | FLUX.1 Kontext *dev* | Non-commercial | ❌ Not without buying a licence |
| Remove background | BRIA RMBG-2.0 | Non-commercial | ❌ Not without buying a licence |

Careful: the popular tool **rembg** is free, but one of its models is RMBG-2.0. Choose the BiRefNet model inside it.

**What you need:**

- A computer with a strong NVIDIA graphics card, or a rented GPU service. Vercel (where DuoSync runs) cannot run these models.
- Redraw models are large and need much more graphics memory than background removal.
- Someone to keep it running and updated.

**Teaching it your style (optional):** you can "fine-tune" a redraw model with 30 to 100 pairs of *before* and *after* photos. This is an advanced step. Only try it after the basic version works.

### Which is easier?

| | Ready-made API | Your own model |
|---|---|---|
| Time to first result | A day or two | One to several weeks |
| Skill needed | Basic coding | AI and server skills |
| Cost for few photos | A few dollars | Higher (computer or rented GPU) |
| Cost for huge numbers | Grows with each photo | Can become cheaper |
| Quality | High | Depends on your setup |
| Privacy | Photo goes to another company | Photo stays on your server |

**Winner for DuoSync today: ready-made API.**

---

## 5. How it would work in the app

```
Phone photo
   │
   ▼
DuoSync server  (keeps the secret API key)
   │
   ▼
AI service  ──►  new photo
   │
   ▼
App shows:  [ Original ]   [ Studio ]     ← you tap the one to keep
```

Steps to build it later:

1. **Try before coding.** Upload `Original.jpg` to Google AI Studio with the instruction below. Do this with 10 different clothes. Check labels, colour and stripes.
2. **Get API keys** (Google AI Studio and fal.ai). Set a spending limit.
3. **Add the keys in Vercel** as server settings. Never put a key in the app code that runs in the browser.
4. **New server route**, for example `POST /api/media/enhance`. It checks the user is signed in, sends the photo, and saves the result to your private photo storage.
5. **Add a button** "Make studio photo" in the add-clothing and add-product screens.
6. **Save both photos.** This needs one small database change to remember the original.
7. **Limit use**, for example 20 enhancements per person per day, so nobody can run up your bill.
8. **Update the Privacy Policy** to say photos are sent to an AI company.

Two things to know about the current app:

- Clothing photos are shrunk to **750 pixels wide** before upload. Send the AI the larger photo first, and raise this to about 1500 if you want sharp results.
- Stored photos must be **under 2.5 MB**. Save results as JPEG or WebP.

---

## 6. Instruction to give the redraw AI

Copy this and test it:

```
Turn this photo into a professional online-shop product photo of the same garment.

Keep exactly: the colour, fabric texture, stripe count and spacing, collar shape,
buttons, stitching, logos and every word on labels. Do not invent or rewrite any text.
If a label cannot be read clearly, leave it as it is.

Change only: remove the bedsheet and room; use a plain off-white background (#F7F7F5);
view straight from above; centre the garment; arrange sleeves evenly and symmetrically;
smooth small creases; add one soft, natural shadow.

No person, no mannequin, no props, no added text. Portrait shape, 3:4.
```

After each result, check: **label, colour, stripes, sleeves, collar.** If anything changed, try again or keep the original.

---

## 7. Safe "Zara-like" option without redraw AI

If accuracy matters more than perfection:

1. Remove the background (cut-out AI).
2. Place the cut-out on an off-white background.
3. Add a soft shadow with normal code.

Your item stays 100% real and it costs about $0.01. It will **not** straighten sleeves or remove creases.

**Suggested plan:** build this first, then add "Studio style" (redraw) as a second button.

---

## 8. Better photos from your phone

Good input gives much better output.

- Smooth or iron the clothing first.
- Use a plain background with a **different colour** from the item. A white sheet under cream stripes is harder.
- Use daylight, no flash.
- Hold the phone flat, straight above.
- Keep the whole item in the frame with space around it.
- Keep the label readable.

---

## Sources

- [Gemini API pricing](https://ai.google.dev/gemini-api/docs/pricing)
- [Gemini image generation guide](https://ai.google.dev/gemini-api/docs/image-generation)
- [OpenAI image generation guide](https://developers.openai.com/api/docs/guides/image-generation) and [pricing](https://developers.openai.com/api/docs/pricing)
- [Photoroom API pricing](https://www.photoroom.com/api/pricing), [flat lay](https://www.photoroom.com/api/flat-lay)
- [fal.ai background removal](https://fal.ai/explore/background-remover-apis), [Topaz precision upscale](https://fal.ai/models/topaz/upscale/image/precision)
- [remove.bg API change](https://isramodelai.com/en/guide/remove-bg-api-alternatives) (third-party report of remove.bg's own FAQ)
- [BiRefNet](https://github.com/ZhengPeng7/BiRefNet), [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN), [Qwen-Image-Edit](https://huggingface.co/Qwen/Qwen-Image-Edit), [FLUX.1 Kontext dev](https://huggingface.co/black-forest-labs/FLUX.1-Kontext-dev), [RMBG-2.0](https://huggingface.co/briaai/RMBG-2.0)
