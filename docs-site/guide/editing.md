---
title: Editing overview
---

# Editing overview

Pages are drafts until someone publishes them. The editor and the assistant change the same page model: a list of approved blocks, such as a hero, text, a gallery, or an embed (a donation form, a video, a map).

The assistant does not write HTML or JavaScript. It assembles blocks the site already allows. Custom CSS on a section, when it is offered, needs an admin, the same as for a person: the assistant acts as the person it works for.

A new page starts from a page type. The page type says which blocks are allowed and which ones the page must include. Images come from the media library. The builder makes smaller copies when you upload, so the published page does not serve the original file.

The library also keeps documents (PDF, Word, Excel, PowerPoint, OpenDocument, csv and plain text) and a WOFF2 font you upload. A document is a download. On a button or a web address, **Choose a file** writes the document’s address. Site-wide custom CSS can load an uploaded WOFF2 with `@font-face`. A font file from somewhere else is refused.

## Sections

**Sections** is on the main menu (editors and up). It lists every section type, core and plugin, with a live preview in
the middle and the type's **CSS** and **defaults** on the right. A button makes the preview full screen.

- **CSS** styles every section of that type at once, and goes live for all of them when you save (the site is re-rendered).
- **Defaults** are the starting values for sections of that type added later, by the editor or by an AI. Sections already on pages keep what they have.

Both are checked on save, and both are kept with each release, so a site rollback puts them back too.

An admin can turn **Liquid Glass** on for a site in **Settings, Publishing** (off by default). When it is on, buttons and cards on the public site are drawn as liquid glass; the theme underneath stays, and visitors with reduced motion, no WebGL or a low-end phone see the ordinary look. In Sections you can turn glass off or tint it for each section type, and a section's own CSS can switch it off with `--sk-glass: off`.

Donation forms, videos, maps and sign-up forms are embeds from a provider you already use, such as Virtuous, Vimeo or Mailchimp. A generic iframe can frame any https page whose host an admin has allowed under Settings, Security. To take a gift with your own Stripe account, add a Stripe donation section: it is only links to Payment Links you create. See [Take donations with Stripe Payment Links](/guide/stripe-donations). Skewstone does not take the payment itself.

Next: [Review and publish](/guide/review-and-publish).
