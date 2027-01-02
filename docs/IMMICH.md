# Immich photos

The **Immich** plugin shows photos of an [Immich](https://immich.app) library in pages **by reference**: nothing is
copied into Nootion.

## Setup

1. An administrator turns the plugin on in **Administration › Plugins** and gives the address **Nootion's server**
   uses to reach Immich (`https://photos.example.org`, or `http://immich:2283` on a shared Docker network). Browsers
   never call Immich, so it needs no public address. How the server reaches it (reverse proxy, local network,
   tunnel) is up to the deployment.
2. Each person creates an API key in Immich with the permissions `asset.read`, `asset.view` and `album.read` only,
   and pastes it once in **My account › Connected services**, where it can also be removed. It is stored encrypted.
3. In a page, **Photos** in the insert menu (or `/photos`) opens the picker.

## What to know

- The picker browses what your key sees in Immich, by album and date: this can include photos that partners or
  shared albums show you.
- A block holds picked photos, a whole album, or all your photos, with no limit; they load as you scroll. An album or
  "all my photos" block follows Immich: **photos added later show too**, to everyone who sees the page. Such a block
  only opens for people who can see the page it was made in (copied elsewhere, choose it again), and disconnecting your
  key revokes it for good.
- Anyone signed in who sees the page sees its photos, guests included: the server reads them with the key of the
  person who picked them. Anyone who can copy a photo's address can open it while signed in.
- Only previews and thumbnails are served, never originals. Videos aren't supported.
- Public pages don't show the photos.
- A photo deleted in Immich, a revoked key, a removed or deactivated account or an unreachable server leaves a "Photo unavailable"
  message. Changing the Immich address asks everyone for their key again.
- Back up Immich itself: Nootion's backups hold the references, not the photos.
- Markdown export keeps a link to the block's first (or newest) photo, which needs a signed-in Nootion.
- There is no MCP tool yet.
