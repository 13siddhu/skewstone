# Hosted fonts

A short curated list of self-hosted fonts a brand can turn on (`fonts.hosted` in the brand pack, see docs/11-theming.md).
Latin subset, regular and bold, WOFF2, from Fontsource (https://fontsource.org). All are under the SIL Open Font
License 1.1; each family's licence is next to its files. `npm run fonts` turns these files into
`server/services/fonts-data.ts`, so the server and published sites never load fonts from a third party.
