# Immich photos

The **Immich** plugin shows photos of an [Immich](https://immich.app) library in pages **by reference**: nothing is
copied into Nootion.

## Setup

1. An administrator turns the plugin on in **Administration › Plugins** and gives the address **Nootion's server**
   uses to reach Immich (`https://photos.example.org`, or `http://immich:2283` on a shared Docker network). Browsers
   never call Immich, so it needs no public address. How the server reaches it (reverse proxy, local network,
   tunnel) is up to the deployment.
2. Each person creates an API key in Immich with the permissions `asset.read`, `asset.view` and `album.read` only,
   and pastes it the first time they use `/immich`. It is stored encrypted and removed from
   **My account › Connected services**.

## What to know

- The picker browses what your key sees in Immich, by album and date: this can include photos that partners or
  shared albums show you. Up to 60 photos go in one block.
- Anyone signed in who sees the page sees its photos, guests included: the server reads them with the key of the
  person who picked them. Anyone who can copy a photo's address can open it while signed in.
- Only previews and thumbnails are served, never originals. Videos aren't supported.
- Public pages don't show the photos.
- A photo deleted in Immich, a revoked key, a removed or deactivated account or an unreachable server leaves a "Photo unavailable"
  message. Changing the Immich address asks everyone for their key again.
- Back up Immich itself: Nootion's backups hold the references, not the photos.
- Markdown export keeps a link to the block's first photo, which needs a signed-in Nootion.
- There is no MCP tool yet.
