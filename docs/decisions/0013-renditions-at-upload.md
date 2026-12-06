# 0013: Image renditions are made at upload time with sharp

- **Status:** Accepted
- **Date:** 2026-11-17

## Context

Renditions could be made at upload time (sharp directly) or at generate time (Nuxt Image with IPX).

## Decision

Renditions are made **at upload time** by a `media_renditions` job using sharp: AVIF and WebP at 320, 640, 960, 1280, 1920 and 2560 pixels (never larger than the original), plus a blurred placeholder and dominant colour. No JPEG fallback in v1 (every browser we target supports WebP). Crops are applied as extra renditions keyed by slot ratio when a crop is approved.

## Consequences

- Publishing never waits for image work, which keeps it fast (ADR 0004).
- Disk use is higher (about 12 files per image), which is fine on local disk.

## Amendment, 7 December 2026: video size is a setting; documents and fonts are stored files

- Prepared video is no longer hard-capped at 8 MB. `choices.maxVideoMb` defaults to 50 and cannot be set above 500. The builder nginx `client_max_body_size` is 500m, which is the outer cap. Images stay at 25 MB and SVG at 1 MB.
- PDF, Word, Excel, PowerPoint, OpenDocument, csv and txt, and an uploaded WOFF2, are stored as the file itself (kind `document` or `font`) in `originals/` and `renditions/`. They are not sharp renditions. `choices.maxDocumentMb` defaults to 25 and cannot be set above 100. The type is sniffed from the bytes (a PDF must start with `%PDF`, a WOFF2 with `wOF2`, Office from zip entry names with no inflate).
- Public nginx serves those documents with `Content-Disposition: attachment` and an explicit MIME type. Fonts are served as `font/woff2` without that header so site CSS can use them.
- Changing these choices does not rebuild the public site.
- An agent `upload_media` call still carries at most 20 MB decoded, because the bytes are base64. A larger video is uploaded in the library.
