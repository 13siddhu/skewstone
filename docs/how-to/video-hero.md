# How to add a video hero (looping clip, poster, optional film with sound)

**Type:** how-to. The block is `VideoHero` (one clip). For several clips use `Hero` in a video carousel mode.

Skewstone does not transcode video. Prepare the files first; uploads take mp4 or webm. The library limit is the setting **Largest video upload** (default 50 MB, at most 500 MB). The builder also stops a request over 500 MB. An agent `upload_media` call still carries at most 20 MB decoded; upload a larger clip in the library.

## 1. Prepare the files

The loop (silent, short, small):

```bash
ffmpeg -i master.mp4 -an -t 15 -vf "scale=1280:720:flags=lanczos,format=yuv420p" \
  -c:v libx264 -profile:v main -preset slow -crf 27 -movflags +faststart loop-720.mp4
```

Aim for 1 to 2 MB. `-an` removes the sound track; the loop always plays muted.

The poster (a still from the clip, shown on phones, with reduced motion, and while the clip loads):

```bash
ffmpeg -ss 8 -i master.mp4 -frames:v 1 -vf scale=1600:900 -q:v 3 poster.jpg
```

The optional film (the longer cut with sound, opened by the visitor):

```bash
ffmpeg -i film-master.mp4 -vf "scale=1280:720:flags=lanczos,format=yuv420p" -c:v libx264 -profile:v main \
  -preset slow -crf 26 -c:a aac -b:a 128k -movflags +faststart film-720.mp4
```

Keep it under the video upload setting (default 50 MB). Have the words of the voice-over ready as a transcript.

## 2. Upload

Media library: upload the loop, the poster and the film. Give the poster alt text (it is the only image a phone
user sees). An agent can do the same with `upload_media` and `set_alt_text`.

## 3. Add the section

Add a **Video hero** section: heading, subheading, poster, video (the loop), an optional button, and optionally
**Full film (with sound)**: the film's video, a button label (for example "Watch the film (40 s)") and the
transcript.

## What visitors get

- Wide screens: the loop plays muted, inline, on repeat, with a **pause button** in the corner (needed for any
  motion longer than five seconds, WCAG 2.2.2).
- Phones (640 px and narrower) and anyone with reduced motion: the poster only. The clip is not downloaded.
- The film button opens a dialog with the film, its controls and the transcript. It never plays by itself with
  sound. Without JavaScript the button is a plain link to the file.
